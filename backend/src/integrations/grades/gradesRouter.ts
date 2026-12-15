import { Router, Response, NextFunction, Request } from 'express'
import { z } from 'zod'
import { AuthRequest } from '../../middleware/auth'
import {
  loginHAC,
  getGrades as hacGrades,
  getTranscript as hacTranscript,
  getSchedule,
  getStudentInfo,
  getReportCard,
  getProgressReport,
  getContactTeachers,
  getAttendance,
} from './hacClient'
import {
  loginPowerSchool,
  getGrades as psGrades,
  getTranscript as psTranscript,
} from './powerSchoolClient'
import { buildSessionWithCLCookie } from './classLinkHelper'
import {
  reloginInfiniteCampus,
  getIcClasswork,
  getIcSchedule,
  getIcContactTeachers,
  IcSessionExpiredError,
} from '../infiniteCampus/icClient'
import { ClasslinkLoginError } from '../infiniteCampus/classlinkSso'
import { getSessionByUserId, getSessionByToken, deleteSessionByUserId, restoreSessionFromCache, touchSession, wrapCachedSession, unwrapCachedSession, reloginSystemFor, type SchoolSystemType } from './sessionStore'
import { prisma } from '../../lib/prisma'
import { writeAuditLog } from '../../lib/auditLog'
import { APIError, AuthenticationError } from './errors'
import { normalizeHacGrades, normalizePsGrades } from './normalizeGrades'
import { encryptPassword, decryptPassword } from './credentialCrypto'
import { assertPublicHttpUrl } from '../../lib/ssrfGuard'
import { parseHacDate, encryptDob, evaluateDobVerification } from '../../lib/dobVerification'
import { AccountStatus } from '@prisma/client'
import { waitUntil } from '@vercel/functions'
import {
  CREDENTIALS_REJECTED,
  SYNC_BUDGET_MS,
  SyncDeadlineError,
  beforeDeadline,
  classifySyncFailure,
  countsAsPortalFailure,
  logSyncOutcome,
  syncErrorCode,
  watchForSuspension,
  type SyncFailureType,
  type SyncOutcome,
  type SyncTrigger,
} from './syncFailure'
import { logger } from '../../common/logger'
import {
  demoCurrentGrades, demoTranscript, demoSchedule, demoGpa, demoStudentInfo,
  demoStatus, demoSyncStatus, demoClasswork, demoReportCard, demoProgressReport,
  demoAttendance, demoContactTeachers, demoSyncProfile,
} from './demoGradesData'
import {
  readHacCache,
  writeHacCache,
  HAC_CACHE_TTL_MS,
  CLASSWORK_TTL_MS,
  PAST_PERIOD_TTL_MS,
  REPORT_CARD_TTL_MS,
  ATTENDANCE_TTL_MS,
  PROGRESS_TTL_MS,
} from '../../lib/hacCache'
import { earlierSemesterPeriods, isPastPeriod } from './semesterPeriods'

const router = Router()

// ── URL normalizer (mirrors extractOrigin in hacClient) ───────────────────────
// Ensures the baseUrl stored in the session always ends with a trailing slash
// so that all scraping functions can safely do `${origin}HomeAccess/...`.
// Without this, a stored URL like "https://homeaccess.katyisd.org" (no slash)
// produces "https://homeaccess.katyisd.orghomeaccess/..." → ENOTFOUND.
function toOrigin(url: string): string {
  try {
    const u = new URL(url.trim())
    return `${u.protocol}//${u.host}/`
  } catch {
    const m = url.trim().match(/^(https?:\/\/[^/?#]+)/)
    return m ? `${m[1]}/` : url
  }
}

// ── Input schemas ──────────────────────────────────────────────────────────────

const hacLoginSchema = z.object({
  baseUrl: z.string().url('baseUrl must be a valid URL'),
  username: z.string().min(1, 'username required'),
  password: z.string().min(1, 'password required'),
  clsessionCookie: z.string().optional(),
})

const psLoginSchema = z.object({
  baseUrl: z.string().url('baseUrl must be a valid URL'),
  username: z.string().min(1, 'username required'),
  password: z.string().min(1, 'password required'),
})

// ── GPA calculator ─────────────────────────────────────────────────────────────

const GRADE_POINTS: Record<string, number> = {
  'A+': 4.0,
  A: 4.0,
  'A-': 3.7,
  'B+': 3.3,
  B: 3.0,
  'B-': 2.7,
  'C+': 2.3,
  C: 2.0,
  'C-': 1.7,
  'D+': 1.3,
  D: 1.0,
  'D-': 0.7,
  F: 0.0,
}

function letterToGPA(letter: string): number | null {
  return GRADE_POINTS[letter.trim()] ?? null
}

function computeGPA(grades: Array<{ average: string | null; grade?: string | null }>): number | null {
  const points: number[] = []

  for (const g of grades) {
    const raw = g.average ?? g.grade ?? null
    if (!raw) continue

    const letter = raw.trim().toUpperCase()
    const p = letterToGPA(letter)

    if (p !== null) {
      points.push(p)
      continue
    }

    const num = parseFloat(raw)

    if (!Number.isNaN(num)) {
      if (num >= 90) points.push(4.0)
      else if (num >= 80) points.push(3.0)
      else if (num >= 70) points.push(2.0)
      else if (num >= 60) points.push(1.0)
      else points.push(0.0)
    }
  }

  if (!points.length) return null

  return Math.round((points.reduce((a, b) => a + b, 0) / points.length) * 1000) / 1000
}

// ── Error helpers ──────────────────────────────────────────────────────────────

function getErrorDetails(err: unknown): {
  message: string
  code?: string
  status?: number
  responseData?: unknown
  stack?: string
} {
  const anyErr = err as {
    message?: string
    code?: string
    stack?: string
    response?: {
      status?: number
      data?: unknown
    }
  }

  return {
    message: anyErr?.message ?? 'Unknown error',
    code: anyErr?.code,
    status: anyErr?.response?.status,
    responseData: anyErr?.response?.data,
    stack: anyErr?.stack,
  }
}

function statusFromError(message: string, status?: number): number {
  if (status && status >= 400 && status < 600) return status
  if (message.toLowerCase().includes('invalid credentials')) return 401
  if (message.toLowerCase().includes('password')) return 401
  if (message.toLowerCase().includes('timeout')) return 504
  if (message.toLowerCase().includes('reach')) return 502
  if (message.toLowerCase().includes('network')) return 502
  return 500
}

function sendError(res: Response, label: string, err: unknown, fallbackCode: string): void {
  const details = getErrorDetails(err)
  const status = err instanceof APIError ? err.status : statusFromError(details.message, details.status)

  // Full details logged server-side only — never sent to client.
  console.error(`[${label}] FAILED`, {
    message: details.message,
    code: details.code,
    status: details.status,
    responseData: details.responseData,
    stack: details.stack,
  })

  // Client-facing message: safe, categorised, no internal detail.
  const isFeatureDisabled = details.message.toLowerCase().includes('not enabled') ||
    details.message.toLowerCase().includes('option not enabled')

  const clientMessage =
    err instanceof AuthenticationError
      ? 'Invalid credentials. Please check your username and password.'
      : isFeatureDisabled
      ? 'This feature is not available for your school account. Your district may have disabled individual assignment grades in the student portal.'
      : status === 504
      ? 'The school portal did not respond in time. Please try again later.'
      : status === 502
      ? 'Could not reach the school portal. Please try again later.'
      : 'An error occurred. Please try again.'

  const clientCode = err instanceof AuthenticationError
    ? 'AUTH_ERROR'
    : isFeatureDisabled
    ? 'FEATURE_NOT_ENABLED'
    : fallbackCode

  res.status(status).json({
    data: null,
    error: {
      code: clientCode,
      message: clientMessage,
    },
  })
}

// asyncHandler: ensures uncaught async errors always produce JSON + correct CORS headers.
// Login/session pattern adapted from gradexis-api (Apache-2.0): github.com/ruskcoder/gradexis-api
function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as AuthRequest, res, next)).catch(err => {
      console.error('[GRADES ROUTER] Unhandled route error', {
        message: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      })
      if (!res.headersSent) {
        const status = err instanceof APIError ? err.status : 500
        res.status(status).json({
          data: null,
          error: {
            code: err instanceof AuthenticationError ? 'AUTH_ERROR' : 'INTERNAL_ERROR',
            message: 'Internal server error',
          },
        })
      }
    })
  }
}

