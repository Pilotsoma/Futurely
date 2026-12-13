// Background auto-sync: when a student opens the app, refresh whatever is stale (school portal
// and Canvas) with the credentials they already saved, without making them press "Sync".
//
// Called from POST /integrations/auto-sync. It decides what to sync, starts it without awaiting,
// and answers at once; the client follows progress through the existing status endpoints.
//
// Safety rules:
// - Only connections the student set up themselves (consent was recorded then; the route also
//   sits behind requireConsent). Never the demo account.
// - A rejected portal password is never retried in the background: repeated failed logins can
//   lock the student's district account. It waits until they reconnect (a successful login
//   clears syncError). Same for a revoked Canvas token.
// - An unreachable portal or Canvas backs off to once an hour after two failures in a row.
// - One background sync per user at a time (several tabs, quick reloads).

import { prisma } from '../../lib/prisma'
import { logger } from '../../common/logger'
import { autoReloginDetailed } from '../../lib/sessionResolver'
import { getSessionByUserId } from '../grades/sessionStore'
import { runBackgroundSync } from '../grades/gradesRouter'
import { syncCanvasConnections } from '../canvas/canvasRouter'

/** Data older than this is refreshed. Matches the grades router's SYNC_STALE_MS. */
export const AUTO_SYNC_STALE_MS = 15 * 60 * 1000
/** After this many failures in a row (unreachable), wait BACKOFF_MS between attempts. */
const BACKOFF_AFTER_FAILURES = 2
const BACKOFF_MS = 60 * 60 * 1000
/** syncError recorded when the saved portal password is rejected. Pauses background sync. */
export const CREDENTIALS_REJECTED = 'CREDENTIALS_REJECTED'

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
}

const running = { portal: new Set<number>(), canvas: new Set<number>() }
/** Last background attempt per user, so failures (which don't move lastSynced) aren't retried on every load. */
const lastAttempt = { portal: new Map<number, number>(), canvas: new Map<number, number>() }

function due(lastSynced: Date | null, attemptedAt: number | undefined, failures: number, now: number): boolean {
  if (lastSynced && now - lastSynced.getTime() < AUTO_SYNC_STALE_MS) return false
  const wait = failures >= BACKOFF_AFTER_FAILURES ? BACKOFF_MS : AUTO_SYNC_STALE_MS
  return attemptedAt === undefined || now - attemptedAt >= wait
}

export async function autoSync(userId: number, ipAddress: string): Promise<AutoSyncResult> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isDemoAccount: true } })
  if (!user || user.isDemoAccount) return { portal: 'not_connected', canvas: 'not_connected' }

  const [portal, canvas] = await Promise.all([
    startPortal(userId).catch(e => {
      logger.error('auto_sync_portal_error', { userId, error: e instanceof Error ? e.message : String(e) })
      return 'not_connected' as const
    }),
    startCanvas(userId, ipAddress).catch(e => {
      logger.error('auto_sync_canvas_error', { userId, error: e instanceof Error ? e.message : String(e) })
      return 'not_connected' as const
    }),
  ])
  return { portal, canvas }
}

async function startPortal(userId: number): Promise<SourceOutcome> {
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
  void syncPortal(userId)
    .catch(e => logger.error('auto_sync_portal_failed', { userId, error: e instanceof Error ? e.message : String(e) }))
    .finally(() => running.portal.delete(userId))
  return 'started'
}

async function syncPortal(userId: number): Promise<void> {
  // Reuse a live session when there is one; otherwise sign in with the saved credentials.
  let entry = getSessionByUserId(userId)
  if (!entry) {
    await prisma.schoolConnection.update({ where: { userId }, data: { syncStatus: 'syncing' } }).catch(() => {})
    const outcome = await autoReloginDetailed(userId)
    if (!outcome.entry) {
      if (outcome.reason === 'no_credentials') {
        await prisma.schoolConnection.update({ where: { userId }, data: { syncStatus: 'idle' } }).catch(() => {})
        return
      }
      await prisma.schoolConnection.update({
        where: { userId },
        data: {
          syncStatus: 'error',
          syncError: outcome.reason === 'auth_failed' ? CREDENTIALS_REJECTED : 'UNREACHABLE',
          consecutiveSyncFailures: { increment: 1 },
        },
      }).catch(() => {})
      logger.warn('auto_sync_portal_relogin_failed', { userId, reason: outcome.reason })
      return
    }
    entry = outcome.entry
  }
  logger.info('auto_sync_portal_start', { userId })
  await runBackgroundSync(userId, entry.token, { force: true })
}

async function startCanvas(userId: number, ipAddress: string): Promise<SourceOutcome> {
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
  void syncCanvasConnections(userId, stale, ipAddress)
    .then(({ totalSynced, lastError }) => logger.info('auto_sync_canvas_done', { userId, totalSynced, lastError }))
    .catch(async e => {
      logger.error('auto_sync_canvas_failed', { userId, error: e instanceof Error ? e.message : String(e) })
      // Don't leave a connection stuck on "syncing" after an unexpected error.
      await prisma.canvasConnection.updateMany({
        where: { userId, syncStatus: 'syncing' },
        data: { syncStatus: 'error', syncError: 'SYNC_FAILED', consecutiveSyncFailures: { increment: 1 } },
      }).catch(() => {})
    })
    .finally(() => running.canvas.delete(userId))
  return 'started'
}

/** Test helper: forget in-memory locks and attempt times. */
export function resetAutoSyncState(): void {
  running.portal.clear(); running.canvas.clear()
  lastAttempt.portal.clear(); lastAttempt.canvas.clear()
}
