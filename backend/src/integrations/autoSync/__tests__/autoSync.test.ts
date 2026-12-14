// Rules for background auto-sync: what it starts, what it skips, and that it never retries a
// rejected password. Prisma and the sync workers are mocked.

const user = { findUnique: jest.fn() }
const schoolConnection = { findUnique: jest.fn(), update: jest.fn() }
const canvasConnection = { findMany: jest.fn(), updateMany: jest.fn() }
const googleCalendarConnection = { findUnique: jest.fn() }

jest.mock('../../../lib/prisma', () => ({ prisma: { user, schoolConnection, canvasConnection, googleCalendarConnection } }))
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
jest.mock('../../../common/logger', () => ({ logger }))
// A short time budget so the deadline can be tested without waiting 50 seconds.
jest.mock('../../grades/syncFailure', () => ({ ...jest.requireActual('../../grades/syncFailure'), SYNC_BUDGET_MS: 40 }))

const autoReloginDetailed = jest.fn()
jest.mock('../../../lib/sessionResolver', () => ({ autoReloginDetailed: (...a: unknown[]) => autoReloginDetailed(...a) }))
const getSessionByUserId = jest.fn()
jest.mock('../../grades/sessionStore', () => ({ getSessionByUserId: (...a: unknown[]) => getSessionByUserId(...a) }))
const runBackgroundSync = jest.fn()
jest.mock('../../grades/gradesRouter', () => ({ runBackgroundSync: (...a: unknown[]) => runBackgroundSync(...a) }))
const syncCanvasConnections = jest.fn()
jest.mock('../../canvas/canvasRouter', () => ({ syncCanvasConnections: (...a: unknown[]) => syncCanvasConnections(...a) }))
const syncGoogleCalendarConnection = jest.fn()
const isGoogleCalendarSyncRunning = jest.fn().mockReturnValue(false)
jest.mock('../../google-calendar/googleCalendarSync', () => ({
  syncGoogleCalendarConnection: (...a: unknown[]) => syncGoogleCalendarConnection(...a),
  isGoogleCalendarSyncRunning: (...a: unknown[]) => isGoogleCalendarSyncRunning(...a),
}))

import { autoSync, resetAutoSyncState, CREDENTIALS_REJECTED, AUTO_SYNC_STALE_MS } from '../autoSync'

const ago = (ms: number) => new Date(Date.now() - ms)
const flush = () => new Promise(r => setImmediate(r))

const portalRow = (over: Record<string, unknown> = {}) => ({
  hacUsername: 'student', encryptedPassword: 'enc', lastSynced: ago(AUTO_SYNC_STALE_MS + 1000),
  syncError: null, consecutiveSyncFailures: 0, ...over,
})
const canvasRow = (over: Record<string, unknown> = {}) => ({
  canvasInstanceUrl: 'https://canvas.example.edu', lastSynced: ago(AUTO_SYNC_STALE_MS + 1000),
  syncError: null, consecutiveSyncFailures: 0, ...over,
})

beforeEach(() => {
  jest.clearAllMocks()
  resetAutoSyncState()
  user.findUnique.mockResolvedValue({ isDemoAccount: false })
  schoolConnection.findUnique.mockResolvedValue(null)
  schoolConnection.update.mockResolvedValue({})
  canvasConnection.findMany.mockResolvedValue([])
  canvasConnection.updateMany.mockResolvedValue({})
  googleCalendarConnection.findUnique.mockResolvedValue(null)
  runBackgroundSync.mockResolvedValue(undefined)
  syncCanvasConnections.mockResolvedValue({ totalSynced: 3, lastError: null })
  syncGoogleCalendarConnection.mockResolvedValue({ eventsUpserted: 0, eventsDeleted: 0, tasksUpserted: 0, tasksDeleted: 0 })
  isGoogleCalendarSyncRunning.mockReturnValue(false)
})