// ── Demo account interception ───────────────────────────────────────────────────
// The shared demo login (test@myfuturely.ai) has no real HAC/PowerSchool session
// behind it — every endpoint below would otherwise fail with NOT_CONNECTED. Serve
// canned data instead, matching each endpoint's real response shape exactly so the
// frontend pages work unmodified for both real and demo accounts.
router.use(asyncHandler(async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const userId = req.userId
  if (!userId) { next(); return }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isDemoAccount: true } })
  if (!user?.isDemoAccount) { next(); return }

  const key = `${req.method} ${req.path}`
  const demoGetHandlers: Record<string, () => unknown> = {
    'GET /current': demoCurrentGrades,
    'GET /transcript': () => ({ systemType: 'HAC', transcript: demoTranscript() }),
    'GET /schedule': () => ({ schedule: demoSchedule() }),
    'GET /gpa': demoGpa,
    'GET /info': demoStudentInfo,
    'GET /status': demoStatus,
    'GET /sync-status': demoSyncStatus,
    'GET /classwork': () => demoClasswork(typeof req.query.period === 'string' ? req.query.period : undefined),
    'GET /report-card': demoReportCard,
    'GET /progress-report': demoProgressReport,
    'GET /attendance': demoAttendance,
    'GET /contact-teachers': demoContactTeachers,
  }

  if (key in demoGetHandlers) {
    res.json({ data: demoGetHandlers[key]() })
    return
  }
  if (req.method === 'POST' && req.path === '/sync-profile') {
    res.json({ data: demoSyncProfile() })
    return
  }
  if (req.method === 'POST' && (req.path === '/hac/login' || req.path === '/powerschool/login')) {
    res.status(400).json({
      data: null,
      error: {
        code: 'DEMO_ACCOUNT',
        message: 'This is a shared demo account preloaded with sample data — connecting a real school portal is disabled for it.',
      },
    })
    return
  }

  next()
}))

// ── Helpers ────────────────────────────────────────────────────────────────────

function requireSession(userId: number, res: Response): ReturnType<typeof getSessionByUserId> {
  const entry = getSessionByUserId(userId)

  if (!entry) {
    res.status(401).json({
      data: null,
      error: {
        code: 'NO_SCHOOL_SESSION',
        message: 'No active school session. Please log in to your school portal first.',
      },
    })

    return null
  }

  return entry
}

// ── Auto-relogin using stored credentials ─────────────────────────────────────
// When the HAC/PS session expires (~60 min), silently re-login using the
// encrypted credentials stored in SchoolConnection so the user never has
// to re-enter their portal password.

async function autoRelogin(userId: number): Promise<{ token: string; session: ReturnType<typeof getSessionByUserId> } | null> {
  const connection = await prisma.schoolConnection.findUnique({ where: { userId } }).catch(() => null)
  if (!connection) return null

  // Only HAC and PowerSchool connections can be re-logged in here. Other
  // integrations (ClassLink) share the SchoolConnection table but not this login.
  const system = reloginSystemFor(connection.systemType)
  if (!system) {
    console.log('[GRADES ROUTER] Auto-relogin skipped: systemType', connection.systemType, 'is not handled by the grades router, userId:', userId)
    return null
  }
  const username = connection.hacUsername
  const encryptedPassword = connection.encryptedPassword

  if (!username || !encryptedPassword) {
    console.log('[GRADES ROUTER] No stored credentials for auto-relogin, userId:', userId)
    return null
  }

  // ClassLink refused these credentials before (wrong password, CAPTCHA, MFA, lockout).
  // Trying again on every page load would only push the account toward a lockout;
  // the student reconnects in Settings, which clears the flag.
  if (system === 'InfiniteCampus' && connection.syncError === CREDENTIALS_REJECTED) {
    console.log('[GRADES ROUTER] Auto-relogin skipped: ClassLink refused the saved credentials, userId:', userId)
    return null
  }

  let password: string
  try {
    password = decryptPassword(encryptedPassword)
  } catch (e) {
    console.warn('[GRADES ROUTER] Failed to decrypt stored password:', e instanceof Error ? e.message : String(e))
    return null
  }

  console.log('[GRADES ROUTER] Attempting auto-relogin for userId:', userId, 'system:', connection.systemType)

  try {
    const origin = toOrigin(connection.districtUrl)
    let sessionToken: string

    if (system === 'HAC') {
      sessionToken = await loginHAC(origin, username, password, userId)
    } else if (system === 'InfiniteCampus') {
      const token = await reloginInfiniteCampus(origin, username, password, userId)
      if (!token) {
        console.log('[GRADES ROUTER] Auto-relogin skipped: no Infinite Campus SSO district at', origin, 'userId:', userId)
        return null
      }
      sessionToken = token
    } else {
      sessionToken = await loginPowerSchool(origin, username, password, userId)
    }

    // Persist the fresh session cookie to DB
    const stored = getSessionByToken(sessionToken)
    if (stored) {
      await prisma.schoolConnection.update({
        where: { userId },
        data: { cachedSession: wrapCachedSession(stored.sessionData), lastSynced: new Date() },
      }).catch(e => console.warn('[GRADES ROUTER] Non-fatal: failed to persist relogin session:', e instanceof Error ? e.message : String(e)))
    }

    console.log('[GRADES ROUTER] Auto-relogin successful for userId:', userId)
    const entry = getSessionByUserId(userId)
    return { token: sessionToken, session: entry }
  } catch (e) {
    console.warn('[GRADES ROUTER] Auto-relogin failed for userId:', userId, ':', e instanceof Error ? e.message : String(e))
    if (e instanceof ClasslinkLoginError) {
      await prisma.schoolConnection.update({
        where: { userId },
        data: { syncStatus: 'error', syncError: CREDENTIALS_REJECTED },
      }).catch(() => {})
    }
    return null
  }
}

// ── Session resolution with DB fallback + auto-relogin ───────────────────────
// Priority: in-memory session → auto-relogin → DB cache restore → error
// When the in-memory session is gone (backend restart or expired), we try
// auto-relogin first because the DB-cached cookie jar is almost certainly
// expired on HAC's side (~60 min TTL). Only if relogin fails do we fall
// back to restoring the cached cookie as a last resort.

async function resolveSession(userId: number, res: Response): Promise<ReturnType<typeof getSessionByUserId>> {
  // 1. Fast path: in-memory session is still valid
  let entry = getSessionByUserId(userId)
  if (entry) return entry

  // 2. No in-memory session → try auto-relogin with stored credentials
  const reloginResult = await autoRelogin(userId)
  if (reloginResult?.session) {
    entry = reloginResult.session
    if (entry) return entry
  }

  // 3. Auto-relogin failed → last resort: restore from DB cache only if fresh
  // (cookies older than 50 min are dead on HAC's side — restoring them just
  // puts a stale entry in memory that fails on the very next HAC request)
  const connection = await prisma.schoolConnection.findUnique({ where: { userId } }).catch(() => null)
  if (connection?.cachedSession) {
    const unwrapped = unwrapCachedSession(connection.cachedSession)
    if (unwrapped) {
      console.log('[GRADES ROUTER] Last resort: restoring fresh DB-cached session for userId:', userId)
      const restoredToken = restoreSessionFromCache(
        userId,
        connection.systemType as SchoolSystemType,
        toOrigin(connection.districtUrl),
        unwrapped.data,
      )
      if (restoredToken) entry = getSessionByUserId(userId)
    } else {
      console.log('[GRADES ROUTER] DB-cached session is stale — skipping restore for userId:', userId)
    }
  }

  if (!entry) {
    res.status(401).json({
      data: null,
      error: {
        code: 'NO_SCHOOL_SESSION',
        message: 'No active school session. Please log in to your school portal first.',
      },
    })
    return null
  }

  return entry
}

/**
 * Runs an Infinite Campus fetch, and if IC says the session has expired (it
 * outlives our in-memory TTL less reliably than HAC's), signs in again once
 * with the saved credentials and retries.
 */
