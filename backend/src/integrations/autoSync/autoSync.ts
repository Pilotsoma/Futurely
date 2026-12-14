// Background auto-sync: when a student opens the app, refresh whatever is stale (school portal
// and Canvas) with the credentials they already saved, without making them press "Sync".
//
// Called from POST /integrations/auto-sync. It decides what to sync, starts it without awaiting,
// and answers at once; the client follows progress through the existing status endpoints. The
// syncs run inside waitUntil() so Vercel keeps the function alive until they finish, and each
// stops by SYNC_BUDGET_MS, before the function's 60s limit.
//
// Safety rules:
// - Only connections the student set up themselves (consent was recorded then; the route also
//   sits behind requireConsent). Never the demo account.
// - A rejected portal password is never retried in the background: repeated failed logins can
//   lock the student's district account. It waits until they reconnect (a successful login
//   clears syncError). Same for a revoked Canvas token.
// - An unreachable portal or Canvas backs off to once an hour after two failures in a row. Only
//   real portal errors count as failures (grades/syncFailure.ts), not our own timeouts.
// - One background sync per user at a time (several tabs, quick reloads).

import { waitUntil } from '@vercel/functions'
import { prisma } from '../../lib/prisma'
import { logger } from '../../common/logger'
import { autoReloginDetailed } from '../../lib/sessionResolver'
import { getSessionByUserId } from '../grades/sessionStore'
import { runBackgroundSync } from '../grades/gradesRouter'
import { syncCanvasConnections } from '../canvas/canvasRouter'
import {
  syncGoogleCalendarConnection,
  isGoogleCalendarSyncRunning,
} from '../google-calendar/googleCalendarSync'
import {
  SYNC_BUDGET_MS,
  beforeDeadline,
  classifySyncFailure,
  countsAsPortalFailure,
  logSyncOutcome,
  syncErrorCode,
  watchForSuspension,
  type SyncFailureType,
  type SyncTrigger,
} from '../grades/syncFailure'

/** Data older than this is refreshed. Matches the grades router's SYNC_STALE_MS. */
export const AUTO_SYNC_STALE_MS = 15 * 60 * 1000
/** After this many failures in a row (unreachable), wait BACKOFF_MS between attempts. */
const BACKOFF_AFTER_FAILURES = 2
const BACKOFF_MS = 60 * 60 * 1000
// syncError recorded when the saved portal password is rejected (pauses background sync).
// Defined in syncFailure so the relogin paths can read it without importing this module.
import { CREDENTIALS_REJECTED } from '../grades/syncFailure'
export { CREDENTIALS_REJECTED }

export type SourceOutcome =
  | 'started' // a background sync is now running
  | 'fresh' // synced recently, nothing to do
  | 'running' // a background sync for this user is already running
  | 'backoff' // failed recently; waiting before the next attempt
  | 'paused' // credentials rejected / token revoked: waits for the student to reconnect
  | 'not_connected'

export interface AutoSyncResult {
  portal: SourceOutcome
  canvas: SourceOutcome
  googleCalendar: SourceOutcome
}

const running = { portal: new Set<number>(), canvas: new Set<number>() }
/** Last background attempt per user, so failures (which don't move lastSynced) aren't retried on every load. */
const lastAttempt = {
  portal: new Map<number, number>(),
  canvas: new Map<number, number>(),
  googleCalendar: new Map<number, number>(),
}

function due(lastSynced: Date | null, attemptedAt: number | undefined, failures: number, now: number): boolean {
  if (lastSynced && now - lastSynced.getTime() < AUTO_SYNC_STALE_MS) return false
  const wait = failures >= BACKOFF_AFTER_FAILURES ? BACKOFF_MS : AUTO_SYNC_STALE_MS
  return attemptedAt === undefined || now - attemptedAt >= wait
}

