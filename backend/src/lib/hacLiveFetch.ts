// On-demand live HAC fetch with in-flight request deduplication and per-user
// rate limiting (5 live fetches per 60s). Used by the AI chat tool layer.
//
// Never call this for the demo account — the caller is responsible for
// routing demo accounts to their canned data handlers first.

import { logger } from '../common/logger'
import { resolveSessionDetailed, type SessionFailure } from './sessionResolver'
import { readHacCache, writeHacCache, CLASSWORK_TTL_MS, REPORT_CARD_TTL_MS } from './hacCache'
import {
  getGrades as hacGrades,
  getTranscript as hacTranscript,
  getReportCard,
  getProgressReport,
  getAttendance,
} from '../integrations/grades/hacClient'

/**
 * The reason the AI sees when no portal session could be had. Only
 * portal_not_connected and portal_login_rejected mean the student should
 * reconnect; portal_unreachable is the school's site being down or slow.
 */
function sessionFailureReason(r: SessionFailure): string {
  if (r === 'no_credentials') return 'portal_not_connected'
  if (r === 'auth_failed') return 'portal_login_rejected'
  return 'portal_unreachable'
}

// ── Rate limiting (5 fetches / 60s per user) ──────────────────────────────────
const RATE_WINDOW_MS = 60 * 1000
const RATE_LIMIT = 5

const rateBuckets = new Map<number, number[]>()

function checkAndRecordFetch(userId: number): boolean {
  const now = Date.now()
  const bucket = (rateBuckets.get(userId) ?? []).filter(t => now - t < RATE_WINDOW_MS)
  if (bucket.length >= RATE_LIMIT) {
    rateBuckets.set(userId, bucket)
    return false
  }
  bucket.push(now)
  rateBuckets.set(userId, bucket)
  return true
}

/** Undo the most recent rate-limit slot recorded for a user. Called when a
 *  dedup, unsupported, or pre-fetch validation check turns out not to need an
 *  actual HAC call. */
function refundRateLimitSlot(userId: number): void {
  const bucket = rateBuckets.get(userId)
  if (bucket && bucket.length > 0) {
    bucket.pop()
    if (bucket.length === 0) {
      rateBuckets.delete(userId)
    }
  }
}

// ── In-flight deduplication ──────────────────────────────────────────────────
const inflight = new Map<string, Promise<unknown>>()

function infightKey(userId: number, cacheKey: string): string {
  return `${userId}:${cacheKey}`
}

// Exported for testing only — do not call in production code.
export function _resetRateBucketsForTest(): void {
  rateBuckets.clear()
}

// ── Period normalization ──────────────────────────────────────────────────────

/** Case-insensitive, whitespace-trimmed lookup of `input` in `available`.
 *  Returns the canonical HAC spelling when found, null otherwise. */
export function findCanonicalPeriod(input: string, available: string[]): string | null {
  const normalized = input.trim().toLowerCase()
  return available.find(p => p.trim().toLowerCase() === normalized) ?? null
}

// ── Internal sentinel for period-mismatch (grades / report-card only) ────────

class PeriodMismatchError extends Error {
  constructor(public readonly availablePeriods: string[]) {
    super('period_mismatch')
    this.name = 'PeriodMismatchError'
  }
}

// ── Live fetch result ─────────────────────────────────────────────────────────

export type LiveFetchResult =
  | { ok: true; data: unknown }
  | { ok: false; reason: string; availablePeriods?: string[] }