async function icCall<T>(userId: number, token: string, fn: (token: string) => Promise<T>): Promise<T> {
  try {
    return await fn(token)
  } catch (e) {
    if (!(e instanceof IcSessionExpiredError)) throw e
    deleteSessionByUserId(userId)
    const fresh = await autoRelogin(userId)
    if (!fresh?.token) throw e
    return fn(fresh.token)
  }
}

const IC_GPA_COURSE = (c: { average: string | null }) => ({ average: c.average })

// ── Staleness threshold ────────────────────────────────────────────────────────
const SYNC_STALE_MS = 15 * 60 * 1000 // 15 minutes

function isCacheStale(lastSynced: Date | null): boolean {
  if (!lastSynced) return true
  return Date.now() - lastSynced.getTime() > SYNC_STALE_MS
}

// ── Background grade sync ──────────────────────────────────────────────────────
// Run after /hac/login responds, and by background auto-sync (autoSync.ts, with force: it has
// already decided the data is stale), inside waitUntil() so Vercel keeps the function alive.
// Updates syncStatus on SchoolConnection so the client can poll GET /sync-status.
//
// It stops by `deadline` (default SYNC_BUDGET_MS from now, before Vercel's 60s cutoff), keeping
// what was fetched. Only real portal errors count toward portalDown (see syncFailure.ts).
// Writes one log line per sync (logSyncOutcome).
// Copies the student's name, counselor, graduation year and HAC date of birth into User and
// Profile (background sync). The DOB check never aborts the sync.
async function syncStudentInfo(userId: number, sessionToken: string): Promise<void> {
  const studentInfo = await getStudentInfo(sessionToken)
  if (studentInfo.name?.trim()) {
    // Write to hacName — never overwrite the user's chosen display name
    await prisma.user.update({ where: { id: userId }, data: { hacName: studentInfo.name.trim() } })
    console.log('[GRADES ROUTER] Background sync: updated hacName for userId:', userId)
  }
  const profileUpdate: Record<string, unknown> = {}
  if (studentInfo.counselor?.trim()) profileUpdate.counselorName = studentInfo.counselor.trim()
  const cohortNum = studentInfo.cohortYear ? parseInt(studentInfo.cohortYear.replace(/\D/g, ''), 10) : NaN
  if (!isNaN(cohortNum) && cohortNum > 2000 && cohortNum < 2060) {
    profileUpdate.graduationYear = cohortNum
    const now = new Date()
    const effectiveYear = now.getMonth() >= 7 ? now.getFullYear() + 1 : now.getFullYear()
    const derived = 12 - (cohortNum - effectiveYear)
    if (derived >= 9 && derived <= 12) profileUpdate.gradeLevel = derived
  }
  if (Object.keys(profileUpdate).length > 0) {
    await prisma.profile.upsert({ where: { userId }, create: { userId, ...profileUpdate }, update: profileUpdate })
  }

  // DOB verification — compare HAC-reported DOB against self-reported DOB.
  // Non-fatal: a failure here must never abort the grade sync.
  if (studentInfo.dateOfBirth) {
    const parsedDob = parseHacDate(studentInfo.dateOfBirth)
    if (parsedDob) {
      try {
        const hacDobEncrypted = encryptDob(parsedDob)
        const user = await prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true } })
        if (user) {
          const evaluation = user.dateOfBirth
            ? evaluateDobVerification({ selfReportedDobEncrypted: user.dateOfBirth, hacDobEncrypted })
            : { status: AccountStatus.DOB_MISMATCH_LOCKED, ageYears: null, bannedUntilDate: null }
          const auditAction = evaluation.status === AccountStatus.ACTIVE
            ? 'DOB_MATCH_VERIFIED'
            : evaluation.status === AccountStatus.UNDER_13_BANNED
              ? 'UNDER_13_BANNED'
              : 'DOB_MISMATCH_LOCKED'
          await prisma.$transaction([
            prisma.user.update({
              where: { id: userId },
              data: {
                hacDateOfBirth: hacDobEncrypted,
                accountStatus: evaluation.status,
                bannedUntilDate: evaluation.bannedUntilDate,
              },
            }),
            prisma.complianceAuditLog.create({
              data: { userId, resourceType: 'user_identity', resourceId: String(userId), action: 'HAC_DOB_SYNCED', ipAddress: 'background-sync' },
            }),
            prisma.complianceAuditLog.create({
              data: { userId, resourceType: 'user_identity', resourceId: String(userId), action: auditAction, ipAddress: 'background-sync' },
            }),
          ])
        }
      } catch (dobErr) {
        logger.error('grades.dobVerification.failed', { userId, error: dobErr instanceof Error ? dobErr.message : String(dobErr) })
        // Non-fatal — DOB comparison failure must not abort the grade sync.
      }
    }
  }
}

/** Time allowed after the deadline to record a failure (Vercel stops the function at 60s). */
const RECORD_MARGIN_MS = 5_000

export interface BackgroundSyncOptions {
  force?: boolean
  trigger?: SyncTrigger
  /** When the sync began, for the logged duration (autoSync includes its re-login). */
  startedAt?: number
  /** Epoch ms by which the sync must stop. */
  deadline?: number
}

/**
 * Save the classwork of this semester's finished grading periods, for the GPA
 * what-if's semester averages. One period at a time: each is a postback on the
 * same portal page. A period saved within PAST_PERIOD_TTL_MS is not fetched again.
 */
async function cacheEarlierPeriods(userId: number, token: string, periods: string[]): Promise<void> {
  for (const period of periods) {
    const key = `classwork:${period}`
    if (await readHacCache(userId, key, PAST_PERIOD_TTL_MS)) continue
    const data = await hacGrades(token, period)
    // A portal that ignores the period sends the current one back: don't save it as this one.
    if (data.currentPeriod !== period) continue
    await writeHacCache(userId, key, { classes: data.classes, availablePeriods: data.availablePeriods, currentPeriod: data.currentPeriod })
  }
}

