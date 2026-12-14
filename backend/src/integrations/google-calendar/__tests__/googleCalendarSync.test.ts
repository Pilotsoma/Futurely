// Unit tests for syncGoogleCalendarConnection.
// All Prisma calls, the Google Calendar client, and the Tasks store are mocked.

// ── Prisma mock ──────────────────────────────────────────────────────────────

const googleCalendarConnection = {
  findUnique: jest.fn(),
  update: jest.fn(),
}
const calendarEvent = {
  upsert: jest.fn(),
  deleteMany: jest.fn(),
  findMany: jest.fn(),
}
const assignment = {
  findMany: jest.fn(),
  deleteMany: jest.fn(),
}

jest.mock('../../../lib/prisma', () => ({
  prisma: { googleCalendarConnection, calendarEvent, assignment },
}))

// ── Logger mock ───────────────────────────────────────────────────────────────

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
jest.mock('../../../common/logger', () => ({ logger }))

// ── Credential crypto mock ────────────────────────────────────────────────────

jest.mock('../../grades/credentialCrypto', () => ({
  decryptPassword: (_cipher: string) => 'plaintext-refresh-token',
}))

// ── Audit log mock ────────────────────────────────────────────────────────────

const writeAuditLog = jest.fn()
jest.mock('../../../lib/auditLog', () => ({ writeAuditLog: (...a: unknown[]) => writeAuditLog(...a) }))

// ── Stale assignments mock ────────────────────────────────────────────────────

jest.mock('../../../services/staleAssignments', () => ({
  NO_DUE_DATE: new Date('2099-12-31T12:00:00.000Z'),
}))

// ── Google Calendar client mock ───────────────────────────────────────────────

const refreshAccessToken = jest.fn()
const fetchCalendarEvents = jest.fn()
const fetchTasks = jest.fn()
class GoogleTokenError extends Error {
  constructor(msg: string) { super(msg); this.name = 'GoogleTokenError' }
}
class GoogleNetworkError extends Error {
  constructor(msg: string) { super(msg); this.name = 'GoogleNetworkError' }
}
class SyncTokenExpiredError extends Error {
  constructor() { super('sync token expired'); this.name = 'SyncTokenExpiredError' }
}

jest.mock('../googleCalendarClient', () => ({
  refreshAccessToken: (...a: unknown[]) => refreshAccessToken(...a),
  fetchCalendarEvents: (...a: unknown[]) => fetchCalendarEvents(...a),
  fetchTasks: (...a: unknown[]) => fetchTasks(...a),
  GoogleTokenError,
  GoogleNetworkError,
  SyncTokenExpiredError,
}))

// ── Google Tasks store mock ───────────────────────────────────────────────────

const upsertGoogleTaskAssignment = jest.fn()
const deleteGoogleTaskAssignment = jest.fn()
jest.mock('../googleTasksStore', () => ({
  upsertGoogleTaskAssignment: (...a: unknown[]) => upsertGoogleTaskAssignment(...a),
  deleteGoogleTaskAssignment: (...a: unknown[]) => deleteGoogleTaskAssignment(...a),
}))

// ── Subject under test ────────────────────────────────────────────────────────

import { syncGoogleCalendarConnection, isGoogleCalendarSyncRunning } from '../googleCalendarSync'

// ── Helpers ───────────────────────────────────────────────────────────────────

const connectionRow = (overrides: Record<string, unknown> = {}) => ({
  id: 42,
  userId: 1,
  encryptedRefreshToken: 'enc',
  calendarSyncToken: null,
  lastSynced: null,
  syncStatus: 'pending',
  syncError: null,
  tokenInvalid: false,
  consecutiveSyncFailures: 0,
  ...overrides,
})

const makeEvent = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  status: 'confirmed',
  summary: `Event ${id}`,
  start: { dateTime: '2024-06-01T10:00:00Z' },
  end: { dateTime: '2024-06-01T11:00:00Z' },
  calendarId: 'primary',
  ...overrides,
})

const makeTask = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title: `Task ${id}`,
  status: 'needsAction',
  due: '2024-06-15T00:00:00.000Z',
  ...overrides,
})