// ── Generic live fetch ────────────────────────────────────────────────────────
// Handles rate limit, session resolution, system-type gate, in-flight dedup,
// caching. Used by wrappers that do NOT need post-fetch period validation.
//
// requiredSystemType (optional): return 'unsupported' and refund the rate-limit
//   slot if the user's portal is not of that type.
export async function liveFetch(
  userId: number,
  cacheKey: string,
  ttlMs: number,
  fetchFn: (token: string) => Promise<unknown>,
  requiredSystemType?: string,
): Promise<LiveFetchResult> {
  if (!checkAndRecordFetch(userId)) {
    return { ok: false, reason: 'rate_limited' }
  }

  // Resolve the session once here — typed wrappers must NOT call
  // resolveSessionSilent themselves, to avoid a redundant relogin attempt.
  const resolved = await resolveSessionDetailed(userId)
  const session = resolved.entry
  if (!session) {
    refundRateLimitSlot(userId)
    return { ok: false, reason: sessionFailureReason(resolved.reason) }
  }

  // System-type gate: refund slot and bail early for non-HAC portals.
  if (requiredSystemType && session.session.systemType !== requiredSystemType) {
    refundRateLimitSlot(userId)
    return { ok: false, reason: 'unsupported' }
  }

  // In-flight dedup: by this point the first concurrent caller has had a
  // chance to set the inflight entry (they were ahead of us in the microtask
  // queue since resolveSessionSilent yields). If an entry exists, we piggyback
  // on it and refund our rate-limit slot since we're not making a real fetch.
  const iKey = infightKey(userId, cacheKey)
  const existing = inflight.get(iKey)
  if (existing) {
    refundRateLimitSlot(userId)
    try {
      const data = await existing
      return { ok: true, data }
    } catch {
      return { ok: false, reason: 'fetch_error' }
    }
  }

  // Create the fetch promise and register it before yielding, so any
  // concurrent requests that arrive while we await will find it.
  const promise = (async () => {
    const data = await fetchFn(session.token)
    // Fire-and-forget cache write: even if the caller has already timed out
    // (dispatcher returned { available: false, reason: 'timeout' }), this will
    // still complete and warm the cache for the next request.
    void writeHacCache(userId, cacheKey, data)
    return data
  })()

  inflight.set(iKey, promise)
  try {
    const data = await promise
    return { ok: true, data }
  } catch (e) {
    logger.warn('hac_live_fetch_failed', {
      userId,
      cacheKey,
      error: e instanceof Error ? e.message : String(e),
    })
    return { ok: false, reason: 'fetch_error' }
  } finally {
    inflight.delete(iKey)
  }
}

// ── Period-specific fetch helper ──────────────────────────────────────────────
// Shared by liveGrades (period) and liveReportCard (period).
// Unlike liveFetch, this:
//   1. Pre-normalises the period name case-insensitively against a known list.
//   2. POST-validates that HAC returned the requested period (not silently the
//      current one) before writing the cache.
// If HAC returns the wrong period, the cache is NOT written and the caller
// receives { ok:false, reason:'period_not_found', availablePeriods }.

async function livePeriodSpecificFetch(
  userId: number,
  cacheKey: string,
  ttlMs: number,
  knownPeriods: string[] | undefined,
  requestedPeriod: string,
  doFetch: (token: string, canonicalPeriod: string) => Promise<{
    currentPeriod: string
    availablePeriods: string[]
    // rest of the data to cache
    [k: string]: unknown
  }>,
): Promise<LiveFetchResult> {
  // Pre-normalise against known available periods (case-insensitive + whitespace)
  let canonicalPeriod: string
  if (knownPeriods?.length) {
    const found = findCanonicalPeriod(requestedPeriod, knownPeriods)
    if (!found) {
      // Known list exists but no match — no point calling HAC.
      return { ok: false, reason: 'period_not_found', availablePeriods: knownPeriods }
    }
    canonicalPeriod = found
  } else {
    // No known periods yet; pass trimmed input to HAC and rely on post-fetch check.
    canonicalPeriod = requestedPeriod.trim()
  }

  if (!checkAndRecordFetch(userId)) return { ok: false, reason: 'rate_limited' }

  const resolved = await resolveSessionDetailed(userId)
  const session = resolved.entry
  if (!session) { refundRateLimitSlot(userId); return { ok: false, reason: sessionFailureReason(resolved.reason) } }
  if (session.session.systemType !== 'HAC') { refundRateLimitSlot(userId); return { ok: false, reason: 'unsupported' } }

  const iKey = infightKey(userId, cacheKey)
  const existing = inflight.get(iKey)
  if (existing) {
    refundRateLimitSlot(userId)
    try {
      const data = await existing
      return { ok: true, data }
    } catch (e) {
      if (e instanceof PeriodMismatchError) {
        return { ok: false, reason: 'period_not_found', availablePeriods: e.availablePeriods }
      }
      return { ok: false, reason: 'fetch_error' }
    }
  }

  const promise = (async (): Promise<unknown> => {
    const result = await doFetch(session.token, canonicalPeriod)

    // Post-fetch validation: hacGrades / getReportCard only switch period when
    // availablePeriods.includes(period) — exact match. If the period was not
    // found on the HAC side the response silently contains the current period.
    // Guard: only cache when the returned currentPeriod is what we requested.
    if (result.currentPeriod !== canonicalPeriod) {
      throw new PeriodMismatchError(result.availablePeriods)
    }

    void writeHacCache(userId, cacheKey, result)
    return result
  })()

  inflight.set(iKey, promise)
  try {
    const data = await promise
    return { ok: true, data }
  } catch (e) {
    if (e instanceof PeriodMismatchError) {
      return { ok: false, reason: 'period_not_found', availablePeriods: e.availablePeriods }
    }
    logger.warn('hac_live_fetch_failed', {
      userId,
      cacheKey,
      error: e instanceof Error ? e.message : String(e),
    })
    return { ok: false, reason: 'fetch_error' }
  } finally {
    inflight.delete(iKey)
  }
}