export async function runBackgroundSync(userId: number, sessionToken: string, opts: BackgroundSyncOptions = {}): Promise<void> {
  const startedAt = opts.startedAt ?? Date.now()
  const deadline = opts.deadline ?? Date.now() + SYNC_BUDGET_MS
  const trigger = opts.trigger ?? 'unknown'
  const step = <T,>(work: Promise<T>) => beforeDeadline(work, deadline)
  const watch = watchForSuspension()
  let outcome: SyncOutcome = 'success'
  let failureType: SyncFailureType | null = null
  console.log('[GRADES ROUTER] Background sync starting for userId:', userId)
  try {
    // Persist session cookie immediately so restart-recovery works even if sync fails
    try {
      const stored = getSessionByToken(sessionToken)
      if (stored) {
        await step(prisma.schoolConnection.update({
          where: { userId },
          data: { cachedSession: wrapCachedSession(stored.sessionData) },
        }))
      }
    } catch (e) {
      if (e instanceof SyncDeadlineError) throw e
      console.warn('[GRADES ROUTER] Background sync: could not persist session:', e instanceof Error ? e.message : String(e))
    }

    // Staleness check — skip re-scrape if data is fresh
    const connection = await step(prisma.schoolConnection.findUnique({ where: { userId } }).catch(() => null))
    if (!opts.force && connection && !isCacheStale(connection.lastSynced)) {
      console.log('[GRADES ROUTER] Background sync skipped — data fresh, last synced:', connection.lastSynced)
      await prisma.schoolConnection.update({ where: { userId }, data: { syncStatus: 'complete' } }).catch(() => {})
      outcome = 'skipped_fresh'
      return
    }

    // Mark sync in progress
    await step(prisma.schoolConnection.update({
      where: { userId },
      data: { syncStatus: 'syncing', syncError: null },
    }).catch(() => {}))

    let prewarm: Promise<void> | null = null
    const entry = getSessionByUserId(userId)
    if (!entry) throw new Error('Session expired before sync could run')

    if (entry.session.systemType === 'HAC') {
      // Sync student info into User + Profile
      try {
        await step(syncStudentInfo(userId, sessionToken))
      } catch (infoErr) {
        if (infoErr instanceof SyncDeadlineError) throw infoErr
        console.warn('[GRADES ROUTER] Background sync: student info fetch failed (non-fatal):',
          infoErr instanceof Error ? infoErr.message : String(infoErr))
      }

      // Fetch HAC grades to seed the classwork cache (non-fatal — some districts or account
      // types have Classes/Classwork disabled; in that case skip the cache write and let the
      // other endpoints (transcript, schedule, etc.) still populate so the sync is not a total
      // failure). The on-demand /classwork route will surface a clear error to the client.
      // The cache is written as soon as the grades arrive, even if that is after the deadline.
      let earlier: string[] = []
      try {
        await step(hacGrades(entry.token).then(({ classes, availablePeriods, currentPeriod }) => {
          earlier = earlierSemesterPeriods(availablePeriods, currentPeriod)
          return writeHacCache(userId, 'classwork:__default__', { classes, availablePeriods, currentPeriod })
        }))
      } catch (cwErr) {
        if (cwErr instanceof SyncDeadlineError) throw cwErr
        outcome = 'partial'
        failureType = classifySyncFailure(cwErr, { suspended: watch.suspended() })
        console.warn('[GRADES ROUTER] Background sync: classwork fetch failed (non-fatal):',
          cwErr instanceof Error ? cwErr.message : String(cwErr))
      }

      // Pre-warm the remaining slow endpoints in parallel, non-fatal. Each saves its own cache
      // entry as it arrives; whatever hasn't arrived by the deadline is left for next time.
      prewarm = Promise.allSettled([
        hacTranscript(entry.token).then(t => writeHacCache(userId, 'transcript', t)),
        getSchedule(entry.token).then(s => writeHacCache(userId, 'schedule', s)),
        getAttendance(entry.token, 0).then(a => writeHacCache(userId, 'attendance:0', a)),
        getContactTeachers(entry.token).then(c => writeHacCache(userId, 'contactTeachers', c)),
        cacheEarlierPeriods(userId, entry.token, earlier),
      ]).then(results => {
        const ok = results.filter(r => r.status === 'fulfilled').length
        console.log(`[GRADES ROUTER] Cache pre-warm: ${ok}/${results.length} endpoints cached for userId:`, userId)
      })
    } else if (entry.session.systemType === 'InfiniteCampus') {
      // Grades are the whole point of an IC sync, so a failure here fails the sync.
      await step(icCall(userId, entry.token, t => getIcClasswork(t)).then(cw =>
        writeHacCache(userId, 'classwork:__default__', cw)))
      prewarm = Promise.allSettled([
        icCall(userId, entry.token, t => getIcSchedule(t)).then(s => writeHacCache(userId, 'schedule', s)),
        icCall(userId, entry.token, t => getIcContactTeachers(t)).then(c => writeHacCache(userId, 'contactTeachers', c)),
      ]).then(results => {
        const ok = results.filter(r => r.status === 'fulfilled').length
        console.log(`[GRADES ROUTER] IC cache pre-warm: ${ok}/${results.length} endpoints cached for userId:`, userId)
      })
    }

    await step(prisma.schoolConnection.update({
      where: { userId },
      data: { syncStatus: 'complete', syncError: null, lastSynced: new Date(), consecutiveSyncFailures: 0 },
    }).catch(() => {}))
    console.log('[GRADES ROUTER] Background sync complete for userId:', userId)

    if (prewarm) {
      try {
        await step(prewarm)
      } catch {
        // Deadline: the grades are saved and the sync is recorded as complete already.
        outcome = 'partial'
        failureType = 'deadline'
      }
    }
  } catch (err) {
    failureType = classifySyncFailure(err, { suspended: watch.suspended() })
    outcome = failureType === 'deadline' || failureType === 'server_suspended' ? 'interrupted' : 'failed'
    console.error('[GRADES ROUTER] Background sync failed for userId:', userId, ':', failureType,
      err instanceof Error ? err.message : String(err))
    // Store a safe category code, never raw exception text: syncError is returned to the client
    // via GET /sync-status. Only real portal errors count toward consecutiveSyncFailures, which
    // drives the "your school portal is down" notice (portalDown). Our own deadline, the server
    // being frozen mid-sync and database errors used to be reported to students as an outage.
    // The deadline may have passed already: allow a short margin to record the outcome.
    await beforeDeadline(prisma.schoolConnection.update({
      where: { userId },
      data: {
        syncStatus: 'error',
        syncError: syncErrorCode(failureType),
        ...(countsAsPortalFailure(failureType) ? { consecutiveSyncFailures: { increment: 1 } } : {}),
      },
    }), Math.max(deadline, Date.now()) + RECORD_MARGIN_MS).catch(() => {})
  } finally {
    watch.stop()
    logSyncOutcome({ source: 'portal', userId, trigger, startedAt, outcome, failureType })
  }
}

/**
 * The portal just answered with live grades, so it isn't down: clear an "unreachable" record
 * left by earlier background syncs (it drives the "portal is down" notice). Runs after the
 * response, inside waitUntil.
 */
function clearPortalDown(userId: number): void {
  waitUntil(prisma.schoolConnection.updateMany({
    where: { userId, syncError: 'UNREACHABLE' },
    data: { syncError: null, consecutiveSyncFailures: 0 },
  }).then(() => {}, () => {}))
}

// ── Routes ─────────────────────────────────────────────────────────────────────

router.post('/hac/login', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  console.log('[GRADES ROUTER] HAC login route hit')
  // The function's 60s limit runs from here, so the background sync's budget does too.
  const requestStartedAt = Date.now()

  const parse = hacLoginSchema.safeParse(req.body)

  if (!parse.success) {
    console.log('[GRADES ROUTER] HAC validation failed:', parse.error.errors)

    res.status(400).json({
      data: null,
      error: {
        code: 'VALIDATION_ERROR',
        message: parse.error.errors[0]?.message ?? 'Invalid request',
      },
    })

    return
  }

  const { baseUrl, username, password, clsessionCookie } = parse.data
  const userId = req.userId!

  console.log('[GRADES ROUTER] HAC login parsed:', {
    userId,
    baseUrl,
    usernameExists: Boolean(username),
    passwordExists: Boolean(password),
    hasClSessionCookie: Boolean(clsessionCookie),
  })

  try {
    let resolvedBaseUrl = baseUrl

    if (clsessionCookie) {
      const cl = buildSessionWithCLCookie(clsessionCookie, baseUrl)
      resolvedBaseUrl = cl.districtUrl
    }

    // SSRF guard: baseUrl (and any URL derived from the ClassLink cookie) is
    // fully attacker-controlled — reject anything that isn't a public http(s) host
    // before the server makes an outbound request to it.
    try {
      await assertPublicHttpUrl(resolvedBaseUrl)
    } catch (e) {
      res.status(400).json({
        data: null,
        error: { code: 'VALIDATION_ERROR', message: e instanceof Error ? e.message : 'Invalid baseUrl' },
      })
      return
    }

    console.log('[GRADES ROUTER] Calling loginHAC:', {
      resolvedBaseUrl,
      userId,
    })

    const sessionToken = await loginHAC(
      resolvedBaseUrl,
      username,
      password,
      userId,
      clsessionCookie,
    )

    console.log('[GRADES ROUTER] loginHAC success:', {
      hasSessionToken: Boolean(sessionToken),
    })

    // Block if another account already owns this school username
    const taken = await prisma.schoolConnection.findFirst({
      where: {
        systemType: 'HAC',
        districtUrl: resolvedBaseUrl,
        hacUsername: username,
        NOT: { userId },
      },
    })
    if (taken) {
      res.status(409).json({
        data: null,
        error: {
          code: 'SCHOOL_ACCOUNT_TAKEN',
          message: 'This school account is already linked to another NextStep account. Each school ID can only be used once.',
        },
      })
      return
    }

    // Encrypt and store the HAC password for auto-relogin when sessions expire
    let encryptedPassword: string | null = null
    try {
      encryptedPassword = encryptPassword(password)
    } catch (e) {
      console.warn('[GRADES ROUTER] Non-fatal: could not encrypt HAC password:', e instanceof Error ? e.message : String(e))
    }

    await prisma.schoolConnection.upsert({
      where: { userId },
      update: {
        systemType: 'HAC',
        districtUrl: resolvedBaseUrl,
        hacUsername: username,
        ...(encryptedPassword ? { encryptedPassword: encryptedPassword } : {}),
        lastSynced: new Date(),
        // The saved credentials work again: clear earlier failures, which also lifts
        // background sync's pause after a rejected password (autoSync.ts).
        syncError: null,
        consecutiveSyncFailures: 0,
      },
      create: {
        userId,
        systemType: 'HAC',
        districtUrl: resolvedBaseUrl,
        hacUsername: username,
        ...(encryptedPassword ? { encryptedPassword: encryptedPassword } : {}),
      },
    })

    // Auto-assign developer role if recognized HAC username
    const DEV_USERNAMES = ['K2008105', 'K2308016']
    if (DEV_USERNAMES.includes(username.trim())) {
      try {
        await prisma.user.update({
          where: { id: userId },
          data: {
            role: 'DEV',
          },
        })
        console.log('[GRADES ROUTER] Auto-assigned DEV role + tag for HAC user:', username)
      } catch (devErr) {
        console.warn('[GRADES ROUTER] Non-fatal: could not assign DEV role:', devErr instanceof Error ? devErr.message : String(devErr))
      }
    }

    // Respond immediately — all remaining work (session cache, student info, grade sync)
    // runs in the background so the client is not blocked by HAC scraping.
    res.json({
      data: {
        sessionToken,
        systemType: 'HAC',
        districtUrl: resolvedBaseUrl,
        expiresIn: 1800,
      },
    })

    // Persist session + sync grades in the background. waitUntil keeps the function running
    // after the response: without it Vercel could freeze the sync mid-request, and the requests
    // that timed out when it thawed were reported as the portal being down.
    waitUntil(runBackgroundSync(userId, sessionToken, {
      trigger: 'portal_connect',
      deadline: requestStartedAt + SYNC_BUDGET_MS,
    }).catch(e =>
      console.error('[GRADES ROUTER] Unhandled background sync error:', e instanceof Error ? e.message : String(e))
    ))
  } catch (err: unknown) {
    sendError(res, 'HAC_LOGIN', err, 'LOGIN_FAILED')
  }
}))