export async function autoSync(userId: number, ipAddress: string, trigger: SyncTrigger = 'unknown'): Promise<AutoSyncResult> {
  // The function's 60s limit runs from the request, so the syncs' budget does too.
  const deadline = Date.now() + SYNC_BUDGET_MS
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isDemoAccount: true } })
  if (!user || user.isDemoAccount) return { portal: 'not_connected', canvas: 'not_connected', googleCalendar: 'not_connected' }

  const [portal, canvas, googleCalendar] = await Promise.all([
    startPortal(userId, trigger, deadline).catch(e => {
      logger.error('auto_sync_portal_error', { userId, error: e instanceof Error ? e.message : String(e) })
      return 'not_connected' as const
    }),
    startCanvas(userId, ipAddress, trigger, deadline).catch(e => {
      logger.error('auto_sync_canvas_error', { userId, error: e instanceof Error ? e.message : String(e) })
      return 'not_connected' as const
    }),
    startGoogleCalendar(userId, trigger, deadline).catch(e => {
      logger.error('auto_sync_google_calendar_error', { userId, error: e instanceof Error ? e.message : String(e) })
      return 'not_connected' as const
    }),
  ])
  return { portal, canvas, googleCalendar }
}

async function startPortal(userId: number, trigger: SyncTrigger, deadline: number): Promise<SourceOutcome> {
  const connection = await prisma.schoolConnection.findUnique({
    where: { userId },
    select: { hacUsername: true, encryptedPassword: true, lastSynced: true, syncError: true, consecutiveSyncFailures: true },
  })
  if (!connection?.hacUsername || !connection.encryptedPassword) return 'not_connected'
  if (connection.syncError === CREDENTIALS_REJECTED) return 'paused'
  if (running.portal.has(userId)) return 'running'
  const now = Date.now()
  const failures = connection.syncError ? connection.consecutiveSyncFailures : 0
  if (!due(connection.lastSynced, lastAttempt.portal.get(userId), failures, now)) {
    return connection.lastSynced && now - connection.lastSynced.getTime() < AUTO_SYNC_STALE_MS ? 'fresh' : 'backoff'
  }

  running.portal.add(userId)
  lastAttempt.portal.set(userId, now)
  waitUntil(syncPortal(userId, trigger, deadline)
    .catch(e => logger.error('auto_sync_portal_failed', { userId, error: e instanceof Error ? e.message : String(e) }))
    .finally(() => running.portal.delete(userId)))
  return 'started'
}

async function syncPortal(userId: number, trigger: SyncTrigger, deadline: number): Promise<void> {
  const startedAt = Date.now()
  // Reuse a live session when there is one; otherwise sign in with the saved credentials.
  let entry = getSessionByUserId(userId)
  if (!entry) {
    const watch = watchForSuspension()
    let failureType: SyncFailureType | null = null
    try {
      await beforeDeadline(prisma.schoolConnection.update({ where: { userId }, data: { syncStatus: 'syncing' } }), deadline)
        .catch(e => { if (classifySyncFailure(e) === 'deadline') throw e })
      const outcome = await beforeDeadline(autoReloginDetailed(userId), deadline)
      if (outcome.entry) {
        entry = outcome.entry
      } else if (outcome.reason === 'no_credentials') {
        await prisma.schoolConnection.update({ where: { userId }, data: { syncStatus: 'idle' } }).catch(() => {})
        logSyncOutcome({ source: 'portal', userId, trigger, startedAt, outcome: 'no_credentials', failureType: null })
        return
      } else {
        failureType = outcome.reason === 'auth_failed'
          ? 'portal_auth'
          : outcome.error === undefined ? 'internal' : classifySyncFailure(outcome.error, { suspended: watch.suspended() })
      }
    } catch (e) {
      failureType = classifySyncFailure(e, { suspended: watch.suspended() })
    } finally {
      watch.stop()
    }

    if (!entry) {
      const type = failureType ?? 'internal'
      // A rejected password pauses background sync until the student reconnects (see top).
      // Only real portal errors count toward the "portal is down" notice.
      await beforeDeadline(prisma.schoolConnection.update({
        where: { userId },
        data: {
          syncStatus: 'error',
          syncError: type === 'portal_auth' ? CREDENTIALS_REJECTED : syncErrorCode(type),
          ...(countsAsPortalFailure(type) ? { consecutiveSyncFailures: { increment: 1 } } : {}),
        },
      }), Math.max(deadline, Date.now()) + 5_000).catch(() => {})
      const outcome = type === 'deadline' || type === 'server_suspended' ? 'interrupted' : 'failed'
      logSyncOutcome({ source: 'portal', userId, trigger, startedAt, outcome, failureType: type })
      return
    }
  }
  await runBackgroundSync(userId, entry.token, { force: true, trigger, startedAt, deadline })
}