beforeEach(() => {
  jest.clearAllMocks()
  googleCalendarConnection.findUnique.mockResolvedValue(connectionRow())
  googleCalendarConnection.update.mockResolvedValue({})
  calendarEvent.upsert.mockResolvedValue({})
  calendarEvent.deleteMany.mockResolvedValue({ count: 0 })
  calendarEvent.findMany.mockResolvedValue([])
  assignment.findMany.mockResolvedValue([])
  assignment.deleteMany.mockResolvedValue({ count: 0 })
  refreshAccessToken.mockResolvedValue('access-token')
  fetchCalendarEvents.mockResolvedValue({ events: [], nextSyncToken: 'sync-token-1' })
  fetchTasks.mockResolvedValue([])
  upsertGoogleTaskAssignment.mockResolvedValue(undefined)
  deleteGoogleTaskAssignment.mockResolvedValue(undefined)
  writeAuditLog.mockResolvedValue(undefined)
})

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('syncGoogleCalendarConnection', () => {
  it('returns empty counts when there is no connection row', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(null)
    const result = await syncGoogleCalendarConnection(1)
    expect(result).toEqual({ eventsUpserted: 0, eventsDeleted: 0, tasksUpserted: 0, tasksDeleted: 0 })
    expect(googleCalendarConnection.update).not.toHaveBeenCalled()
  })

  it('sets tokenInvalid and syncStatus error on GoogleTokenError from refreshAccessToken', async () => {
    refreshAccessToken.mockRejectedValue(new GoogleTokenError('invalid_grant'))
    const result = await syncGoogleCalendarConnection(1)
    expect(result.eventsUpserted).toBe(0)
    expect(googleCalendarConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tokenInvalid: true,
          syncStatus: 'error',
          syncError: 'TOKEN_REVOKED',
        }),
      }),
    )
  })

  it('upserts calendar events returned by a full sync', async () => {
    fetchCalendarEvents.mockResolvedValue({
      events: [makeEvent('evt1'), makeEvent('evt2')],
      nextSyncToken: 'token-after-full',
    })
    const result = await syncGoogleCalendarConnection(1)
    expect(result.eventsUpserted).toBe(2)
    expect(calendarEvent.upsert).toHaveBeenCalledTimes(2)
  })

  it('stores the nextSyncToken after a successful sync', async () => {
    fetchCalendarEvents.mockResolvedValue({ events: [], nextSyncToken: 'new-sync-token' })
    await syncGoogleCalendarConnection(1)
    const updateCalls = googleCalendarConnection.update.mock.calls
    const tokenUpdate = updateCalls.find((c: Array<{ data: Record<string, unknown> }>) => c[0].data?.calendarSyncToken)
    expect(tokenUpdate).toBeTruthy()
    expect(tokenUpdate[0].data.calendarSyncToken).toBe('new-sync-token')
  })

  it('uses incremental sync when calendarSyncToken is present', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(connectionRow({ calendarSyncToken: 'stored-token' }))
    fetchCalendarEvents.mockResolvedValue({ events: [], nextSyncToken: 'newer-token' })
    await syncGoogleCalendarConnection(1)
    expect(fetchCalendarEvents).toHaveBeenCalledWith('access-token', { syncToken: 'stored-token' })
  })

  it('recovers from SyncTokenExpiredError by clearing token and doing full sync', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(connectionRow({ calendarSyncToken: 'stale-token' }))
    fetchCalendarEvents
      .mockRejectedValueOnce(new SyncTokenExpiredError())
      .mockResolvedValueOnce({ events: [], nextSyncToken: 'fresh-token' })
    await syncGoogleCalendarConnection(1)
    // First call: clears the stale token
    expect(googleCalendarConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { calendarSyncToken: null } }),
    )
    // Second call: full sync proceeds
    expect(fetchCalendarEvents).toHaveBeenCalledTimes(2)
    const secondCall = fetchCalendarEvents.mock.calls[1][1]
    expect(secondCall).toHaveProperty('timeMin')
    expect(secondCall).toHaveProperty('timeMax')
  })

  it('deletes cancelled events during incremental sync', async () => {
    googleCalendarConnection.findUnique.mockResolvedValue(connectionRow({ calendarSyncToken: 'token' }))
    fetchCalendarEvents.mockResolvedValue({
      events: [{ id: 'evt-cancelled', status: 'cancelled', calendarId: 'primary' }],
      nextSyncToken: 'next',
    })
    const result = await syncGoogleCalendarConnection(1)
    expect(result.eventsDeleted).toBeGreaterThan(0)
    expect(calendarEvent.deleteMany).toHaveBeenCalled()
  })

  it('upserts Google Tasks and returns task counts', async () => {
    fetchTasks.mockResolvedValue([makeTask('t1'), makeTask('t2'), makeTask('t3')])
    const result = await syncGoogleCalendarConnection(1)
    expect(result.tasksUpserted).toBe(3)
    expect(upsertGoogleTaskAssignment).toHaveBeenCalledTimes(3)
  })

  it('deletes a task marked as deleted from Google', async () => {
    fetchTasks.mockResolvedValue([makeTask('t-gone', { deleted: true })])
    const result = await syncGoogleCalendarConnection(1)
    expect(result.tasksDeleted).toBe(1)
    expect(deleteGoogleTaskAssignment).toHaveBeenCalledWith(1, 't-gone')
  })

  it('maps all-day events correctly (isAllDay=true, midnight UTC)', async () => {
    fetchCalendarEvents.mockResolvedValue({
      events: [
        makeEvent('all-day', {
          start: { date: '2024-07-04' },
          end: { date: '2024-07-05' },
        }),
      ],
      nextSyncToken: 'x',
    })
    await syncGoogleCalendarConnection(1)
    const upsertCall = calendarEvent.upsert.mock.calls[0][0]
    expect(upsertCall.create.isAllDay).toBe(true)
    expect(upsertCall.create.startAt).toEqual(new Date('2024-07-04T00:00:00.000Z'))
  })

  it('uses (No title) fallback when event has no summary', async () => {
    fetchCalendarEvents.mockResolvedValue({
      events: [{ id: 'ev-nosummary', status: 'confirmed', start: { dateTime: '2024-06-01T10:00:00Z' }, calendarId: 'primary' }],
      nextSyncToken: 'x',
    })
    await syncGoogleCalendarConnection(1)
    const upsertCall = calendarEvent.upsert.mock.calls[0][0]
    expect(upsertCall.create.title).toBe('(No title)')
  })

  it('marks sync complete with consecutiveSyncFailures reset to 0 on success', async () => {
    await syncGoogleCalendarConnection(1)
    const finalUpdate = googleCalendarConnection.update.mock.calls.at(-1)[0]
    expect(finalUpdate.data).toMatchObject({
      syncStatus: 'complete',
      syncError: null,
      consecutiveSyncFailures: 0,
    })
  })

  it('increments consecutiveSyncFailures and sets NETWORK_ERROR on GoogleNetworkError', async () => {
    fetchCalendarEvents.mockRejectedValue(new GoogleNetworkError('timeout'))
    await syncGoogleCalendarConnection(1)
    const errorUpdate = googleCalendarConnection.update.mock.calls.at(-1)[0]
    expect(errorUpdate.data).toMatchObject({
      syncStatus: 'error',
      syncError: 'NETWORK_ERROR',
      consecutiveSyncFailures: { increment: 1 },
    })
  })

  it('writes a compliance audit log on success', async () => {
    await syncGoogleCalendarConnection(1)
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'GOOGLE_CALENDAR_SYNC' }),
    )
  })

  it('prevents concurrent syncs for the same user', async () => {
    // First sync hangs; second call should return immediately without calling refreshAccessToken again.
    let finish!: () => void
    refreshAccessToken.mockReturnValueOnce(new Promise<string>(resolve => { finish = () => resolve('tok') }))

    const first = syncGoogleCalendarConnection(1)
    expect(isGoogleCalendarSyncRunning(1)).toBe(true)
    const second = syncGoogleCalendarConnection(1)

    // Second call returns zero counts without touching the DB again.
    const secondResult = await second
    expect(secondResult).toEqual({ eventsUpserted: 0, eventsDeleted: 0, tasksUpserted: 0, tasksDeleted: 0 })

    finish()
    await first
  })

  it('skips events with no recognisable start field', async () => {
    fetchCalendarEvents.mockResolvedValue({
      events: [{ id: 'ev-nostart', status: 'confirmed', calendarId: 'primary' }],
      nextSyncToken: 'x',
    })
    const result = await syncGoogleCalendarConnection(1)
    expect(result.eventsUpserted).toBe(0)
    expect(calendarEvent.upsert).not.toHaveBeenCalled()
  })

  it('on a full fetch with no tasks returned, deletes all existing GOOGLE_TASKS rows', async () => {
    fetchTasks.mockResolvedValue([])
    assignment.deleteMany.mockResolvedValue({ count: 5 })
    const result = await syncGoogleCalendarConnection(1)
    expect(assignment.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ source: 'GOOGLE_TASKS' }) }),
    )
    expect(result.tasksDeleted).toBe(5)
  })
})