router.post('/powerschool/login', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  console.log('[GRADES ROUTER] PowerSchool login route hit')

  const parse = psLoginSchema.safeParse(req.body)

  if (!parse.success) {
    console.log('[GRADES ROUTER] PowerSchool validation failed:', parse.error.errors)

    res.status(400).json({
      data: null,
      error: {
        code: 'VALIDATION_ERROR',
        message: parse.error.errors[0]?.message ?? 'Invalid request',
      },
    })

    return
  }

  const { baseUrl, username, password } = parse.data
  const userId = req.userId!

  console.log('[GRADES ROUTER] PowerSchool login parsed:', {
    userId,
    baseUrl,
    usernameExists: Boolean(username),
    passwordExists: Boolean(password),
  })

  try {
    await assertPublicHttpUrl(baseUrl)
  } catch (e) {
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: e instanceof Error ? e.message : 'Invalid baseUrl' },
    })
    return
  }

  try {
    const sessionToken = await loginPowerSchool(baseUrl, username, password, userId)

    // Encrypt and store the PowerSchool password for auto-relogin when sessions expire
    let encryptedPsPassword: string | null = null
    try {
      encryptedPsPassword = encryptPassword(password)
    } catch (e) {
      console.warn('[GRADES ROUTER] Non-fatal: could not encrypt PS password:', e instanceof Error ? e.message : String(e))
    }

    await prisma.schoolConnection.upsert({
      where: { userId },
      update: {
        systemType: 'PowerSchool',
        districtUrl: baseUrl,
        // Stored like HAC's: auto-relogin (sessionResolver) needs it for PowerSchool too.
        hacUsername: username,
        ...(encryptedPsPassword ? { encryptedPassword: encryptedPsPassword } : {}),
        lastSynced: new Date(),
        syncError: null,
        consecutiveSyncFailures: 0,
      },
      create: {
        userId,
        systemType: 'PowerSchool',
        districtUrl: baseUrl,
        hacUsername: username,
        ...(encryptedPsPassword ? { encryptedPassword: encryptedPsPassword } : {}),
      },
    })

    // Persist the session cookie to DB so it can survive backend restarts
    try {
      const stored = getSessionByToken(sessionToken)
      if (stored) {
        await prisma.schoolConnection.update({
          where: { userId },
          data: { cachedSession: wrapCachedSession(stored.sessionData) },
        })
        console.log('[GRADES ROUTER] PS session cached to DB for userId:', userId)
      }
    } catch (cacheErr) {
      console.warn('[GRADES ROUTER] Non-fatal: could not cache PS session:',
        cacheErr instanceof Error ? cacheErr.message : String(cacheErr))
    }

    res.json({
      data: {
        sessionToken,
        systemType: 'PowerSchool',
        districtUrl: baseUrl,
        expiresIn: 1800,
      },
    })
  } catch (err: unknown) {
    sendError(res, 'POWERSCHOOL_LOGIN', err, 'LOGIN_FAILED')
  }
}))

router.get('/current', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId!

  // HAC and Infinite Campus: answer from the current period's classwork cache when it's fresh, before
  // any portal login. It is the same scrape /classwork, /gpa and the background sync already keep
  // (CLASSWORK_TTL_MS), so the dashboard and the Grades page show the same classes. A live answer
  // here means a portal login plus a full scrape, about 10s on a cold server.
  // `cached: true` tells the client this says nothing about whether the portal is reachable now.
  const [connection, cached] = await Promise.all([
    prisma.schoolConnection.findUnique({ where: { userId }, select: { systemType: true } }).catch(() => null),
    readHacCache(userId, 'classwork:__default__', CLASSWORK_TTL_MS) as Promise<{ classes?: unknown } | null>,
  ])
  if (
    (connection?.systemType === 'HAC' || connection?.systemType === 'InfiniteCampus')
    && Array.isArray(cached?.classes)
  ) {
    res.json({
      data: {
        systemType: connection.systemType,
        grades: normalizeHacGrades(cached.classes as Parameters<typeof normalizeHacGrades>[0]),
        cached: true,
      },
    })
    return
  }

  const entry = await resolveSession(userId, res)
  if (!entry) return

  try {
    // Extend session on successful access
    touchSession(userId)

    if (entry.session.systemType === 'HAC' || entry.session.systemType === 'InfiniteCampus') {
      const live = entry.session.systemType === 'HAC'
        ? await hacGrades(entry.token)
        : await icCall(userId, entry.token, t => getIcClasswork(t))
      // Keep it for the next load (and for /classwork, which reads the same entry).
      void writeHacCache(userId, 'classwork:__default__', live)
      const normalizedGrades = normalizeHacGrades(live.classes)
      clearPortalDown(userId)

      res.json({
        data: {
          systemType: entry.session.systemType,
          grades: normalizedGrades,
        },
      })
    } else {
      const rawPsGrades = await psGrades(entry.token)
      const normalizedGrades = normalizePsGrades(rawPsGrades)
      clearPortalDown(userId)

      res.json({
        data: {
          systemType: entry.session.systemType,
          grades: normalizedGrades,
        },
      })
    }
  } catch (err: unknown) {
    sendError(res, 'FETCH_CURRENT_GRADES', err, 'FETCH_ERROR')
  }
}))

router.get('/transcript', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  if (entry.session.systemType === 'InfiniteCampus') {
    res.status(400).json({ data: null, error: { code: 'UNSUPPORTED', message: 'Transcripts are not available for Infinite Campus districts yet' } })
    return
  }

  try {
    const cached = await readHacCache(req.userId!, 'transcript', HAC_CACHE_TTL_MS.transcript)
    if (cached) {
      res.json({ data: { systemType: entry.session.systemType, transcript: cached } })
      return
    }

    let transcript: object
    if (entry.session.systemType === 'HAC') {
      transcript = await hacTranscript(entry.token)
    } else {
      transcript = await psTranscript(entry.token)
    }

    void writeHacCache(req.userId!, 'transcript', transcript)
    res.json({ data: { systemType: entry.session.systemType, transcript } })
  } catch (err: unknown) {
    sendError(res, 'FETCH_TRANSCRIPT', err, 'FETCH_ERROR')
  }
}))

