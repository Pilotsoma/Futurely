// Rules for background auto-sync: what it starts, what it skips, and that it never retries a
// rejected password. Prisma and the sync workers are mocked.

const user = { findUnique: jest.fn() }
const schoolConnection = { findUnique: jest.fn(), update: jest.fn() }
const canvasConnection = { findMany: jest.fn(), updateMany: jest.fn() }

jest.mock('../../../lib/prisma', () => ({ prisma: { user, schoolConnection, canvasConnection } }))
jest.mock('../../../common/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const autoReloginDetailed = jest.fn()
jest.mock('../../../lib/sessionResolver', () => ({ autoReloginDetailed: (...a: unknown[]) => autoReloginDetailed(...a) }))
const getSessionByUserId = jest.fn()
jest.mock('../../grades/sessionStore', () => ({ getSessionByUserId: (...a: unknown[]) => getSessionByUserId(...a) }))
const runBackgroundSync = jest.fn()
jest.mock('../../grades/gradesRouter', () => ({ runBackgroundSync: (...a: unknown[]) => runBackgroundSync(...a) }))
const syncCanvasConnections = jest.fn()
jest.mock('../../canvas/canvasRouter', () => ({ syncCanvasConnections: (...a: unknown[]) => syncCanvasConnections(...a) }))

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
  runBackgroundSync.mockResolvedValue(undefined)
  syncCanvasConnections.mockResolvedValue({ totalSynced: 3, lastError: null })
})

describe('autoSync', () => {
  it('does nothing for the demo account', async () => {
    user.findUnique.mockResolvedValue({ isDemoAccount: true })
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    expect(await autoSync(1, 'ip')).toEqual({ portal: 'not_connected', canvas: 'not_connected' })
    expect(schoolConnection.findUnique).not.toHaveBeenCalled()
  })

  it('reports not_connected without saved credentials or Canvas connections', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow({ encryptedPassword: null }))
    expect(await autoSync(1, 'ip')).toEqual({ portal: 'not_connected', canvas: 'not_connected' })
  })

  it('skips data synced in the last 15 minutes', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow({ lastSynced: ago(60_000) }))
    canvasConnection.findMany.mockResolvedValue([canvasRow({ lastSynced: ago(60_000) })])
    expect(await autoSync(1, 'ip')).toEqual({ portal: 'fresh', canvas: 'fresh' })
    expect(runBackgroundSync).not.toHaveBeenCalled()
    expect(syncCanvasConnections).not.toHaveBeenCalled()
  })

  it('syncs stale data, reusing a live portal session', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    canvasConnection.findMany.mockResolvedValue([canvasRow()])
    getSessionByUserId.mockReturnValue({ token: 'tok' })
    expect(await autoSync(1, 'ip')).toEqual({ portal: 'started', canvas: 'started' })
    await flush()
    expect(autoReloginDetailed).not.toHaveBeenCalled()
    expect(runBackgroundSync).toHaveBeenCalledWith(1, 'tok', { force: true })
    expect(syncCanvasConnections).toHaveBeenCalledWith(1, [expect.objectContaining({ canvasInstanceUrl: 'https://canvas.example.edu' })], 'ip')
  })

  it('signs in with saved credentials when there is no live session', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue(null)
    autoReloginDetailed.mockResolvedValue({ entry: { token: 'new' }, reason: 'ok' })
    await autoSync(1, 'ip')
    await flush()
    expect(runBackgroundSync).toHaveBeenCalledWith(1, 'new', { force: true })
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

  it('records an unreachable portal as UNREACHABLE', async () => {
    schoolConnection.findUnique.mockResolvedValue(portalRow())
    getSessionByUserId.mockReturnValue(null)
    autoReloginDetailed.mockResolvedValue({ entry: null, reason: 'unreachable' })
    await autoSync(1, 'ip')
    await flush()
    expect(schoolConnection.update).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ syncError: 'UNREACHABLE' }),
    }))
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
})