describe('autoSync', () => {
  it('does nothing for the demo account', async () => {
    user.findUnique.mockResolvedValue({ isDemoAccount: true })
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    expect(await autoSync(1, 'ip')).toEqual({ portal: 'not_connected', canvas: 'not_connected', googleCalendar: 'not_connected' })
    expect(schoolConnection.findUnique).not.toHaveBeenCalled()
  })

  it('reports not_connected without saved credentials or Canvas connections', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow({ encryptedPassword: null }))
    expect(await autoSync(1, 'ip')).toMatchObject({ portal: 'not_connected', canvas: 'not_connected' })
  })

  it('skips data synced in the last 15 minutes', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow({ lastSynced: ago(60_000) }))
    canvasConnection.findMany.mockResolvedValue([canvasRow({ lastSynced: ago(60_000) })])
    expect(await autoSync(1, 'ip')).toMatchObject({ portal: 'fresh', canvas: 'fresh' })
    expect(runBackgroundSync).not.toHaveBeenCalled()
    expect(syncCanvasConnections).not.toHaveBeenCalled()
  })

  it('syncs stale data, reusing a live portal session', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    canvasConnection.findMany.mockResolvedValue([canvasRow()])
    getSessionByUserId.mockReturnValue({ token: 'tok' })
    expect(await autoSync(1, 'ip')).toMatchObject({ portal: 'started', canvas: 'started' })
    await flush()
    expect(autoReloginDetailed).not.toHaveBeenCalled()
    expect(runBackgroundSync).toHaveBeenCalledWith(1, 'tok', expect.objectContaining({ force: true, trigger: 'unknown' }))
    expect(syncCanvasConnections).toHaveBeenCalledWith(1, [expect.objectContaining({ canvasInstanceUrl: 'https://canvas.example.edu' })], 'ip', expect.any(Number))
  })

  it('signs in with saved credentials when there is no live session', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue(null)
    autoReloginDetailed.mockResolvedValue({ entry: { token: 'new' }, reason: 'ok' })
    await autoSync(1, 'ip')
    await flush()
    expect(runBackgroundSync).toHaveBeenCalledWith(1, 'new', expect.objectContaining({ force: true }))
  })

  it('records a rejected password and never retries it in the background', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue(null)
    autoReloginDetailed.mockResolvedValue({ entry: null, reason: 'auth_failed' })
    await autoSync(1, 'ip')
    await flush()
    expect(schoolConnection.update).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ syncStatus: 'error', syncError: CREDENTIALS_REJECTED }),
    }))
    expect(runBackgroundSync).not.toHaveBeenCalled()

    // Next time the app opens (even much later): paused, no login attempt.
    resetAutoSyncState()
    autoReloginDetailed.mockClear()
    schoolConnection.findUnique.mockResolvedValue(portalRow({ syncError: CREDENTIALS_REJECTED, consecutiveSyncFailures: 1 }))
    expect((await autoSync(1, 'ip')).portal).toBe('paused')
    await flush()
    expect(autoReloginDetailed).not.toHaveBeenCalled()
  })

  it('records an unreachable portal as UNREACHABLE and counts it', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue(null)
    const refused = Object.assign(new Error('connect ECONNREFUSED'), { isAxiosError: true, code: 'ECONNREFUSED' })
    autoReloginDetailed.mockResolvedValue({ entry: null, reason: 'unreachable', error: refused })
    await autoSync(1, 'ip', 'app_open')
    await flush()
    expect(schoolConnection.update).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ syncError: 'UNREACHABLE', consecutiveSyncFailures: { increment: 1 } }),
    }))
  })

  it('does not count our own failures toward the portal-down notice', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue(null)
    // e.g. the database timing out while signing in: not the portal's fault
    autoReloginDetailed.mockResolvedValue({ entry: null, reason: 'unreachable', error: new Error('Timed out fetching a new connection') })
    await autoSync(1, 'ip', 'app_open')
    await flush()
    const data = schoolConnection.update.mock.calls.at(-1)[0].data
    expect(data.syncError).toBe('SYNC_FAILED')
    expect(data).not.toHaveProperty('consecutiveSyncFailures')
  })

  it('stops a sign-in that outlasts the time budget without counting it as a portal failure', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue(null)
    autoReloginDetailed.mockReturnValue(new Promise(() => {})) // never answers
    await autoSync(1, 'ip', 'tab_return')
    await new Promise(r => setTimeout(r, 80))
    const data = schoolConnection.update.mock.calls.at(-1)[0].data
    expect(data).toEqual({ syncStatus: 'error', syncError: 'INTERRUPTED' })
    expect(runBackgroundSync).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith('background_sync', expect.objectContaining({
      source: 'portal', userId: 1, trigger: 'tab_return', outcome: 'interrupted', failureType: 'deadline',
    }))
  })

  it('logs one line per sync with only ids, codes and timings', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue(null)
    autoReloginDetailed.mockResolvedValue({ entry: null, reason: 'auth_failed', error: new Error('Invalid credentials') })
    await autoSync(1, 'ip', 'app_open')
    await flush()
    const lines = logger.info.mock.calls.filter(c => c[0] === 'background_sync')
    expect(lines).toHaveLength(1)
    expect(Object.keys(lines[0][1]).sort()).toEqual(['durationMs', 'failureType', 'outcome', 'source', 'trigger', 'userId'])
    expect(lines[0][1]).toMatchObject({ outcome: 'failed', failureType: 'portal_auth' })
  })

  it('does not retry a failed sync on every app load', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow({ syncError: 'UNREACHABLE', consecutiveSyncFailures: 2 }))
    getSessionByUserId.mockReturnValue({ token: 'tok' })
    expect((await autoSync(1, 'ip')).portal).toBe('started')
    await flush()
    expect((await autoSync(1, 'ip')).portal).toBe('backoff')
  })

  it('runs one background sync per user at a time', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue({ token: 'tok' })
    let finish: () => void = () => {}
    runBackgroundSync.mockReturnValue(new Promise<void>(r => { finish = r }))
    expect((await autoSync(1, 'ip')).portal).toBe('started')
    expect((await autoSync(1, 'ip')).portal).toBe('running')
    finish()
  })

  it('leaves a revoked Canvas token alone until it is reconnected', async () => {
    canvasConnection.findMany.mockResolvedValue([canvasRow({ syncError: 'TOKEN_REVOKED' })])
    expect((await autoSync(1, 'ip')).canvas).toBe('paused')
    expect(syncCanvasConnections).not.toHaveBeenCalled()
  })

  it('syncs only the stale Canvas connections', async () => {
    canvasConnection.findMany.mockResolvedValue([
      canvasRow({ canvasInstanceUrl: 'https://a.example.edu' }),
      canvasRow({ canvasInstanceUrl: 'https://b.example.edu', lastSynced: ago(60_000) }),
    ])
    await autoSync(1, 'ip')
    await flush()
    const [, synced] = syncCanvasConnections.mock.calls[0]
    expect(synced.map((c: { canvasInstanceUrl: string }) => c.canvasInstanceUrl)).toEqual(['https://a.example.edu'])
  })

  // ── Google Calendar outcome ───────────────────────────────────────────────

  const gcalRow = (over: Record<string, unknown> = {}) => ({
    lastSynced: ago(AUTO_SYNC_STALE_MS + 1000),
    syncError: null,
    consecutiveSyncFailures: 0,
    tokenInvalid: false,
    ...over,
  })

  it('reports not_connected when there is no Google Calendar connection', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(null)
    expect((await autoSync(1, 'ip')).googleCalendar).toBe('not_connected')
    expect(syncGoogleCalendarConnection).not.toHaveBeenCalled()
  })

  it('starts a Google Calendar sync when data is stale', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(gcalRow())
    expect((await autoSync(1, 'ip')).googleCalendar).toBe('started')
    await flush()
    expect(syncGoogleCalendarConnection).toHaveBeenCalledWith(1, expect.objectContaining({ deadline: expect.any(Number) }))
  })

  it('reports fresh when Google Calendar synced recently', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(gcalRow({ lastSynced: ago(60_000) }))
    expect((await autoSync(1, 'ip')).googleCalendar).toBe('fresh')
    expect(syncGoogleCalendarConnection).not.toHaveBeenCalled()
  })

  it('reports paused when tokenInvalid is true', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(gcalRow({ tokenInvalid: true }))
    expect((await autoSync(1, 'ip')).googleCalendar).toBe('paused')
    expect(syncGoogleCalendarConnection).not.toHaveBeenCalled()
  })

  it('reports running when isGoogleCalendarSyncRunning returns true', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(gcalRow())
    isGoogleCalendarSyncRunning.mockReturnValue(true)
    expect((await autoSync(1, 'ip')).googleCalendar).toBe('running')
    expect(syncGoogleCalendarConnection).not.toHaveBeenCalled()
  })

  it('backs off after two consecutive Google Calendar failures', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(
      gcalRow({ syncError: 'NETWORK_ERROR', consecutiveSyncFailures: 2 }),
    )
    // First call: marks an attempt in lastAttempt and starts the sync.
    expect((await autoSync(1, 'ip')).googleCalendar).toBe('started')
    await flush()
    // Second call without resetting state: should back off (attempt was just now).
    expect((await autoSync(1, 'ip')).googleCalendar).toBe('backoff')
  })
})