router.get('/schedule', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  if (entry.session.systemType !== 'HAC' && entry.session.systemType !== 'InfiniteCampus') {
    res.status(400).json({
      data: null,
      error: {
        code: 'UNSUPPORTED',
        message: 'Schedule is only available for HAC and Infinite Campus districts',
      },
    })

    return
  }

  try {
    const cached = await readHacCache(req.userId!, 'schedule', HAC_CACHE_TTL_MS.schedule)
    if (cached) {
      res.json({ data: { schedule: cached } })
      return
    }

    const schedule = entry.session.systemType === 'HAC'
      ? await getSchedule(entry.token)
      : await icCall(req.userId!, entry.token, t => getIcSchedule(t))
    void writeHacCache(req.userId!, 'schedule', schedule)
    res.json({ data: { schedule } })
  } catch (err: unknown) {
    sendError(res, 'FETCH_SCHEDULE', err, 'FETCH_ERROR')
  }
}))

router.get('/gpa', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  try {
    let unweightedGpa: number | null = null
    let weightedGpa: number | null = null
    let courseCount = 0

    if (entry.session.systemType === 'HAC') {
      // Reuse transcript cache — GPA data lives on the same page
      const cachedTranscript = await readHacCache(req.userId!, 'transcript', HAC_CACHE_TTL_MS.transcript)
      const rawTranscript = cachedTranscript ?? await (async () => {
        const t = await hacTranscript(entry.token)
        void writeHacCache(req.userId!, 'transcript', t)
        return t
      })()
      const t = rawTranscript as { weightedGPA?: string | null; unweightedGPA?: string | null; semesters?: Array<{ courses: unknown[] }> }

      const w = parseFloat(t.weightedGPA ?? '')
      const u = parseFloat(t.unweightedGPA ?? '')
      if (!isNaN(w)) weightedGpa   = Math.round(w * 1000) / 1000
      if (!isNaN(u)) unweightedGpa = Math.round(u * 1000) / 1000

      courseCount = (t.semesters ?? []).reduce((acc, s) => acc + (s.courses?.length ?? 0), 0)
    } else if (entry.session.systemType === 'InfiniteCampus') {
      // No transcript yet: the GPA of this term's course grades (same scale as PowerSchool's).
      const cached = await readHacCache(req.userId!, 'classwork:__default__', CLASSWORK_TTL_MS) as { classes?: Array<{ average: string | null }> } | null
      const classes = cached?.classes ?? await (async () => {
        const cw = await icCall(req.userId!, entry.token, t => getIcClasswork(t))
        void writeHacCache(req.userId!, 'classwork:__default__', cw)
        return cw.classes
      })()
      const graded = classes.filter(c => c.average)
      courseCount = graded.length
      const gpa = computeGPA(graded.map(IC_GPA_COURSE))
      unweightedGpa = gpa
      weightedGpa = gpa
    } else {
      const ps = await psGrades(entry.token)
      courseCount = ps.length
      const rawGrades = ps.map(c => ({ average: c.grade }))
      const gpa = computeGPA(rawGrades)
      unweightedGpa = gpa
      weightedGpa   = gpa
    }

    // Persist GPA to Profile so counselors can see it
    const gpaUpdate: Record<string, number> = {}
    if (weightedGpa !== null)   gpaUpdate.weightedGpa   = weightedGpa
    if (unweightedGpa !== null) gpaUpdate.unweightedGpa = unweightedGpa
    if (Object.keys(gpaUpdate).length > 0) {
      await prisma.profile.upsert({
        where:  { userId: req.userId! },
        create: { userId: req.userId!, ...gpaUpdate },
        update: gpaUpdate,
      }).catch(() => { /* non-fatal */ })
    }

    res.json({
      data: {
        gpa: unweightedGpa,
        unweightedGpa,
        weightedGpa,
        courseCount,
        systemType: entry.session.systemType,
      },
    })
  } catch (err: unknown) {
    sendError(res, 'FETCH_GPA', err, 'FETCH_ERROR')
  }
}))

router.get('/info', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  if (entry.session.systemType !== 'HAC') {
    res.status(400).json({
      data: null,
      error: {
        code: 'UNSUPPORTED',
        message: 'Student info lookup is only available for HAC districts',
      },
    })

    return
  }

  try {
    const info = await getStudentInfo(entry.token)

    res.json({
      data: info,
    })
  } catch (err: unknown) {
    sendError(res, 'FETCH_STUDENT_INFO', err, 'FETCH_ERROR')
  }
}))

router.delete('/session', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId!
  deleteSessionByUserId(userId)

  // Delete the SchoolConnection record entirely — this is a true disconnect.
  // autoRelogin checks for this record before attempting re-login, so removing it
  // prevents any silent refresh from re-establishing the HAC session.
  try {
    await prisma.schoolConnection.deleteMany({ where: { userId } })
  } catch (err) {
    console.warn('[GRADES ROUTER] Failed to delete SchoolConnection on disconnect:',
      err instanceof Error ? err.message : String(err))
  }

  res.json({ data: { disconnected: true } })
}))

router.get('/status', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId!

  let entry = getSessionByUserId(userId)

  // If no in-memory session, proactively re-login with stored credentials so
  // subsequent grade requests don't have to pay the relogin cost themselves.
  // This is called by the app layout on every page load, so a real fresh
  // session is ready before the user navigates to any grade page.
  // We do NOT restore the stale DB-cached cookie here — HAC cookies expire in
  // ~60 min, so restoring a stale cookie into memory causes resolveSession to
  // skip auto-relogin and then fail when HAC rejects the dead cookie.
  if (!entry) {
    const reloginResult = await autoRelogin(userId)
    if (reloginResult?.session) entry = reloginResult.session
  }

  const connection = await prisma.schoolConnection.findUnique({
    where: { userId },
  })

  // Consider the portal "connected" if a SchoolConnection record exists
  // (user has linked their portal at least once), even if the in-memory
  // session expired. This prevents the UI from asking the user to
  // reconnect every time the backend restarts.
  const isConnected = Boolean(entry) || Boolean(connection)

  res.json({
    data: {
      connected: isConnected,
      systemType: entry?.session.systemType ?? connection?.systemType ?? null,
      districtUrl: entry?.session.baseUrl ?? connection?.districtUrl ?? null,
      lastSynced: connection?.lastSynced ?? null,
      sessionExpiresIn: entry
        ? Math.max(0, Math.floor((entry.session.expiresAt - Date.now()) / 1000))
        : 0,
    },
  })
}))

router.get('/sync-status', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId!
  const connection = await prisma.schoolConnection.findUnique({
    where: { userId },
    select: { syncStatus: true, syncError: true, lastSynced: true, consecutiveSyncFailures: true },
  }).catch(() => null)

  if (!connection) {
    res.json({ data: { status: 'idle', lastSyncedAt: null, errorMessage: null, consecutiveSyncFailures: 0, portalDown: false } })
    return
  }

  // A portal is considered "down" when the last error is UNREACHABLE (the portal
  // was genuinely unreachable, not just a credentials problem) AND we have seen
  // at least 2 consecutive failures. Threshold of 2 avoids false-positive alerts
  // from a single transient network blip — two consecutive UNREACHABLE cycles
  // is a strong signal the portal itself is the problem.
  const portalDown =
    connection.syncError === 'UNREACHABLE' && connection.consecutiveSyncFailures >= 2

  res.json({
    data: {
      status: connection.syncStatus ?? 'idle',
      lastSyncedAt: connection.lastSynced ?? null,
      errorMessage: connection.syncError ?? null,
      consecutiveSyncFailures: connection.consecutiveSyncFailures,
      portalDown,
    },
  })
}))