// ── Typed convenience wrappers ────────────────────────────────────────────────

export async function liveGrades(userId: number, period?: string): Promise<LiveFetchResult> {
  if (!period) {
    // Default (current) period: use generic liveFetch — no post-fetch validation
    // needed since there is no "requested" period to mismatch against.
    return liveFetch(
      userId,
      'classwork:__default__',
      CLASSWORK_TTL_MS,
      (token) =>
        hacGrades(token, undefined).then(({ classes, availablePeriods, currentPeriod }) => ({
          classes,
          availablePeriods,
          currentPeriod,
        })),
      'HAC',
    )
  }

  // Period-specific: pre-normalise + post-fetch validate so we never cache
  // current-period data under a different-period key.
  const defaultCached = await readHacCache(userId, 'classwork:__default__', CLASSWORK_TTL_MS) as
    | { availablePeriods?: string[] }
    | null
  const knownPeriods = defaultCached?.availablePeriods

  return livePeriodSpecificFetch(
    userId,
    `classwork:${
      knownPeriods?.length
        ? (findCanonicalPeriod(period, knownPeriods) ?? period.trim())
        : period.trim()
    }`,
    CLASSWORK_TTL_MS,
    knownPeriods,
    period,
    (token, canonical) =>
      hacGrades(token, canonical).then(({ classes, availablePeriods, currentPeriod }) => ({
        classes,
        availablePeriods,
        currentPeriod,
      })),
  )
}

export async function liveTranscript(userId: number): Promise<LiveFetchResult> {
  return liveFetch(
    userId,
    'transcript',
    24 * 60 * 60 * 1000,
    (token) => hacTranscript(token),
    'HAC',
  )
}

export async function liveReportCard(userId: number, period?: string): Promise<LiveFetchResult> {
  if (!period) {
    return liveFetch(
      userId,
      'reportCard:__default__',
      REPORT_CARD_TTL_MS,
      (token) =>
        getReportCard(token, undefined).then(({ reportingPeriods, currentPeriod, message, courses }) => ({
          reportingPeriods,
          currentPeriod,
          courses,
          ...(message ? { message } : {}),
        })),
      'HAC',
    )
  }

  // Report card uses `reportingPeriods` (not `availablePeriods`) as the field name.
  const defaultCached = await readHacCache(userId, 'reportCard:__default__', REPORT_CARD_TTL_MS) as
    | { reportingPeriods?: string[] }
    | null
  const knownPeriods = defaultCached?.reportingPeriods

  return livePeriodSpecificFetch(
    userId,
    `reportCard:${
      knownPeriods?.length
        ? (findCanonicalPeriod(period, knownPeriods) ?? period.trim())
        : period.trim()
    }`,
    REPORT_CARD_TTL_MS,
    knownPeriods,
    period,
    (token, canonical) =>
      getReportCard(token, canonical).then(({ reportingPeriods, currentPeriod, message, courses }) => ({
        reportingPeriods,
        // liveReportCard uses reportingPeriods for the available list; map it
        // to availablePeriods so livePeriodSpecificFetch can read currentPeriod
        // and availablePeriods from a single consistent shape.
        availablePeriods: reportingPeriods,
        currentPeriod,
        courses,
        ...(message ? { message } : {}),
      })),
  )
}

export async function liveProgressReport(userId: number, date?: string): Promise<LiveFetchResult> {
  const cacheKey = `progressReport:${date ?? '__default__'}`
  return liveFetch(
    userId,
    cacheKey,
    4 * 60 * 60 * 1000,
    (token) => getProgressReport(token, date),
    'HAC',
  )
}

export async function liveAttendance(userId: number, monthOffset: number): Promise<LiveFetchResult> {
  const cacheKey = `attendance:${monthOffset}`
  return liveFetch(
    userId,
    cacheKey,
    4 * 60 * 60 * 1000,
    (token) => getAttendance(token, monthOffset),
    'HAC',
  )
}
