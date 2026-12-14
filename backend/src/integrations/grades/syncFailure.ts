// Why a background portal sync failed, and whether that failure counts toward the
// "your school portal is down" notice (GET /sync-status → portalDown).
//
// Only real portal errors count: the portal rejecting the login, or the portal being down or
// unreachable over the network. Our own deadline, the server being frozen or cut off mid-sync,
// a database error and bugs of ours never do: they used to be reported to students as a portal
// outage while their portal worked fine.

import { Prisma } from '@prisma/client'
import { AuthenticationError, isPortalNetworkError } from './errors'
import { logger } from '../../common/logger'

export type SyncFailureType =
  | 'portal_auth' // the portal rejected the login or the session
  | 'portal_unreachable' // network error from the portal, or the portal answered 5xx
  | 'deadline' // our own time budget ran out (SYNC_BUDGET_MS)
  | 'server_suspended' // this server was frozen or cut off while the sync ran
  | 'database'
  | 'internal'

/**
 * Total time a background sync may use. Vercel kills the function at 60s (backend/api/index.ts
 * maxDuration); stopping at 50s leaves time to save what was fetched and record the outcome.
 */
export const SYNC_BUDGET_MS = 50_000

/** syncError recorded when the saved portal password is rejected. Pauses background sync. */
export const CREDENTIALS_REJECTED = 'CREDENTIALS_REJECTED'

/** Thrown when a sync step is still running when its deadline passes. */
export class SyncDeadlineError extends Error {
  constructor() {
    super('Background sync time budget reached')
    this.name = 'SyncDeadlineError'
  }
}

/** Rejects with SyncDeadlineError if `work` hasn't settled by `deadline` (epoch ms). */
export function beforeDeadline<T>(work: PromiseLike<T>, deadline: number): Promise<T> {
  // Promise.resolve starts a lazy PrismaPromise exactly once.
  const running = Promise.resolve(work)
  const left = deadline - Date.now()
  if (left <= 0) {
    running.catch(() => {}) // it may still reject later; don't let that go unhandled
    return Promise.reject(new SyncDeadlineError())
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SyncDeadlineError()), left)
  })
  running.catch(() => {})
  return Promise.race([running, expired]).finally(() => clearTimeout(timer))
}

function isDatabaseError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError ||
    err instanceof Prisma.PrismaClientUnknownRequestError ||
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientRustPanicError ||
    err instanceof Prisma.PrismaClientValidationError
  )
}

export function classifySyncFailure(err: unknown, ctx: { suspended?: boolean } = {}): SyncFailureType {
  if (err instanceof SyncDeadlineError) return 'deadline'
  // A rejected login is a real answer from the portal, even if the server was frozen meanwhile.
  if (err instanceof AuthenticationError) return 'portal_auth'
  if (err instanceof Error && /invalid credentials/i.test(err.message)) return 'portal_auth'
  // A request that was in flight while the server was frozen times out when it thaws: that is
  // not the portal's fault, whatever the error says.
  if (ctx.suspended) return 'server_suspended'
  if (isDatabaseError(err)) return 'database'
  if (isPortalNetworkError(err)) return 'portal_unreachable'
  return 'internal'
}

/** Whether a failure of this type counts toward consecutiveSyncFailures (and so portalDown). */
export function countsAsPortalFailure(type: SyncFailureType): boolean {
  return type === 'portal_auth' || type === 'portal_unreachable'
}

/** The safe code stored in SchoolConnection.syncError (returned to the client). */
export function syncErrorCode(type: SyncFailureType): string {
  switch (type) {
    case 'portal_auth': return 'AUTH_FAILED'
    case 'portal_unreachable': return 'UNREACHABLE'
    case 'deadline':
    case 'server_suspended': return 'INTERRUPTED'
    default: return 'SYNC_FAILED'
  }
}

/**
 * Notices when this process stops running for a while: on Vercel a function can be frozen and
 * resumed later, and the requests it had in flight then fail with timeouts. A timer that should
 * tick every second and finds a gap of several seconds means the server was suspended.
 */
export function watchForSuspension(gapMs = 5_000): { suspended: () => boolean; stop: () => void } {
  let last = Date.now()
  let seen = false
  const timer = setInterval(() => {
    const now = Date.now()
    if (now - last > gapMs) seen = true
    last = now
  }, 1_000)
  timer.unref?.()
  return {
    // Also catches a freeze that ended just now, before the timer has had a chance to fire.
    suspended: () => seen || Date.now() - last > gapMs + 1_000,
    stop: () => clearInterval(timer),
  }
}

export type SyncTrigger = 'app_open' | 'tab_return' | 'portal_connect' | 'unknown'
export const SYNC_TRIGGERS: readonly SyncTrigger[] = ['app_open', 'tab_return', 'portal_connect', 'unknown']

export type SyncOutcome = 'success' | 'partial' | 'skipped_fresh' | 'no_credentials' | 'interrupted' | 'failed'

/**
 * The one log line written per background sync. IDs, codes and timings only: never grades,
 * names, credentials, URLs or raw error text.
 */
export function logSyncOutcome(fields: {
  source: 'portal' | 'canvas' | 'googleCalendar'
  userId: number
  trigger: SyncTrigger
  startedAt: number
  outcome: SyncOutcome
  failureType: SyncFailureType | null
}): void {
  const { startedAt, ...rest } = fields
  logger.info('background_sync', { ...rest, durationMs: Date.now() - startedAt })
}