router.get('/classwork', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  // A finished grading period no longer changes: answer from its saved copy
  // without signing in to the portal, which can take several seconds.
  const asked = typeof req.query.period === 'string' ? req.query.period : undefined
  if (asked) {
    const [now, saved] = await Promise.all([
      readHacCache(req.userId!, 'classwork:__default__', PAST_PERIOD_TTL_MS) as Promise<{ availablePeriods?: string[]; currentPeriod?: string } | null>,
      readHacCache(req.userId!, `classwork:${asked}`, PAST_PERIOD_TTL_MS) as Promise<{ classes?: unknown; currentPeriod?: string } | null>,
    ])
    if (
      Array.isArray(saved?.classes) && saved?.currentPeriod === asked
      && isPastPeriod(now?.availablePeriods ?? [], now?.currentPeriod ?? '', asked)
    ) {
      res.json({ data: saved })
      return
    }
  }

  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  if (entry.session.systemType === 'InfiniteCampus') {
    try {
      touchSession(req.userId!)
      const period = req.query.period as string | undefined
      const cacheKey = `classwork:${period ?? '__default__'}`
      const cached = await readHacCache(req.userId!, cacheKey, CLASSWORK_TTL_MS)
      if (cached) {
        res.json({ data: cached })
        return
      }
      const data = await icCall(req.userId!, entry.token, t => getIcClasswork(t, period))
      void writeHacCache(req.userId!, cacheKey, data)
      res.json({ data })
    } catch (err: unknown) {
      sendError(res, 'FETCH_CLASSWORK', err, 'FETCH_ERROR')
    }
    return
  }

  if (entry.session.systemType !== 'HAC') {
    res.status(400).json({ data: null, error: { code: 'UNSUPPORTED', message: 'Classwork is only available for HAC districts' } })
    return
  }

  try {
    touchSession(req.userId!)
    const period = req.query.period as string | undefined
    const cacheKey = `classwork:${period ?? '__default__'}`

    const cached = await readHacCache(req.userId!, cacheKey, CLASSWORK_TTL_MS)
    if (cached) {
      // Bypass old cache entries that predate category-weight scraping
      const hasWeights = (cached as { classes?: Array<{ categoryWeights?: unknown }> })
        .classes?.some(c => c.categoryWeights != null)
      if (hasWeights) {
        res.json({ data: cached })
        return
      }
    }

    const { classes, availablePeriods, currentPeriod } = await hacGrades(entry.token, period)
    void writeHacCache(req.userId!, cacheKey, { classes, availablePeriods, currentPeriod })
    res.json({ data: { classes, availablePeriods, currentPeriod } })
  } catch (err: unknown) {
    sendError(res, 'FETCH_CLASSWORK', err, 'FETCH_ERROR')
  }
}))

// Course levels a student set by hand in the GPA what-if (e.g. a class whose
// name doesn't say it's AP). Keyed by course name; saved on the account so the
// choice survives logout and follows the student to other devices.
const COURSE_LEVELS = ['Regular', 'Pre-AP', 'AP', 'Dual Credit'] as const
const courseLevelsSchema = z.object({
  levels: z.record(z.string().trim().min(1).max(200), z.enum(COURSE_LEVELS))
    .refine(r => Object.keys(r).length <= 100, 'Too many courses'),
})

function readCourseLevels(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && (COURSE_LEVELS as readonly string[]).includes(v)) out[k] = v
  }
  return out
}

router.get('/course-levels', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const profile = await prisma.profile.findUnique({
    where: { userId: req.userId! },
    select: { courseLevelOverrides: true },
  })
  res.json({ data: { levels: readCourseLevels(profile?.courseLevelOverrides) } })
}))

router.put('/course-levels', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const parsed = courseLevelsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'Invalid course levels' } })
    return
  }
  const levels = parsed.data.levels
  await prisma.profile.upsert({
    where: { userId: req.userId! },
    update: { courseLevelOverrides: levels },
    create: { userId: req.userId!, courseLevelOverrides: levels },
  })
  res.json({ data: { levels } })
}))

// Category weights a student set by hand in a class's What if card, for a class
// whose portal weights are missing or wrong. Keyed by course name, then category;
// saved on the account like course levels.
const categoryWeightsSchema = z.object({
  weights: z.record(
    z.string().trim().min(1).max(200),
    z.record(z.string().trim().min(1).max(100), z.number().min(0).max(1))
      .refine(r => Object.keys(r).length <= 20, 'Too many categories'),
  ).refine(r => Object.keys(r).length <= 100, 'Too many courses'),
})

function readCategoryWeights(raw: unknown): Record<string, Record<string, number>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, Record<string, number>> = {}
  for (const [course, cats] of Object.entries(raw as Record<string, unknown>)) {
    if (!cats || typeof cats !== 'object' || Array.isArray(cats)) continue
    const clean: Record<string, number> = {}
    for (const [cat, w] of Object.entries(cats as Record<string, unknown>)) {
      if (typeof w === 'number' && Number.isFinite(w) && w >= 0 && w <= 1) clean[cat] = w
    }
    if (Object.keys(clean).length) out[course] = clean
  }
  return out
}

router.get('/category-weights', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const profile = await prisma.profile.findUnique({
    where: { userId: req.userId! },
    select: { categoryWeightOverrides: true },
  })
  res.json({ data: { weights: readCategoryWeights(profile?.categoryWeightOverrides) } })
}))

router.put('/category-weights', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const parsed = categoryWeightsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'Invalid category weights' } })
    return
  }
  // Drop classes with nothing set, so clearing a class's weights removes it.
  const weights = Object.fromEntries(Object.entries(parsed.data.weights).filter(([, cats]) => Object.keys(cats).length > 0))
  await prisma.profile.upsert({
    where: { userId: req.userId! },
    update: { categoryWeightOverrides: weights },
    create: { userId: req.userId!, categoryWeightOverrides: weights },
  })
  res.json({ data: { weights } })
}))

router.get('/report-card', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  if (entry.session.systemType !== 'HAC') {
    res.status(400).json({ data: null, error: { code: 'UNSUPPORTED', message: 'Report card is only available for HAC districts' } })
    return
  }

  try {
    touchSession(req.userId!)
    const period = req.query.period as string | undefined
    const cacheKey = `reportCard:${period ?? '__default__'}`

    const cached = await readHacCache(req.userId!, cacheKey, REPORT_CARD_TTL_MS)
    if (cached) {
      res.json({ data: cached })
      return
    }

    const { reportingPeriods, currentPeriod, message, courses } = await getReportCard(entry.token, period)
    const payload = { reportingPeriods, currentPeriod, courses, ...(message ? { message } : {}) }
    void writeHacCache(req.userId!, cacheKey, payload)
    res.json({ data: payload })
  } catch (err: unknown) {
    sendError(res, 'FETCH_REPORT_CARD', err, 'FETCH_ERROR')
  }
}))

router.get('/progress-report', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  if (entry.session.systemType !== 'HAC') {
    res.status(400).json({ data: null, error: { code: 'UNSUPPORTED', message: 'Progress report is only available for HAC districts' } })
    return
  }

  try {
    touchSession(req.userId!)
    const date = req.query.date as string | undefined
    const cacheKey = `progressReport:${date ?? '__default__'}`

    const cached = await readHacCache(req.userId!, cacheKey, PROGRESS_TTL_MS)
    if (cached) {
      res.json({ data: cached })
      return
    }

    const data = await getProgressReport(entry.token, date)
    void writeHacCache(req.userId!, cacheKey, data)
    res.json({ data })
  } catch (err: unknown) {
    sendError(res, 'FETCH_PROGRESS_REPORT', err, 'FETCH_ERROR')
  }
}))

router.get('/attendance', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  if (entry.session.systemType !== 'HAC') {
    res.status(400).json({ data: null, error: { code: 'UNSUPPORTED', message: 'Attendance is only available for HAC districts' } })
    return
  }

  try {
    touchSession(req.userId!)
    const offset = parseInt(String(req.query.monthOffset ?? '0')) || 0
    const cacheKey = `attendance:${offset}`

    const cached = await readHacCache(req.userId!, cacheKey, ATTENDANCE_TTL_MS)
    if (cached) {
      res.json({ data: cached })
      return
    }

    const data = await getAttendance(entry.token, offset)
    void writeHacCache(req.userId!, cacheKey, data)
    await writeAuditLog({
      userId: req.userId!,
      resourceType: 'ATTENDANCE',
      action: 'ATTENDANCE_VIEW',
      ipAddress: req.ip ?? 'unknown',
    })
    res.json({ data })
  } catch (err: unknown) {
    sendError(res, 'FETCH_ATTENDANCE', err, 'FETCH_ERROR')
  }
}))

router.get('/contact-teachers', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const entry = await resolveSession(req.userId!, res)
  if (!entry) return

  if (entry.session.systemType !== 'HAC' && entry.session.systemType !== 'InfiniteCampus') {
    res.status(400).json({ data: null, error: { code: 'UNSUPPORTED', message: 'Contact teachers is only available for HAC and Infinite Campus districts' } })
    return
  }

  try {
    touchSession(req.userId!)
    const cached = await readHacCache(req.userId!, 'contactTeachers', HAC_CACHE_TTL_MS.contactTeachers)
    if (cached) {
      res.json({ data: cached })
      return
    }

    const data = entry.session.systemType === 'HAC'
      ? await getContactTeachers(entry.token)
      : await icCall(req.userId!, entry.token, t => getIcContactTeachers(t))
    void writeHacCache(req.userId!, 'contactTeachers', data)
    res.json({ data })
  } catch (err: unknown) {
    sendError(res, 'FETCH_CONTACT_TEACHERS', err, 'FETCH_ERROR')
  }
}))