async function startCanvas(userId: number, ipAddress: string, trigger: SyncTrigger, deadline: number): Promise<SourceOutcome> {
  const connections = await prisma.canvasConnection.findMany({ where: { userId } })
  if (connections.length === 0) return 'not_connected'
  if (running.canvas.has(userId)) return 'running'

  const usable = connections.filter(c => c.syncError !== 'TOKEN_REVOKED')
  if (usable.length === 0) return 'paused'
  const now = Date.now()
  const attemptedAt = lastAttempt.canvas.get(userId)
  const stale = usable.filter(c => due(c.lastSynced, attemptedAt, c.syncError ? c.consecutiveSyncFailures : 0, now))
  if (stale.length === 0) {
    return usable.every(c => c.lastSynced && now - c.lastSynced.getTime() < AUTO_SYNC_STALE_MS) ? 'fresh' : 'backoff'
  }

  running.canvas.add(userId)
  lastAttempt.canvas.set(userId, now)
  const startedAt = Date.now()
  waitUntil(syncCanvasConnections(userId, stale, ipAddress, deadline)
    .then(({ lastError, interrupted }) => logSyncOutcome({
      source: 'canvas', userId, trigger, startedAt,
      outcome: interrupted ? 'interrupted' : lastError ? 'failed' : 'success',
      failureType: interrupted ? 'deadline' : lastError === 'CANVAS_TOKEN_EXPIRED' ? 'portal_auth' : lastError ? 'portal_unreachable' : null,
    }))
    .catch(async e => {
      logger.error('auto_sync_canvas_failed', { userId, error: e instanceof Error ? e.message : String(e) })
      logSyncOutcome({ source: 'canvas', userId, trigger, startedAt, outcome: 'failed', failureType: classifySyncFailure(e) })
      // Don't leave a connection stuck on "syncing" after an unexpected error.
      await prisma.canvasConnection.updateMany({
        where: { userId, syncStatus: 'syncing' },
        data: { syncStatus: 'error', syncError: 'SYNC_FAILED', consecutiveSyncFailures: { increment: 1 } },
      }).catch(() => {})
    })
    .finally(() => running.canvas.delete(userId)))
  return 'started'
}

async function startGoogleCalendar(userId: number, trigger: SyncTrigger, deadline: number): Promise<SourceOutcome> {
  const connection = await prisma.googleCalendarConnection.findUnique({
    where: { userId },
    select: { lastSynced: true, syncError: true, consecutiveSyncFailures: true, tokenInvalid: true },
  })
  if (!connection) return 'not_connected'
  if (connection.tokenInvalid) return 'paused'
  if (isGoogleCalendarSyncRunning(userId)) return 'running'

  const now = Date.now()
  const failures = connection.syncError ? connection.consecutiveSyncFailures : 0
  if (!due(connection.lastSynced, lastAttempt.googleCalendar.get(userId), failures, now)) {
    return connection.lastSynced && now - connection.lastSynced.getTime() < AUTO_SYNC_STALE_MS
      ? 'fresh'
      : 'backoff'
  }

  lastAttempt.googleCalendar.set(userId, now)
  const startedAt = Date.now()
  waitUntil(
    syncGoogleCalendarConnection(userId, { deadline })
      .then(() =>
        logSyncOutcome({
          source: 'googleCalendar',
          userId,
          trigger,
          startedAt,
          outcome: 'success',
          failureType: null,
        }),
      )
      .catch(e => {
        logger.error('auto_sync_google_calendar_failed', {
          userId,
          error: e instanceof Error ? e.message : String(e),
        })
        logSyncOutcome({
          source: 'googleCalendar',
          userId,
          trigger,
          startedAt,
          outcome: 'failed',
          failureType: classifySyncFailure(e),
        })
      }),
  )
  return 'started'
}

/** Test helper: forget in-memory locks and attempt times. */
export function resetAutoSyncState(): void {
  running.portal.clear(); running.canvas.clear()
  lastAttempt.portal.clear(); lastAttempt.canvas.clear()
  lastAttempt.googleCalendar.clear()
}