// ── Re-sync student profile from HAC (counselor, graduation year, name) ────
router.post('/sync-profile', asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId!

  // Force a fresh login rather than relying on a potentially-stale cached cookie.
  // autoRelogin uses stored encrypted credentials to get a brand-new HAC session.
  const connection = await prisma.schoolConnection.findUnique({ where: { userId } })
  if (!connection) {
    res.status(401).json({ data: null, error: { code: 'NOT_CONNECTED', message: 'No school portal connected. Go to Settings to connect your HAC account.' } })
    return
  }
  if (connection.systemType === 'InfiniteCampus') {
    // IC has no student-info page we read yet: "resync" means fresh grades.
    const relogin = connection.encryptedPassword ? await autoRelogin(userId) : null
    if (!relogin?.token) {
      res.status(401).json({ data: null, error: { code: 'RELOGIN_FAILED', message: 'Could not sign in to ClassLink with your saved credentials. Your password may have changed — go to Settings to reconnect.' } })
      return
    }
    try {
      const cw = await icCall(userId, relogin.token, t => getIcClasswork(t))
      await writeHacCache(userId, 'classwork:__default__', cw)
      await prisma.schoolConnection.update({
        where: { userId },
        data: { lastSynced: new Date(), syncStatus: 'complete', syncError: null, consecutiveSyncFailures: 0 },
      }).catch(() => {})
      res.json({ data: { synced: true, name: null, profile: null } })
    } catch (err: unknown) {
      sendError(res, 'IC_SYNC', err, 'FETCH_ERROR')
    }
    return
  }
  if (connection.systemType !== 'HAC') {
    res.status(400).json({ data: null, error: { code: 'UNSUPPORTED', message: 'Profile sync is only available for HAC districts' } })
    return
  }
  if (!connection.encryptedPassword) {
    res.status(401).json({ data: null, error: { code: 'NO_CREDENTIALS', message: 'No saved credentials. Go to Settings and sign in to your HAC account again to enable automatic re-sync.' } })
    return
  }

  const reloginResult = await autoRelogin(userId)
  if (!reloginResult?.session) {
    res.status(401).json({ data: null, error: { code: 'RELOGIN_FAILED', message: 'Could not sign in to HAC with your saved credentials. Your password may have changed — go to Settings to reconnect.' } })
    return
  }
  const entry = reloginResult.session

  try {
    touchSession(userId)
    console.log('[GRADES ROUTER] Re-syncing profile from HAC for userId:', userId)

    const studentInfo = await getStudentInfo(entry.token)
    const profileUpdate: Record<string, unknown> = {}
    const userUpdate: Record<string, unknown> = {}

    // Write to hacName — never overwrite the user's chosen display name
    if (studentInfo.name?.trim()) {
      userUpdate.hacName = studentInfo.name.trim()
    }

    // Update counselor from HAC
    if (studentInfo.counselor?.trim()) {
      profileUpdate.counselorName = studentInfo.counselor.trim()
    }

    // Parse and update graduation year from HAC cohort year
    const cohortNum = studentInfo.cohortYear ? parseInt(studentInfo.cohortYear.replace(/\D/g, ''), 10) : NaN
    if (!isNaN(cohortNum) && cohortNum > 2000 && cohortNum < 2060) {
      profileUpdate.graduationYear = cohortNum
    }

    // Update grade level from HAC if available
    const gradeNum = studentInfo.grade ? parseInt(studentInfo.grade.replace(/\D/g, ''), 10) : NaN
    if (!isNaN(gradeNum) && gradeNum >= 1 && gradeNum <= 12) {
      profileUpdate.gradeLevel = gradeNum
    }

    // Apply user updates (name)
    if (Object.keys(userUpdate).length > 0) {
      await prisma.user.update({ where: { id: userId }, data: userUpdate })
      console.log('[GRADES ROUTER] Synced user from HAC for userId:', userId, 'fields:', Object.keys(userUpdate))
    }

    // DOB verification — compare HAC-reported DOB against self-reported DOB.
    // Non-fatal: a failure here must never prevent the profile sync response.
    if (studentInfo.dateOfBirth) {
      const parsedDob = parseHacDate(studentInfo.dateOfBirth)
      if (parsedDob) {
        try {
          const hacDobEncrypted = encryptDob(parsedDob)
          const userForDob = await prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true } })
          if (userForDob) {
            const evaluation = userForDob.dateOfBirth
              ? evaluateDobVerification({ selfReportedDobEncrypted: userForDob.dateOfBirth, hacDobEncrypted })
              : { status: AccountStatus.DOB_MISMATCH_LOCKED, ageYears: null, bannedUntilDate: null }
            const auditAction = evaluation.status === AccountStatus.ACTIVE
              ? 'DOB_MATCH_VERIFIED'
              : evaluation.status === AccountStatus.UNDER_13_BANNED
                ? 'UNDER_13_BANNED'
                : 'DOB_MISMATCH_LOCKED'
            const ipAddress = req.ip ?? 'unknown'
            await prisma.$transaction([
              prisma.user.update({
                where: { id: userId },
                data: {
                  hacDateOfBirth: hacDobEncrypted,
                  accountStatus: evaluation.status,
                  bannedUntilDate: evaluation.bannedUntilDate,
                },
              }),
              prisma.complianceAuditLog.create({
                data: { userId, resourceType: 'user_identity', resourceId: String(userId), action: 'HAC_DOB_SYNCED', ipAddress },
              }),
              prisma.complianceAuditLog.create({
                data: { userId, resourceType: 'user_identity', resourceId: String(userId), action: auditAction, ipAddress },
              }),
            ])
          }
        } catch (dobErr) {
          logger.error('grades.dobVerification.failed', { userId, error: dobErr instanceof Error ? dobErr.message : String(dobErr) })
          // Non-fatal — DOB comparison failure must not abort the profile sync.
        }
      }
    }

    // Fetch and persist GPA from transcript
    try {
      const cachedTranscript = await readHacCache(userId, 'transcript', HAC_CACHE_TTL_MS.transcript)
      const rawTranscript = cachedTranscript ?? await (async () => {
        const t = await hacTranscript(entry.token)
        void writeHacCache(userId, 'transcript', t)
        return t
      })()
      const tr = rawTranscript as { weightedGPA?: string | null; unweightedGPA?: string | null }
      const w = parseFloat(tr.weightedGPA ?? '')
      const u = parseFloat(tr.unweightedGPA ?? '')
      if (!isNaN(w)) profileUpdate.weightedGpa   = Math.round(w * 1000) / 1000
      if (!isNaN(u)) profileUpdate.unweightedGpa = Math.round(u * 1000) / 1000
    } catch { /* GPA fetch is non-fatal */ }

    // Apply profile updates (counselor, graduation year, grade level, GPA)
    // Note: satScore, actScore, futureDecision are NOT overwritten — those are user-set
    let syncedProfile: Record<string, unknown> | null = null
    if (Object.keys(profileUpdate).length > 0) {
      syncedProfile = await prisma.profile.upsert({
        where: { userId },
        create: { userId, ...profileUpdate },
        update: profileUpdate,
      }) as Record<string, unknown>
      console.log('[GRADES ROUTER] Synced profile from HAC:', profileUpdate)
    }

    // Get the updated user name
    const updatedUser = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } })

    res.json({
      data: {
        synced: true,
        name: updatedUser?.name ?? null,
        profile: syncedProfile,
        studentInfo: {
          name: studentInfo.name,
          grade: studentInfo.grade,
          school: studentInfo.school,
          district: studentInfo.district,
          counselor: studentInfo.counselor,
          cohortYear: studentInfo.cohortYear,
        },
      },
    })
  } catch (err: unknown) {
    sendError(res, 'SYNC_PROFILE', err, 'SYNC_ERROR')
  }
}))

export default router
