/**
 * Tests for lib/websocket.ts HTTP-forwarding behaviour.
 *
 * Covers:
 *  1. sendToUser / broadcast / sendToSession forward to LIVE_SERVICE_URL when
 *     LIVE_SERVICE_URL and LIVE_INTERNAL_SECRET are set.
 *  2. Correct URL, X-Internal-Secret header, and body shape.
 *  3. In-process delivery when env vars are absent.
 *  4. Live-service mode disables forwarding even when env vars are set.
 *  5. A rejected/timed-out fetch neither throws nor produces an unhandled rejection.
 *  6. The logger.warn payload never includes the message data field.
 */

jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn((p: Promise<unknown>) => p) }))

jest.mock('../../common/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}))

// We need to test module-level state (live-service mode), so each describe
// block that modifies it uses jest.isolateModules to get a fresh copy.

import { logger } from '../../common/logger'

const mockLogger = logger as jest.Mocked<typeof logger>

// ── Helpers ───────────────────────────────────────────────────────────────────

const LIVE_URL = 'http://localhost:3099'
const INTERNAL_SECRET = 'test-internal-secret-32-characters!!'

function mockFetchSuccess(): jest.Mock {
  const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200 })
  global.fetch = mockFetch as unknown as typeof fetch
  return mockFetch
}

function mockFetchReject(error: Error): jest.Mock {
  const mockFetch = jest.fn().mockRejectedValue(error)
  global.fetch = mockFetch as unknown as typeof fetch
  return mockFetch
}

function setForwardingEnv(): void {
  process.env.LIVE_SERVICE_URL = LIVE_URL
  process.env.LIVE_INTERNAL_SECRET = INTERNAL_SECRET
}

function clearForwardingEnv(): void {
  delete process.env.LIVE_SERVICE_URL
  delete process.env.LIVE_INTERNAL_SECRET
}

// ── 1. Forwarding when env vars are set ───────────────────────────────────────

describe('sendToUser — forwards to LIVE_SERVICE_URL', () => {
  let sendToUser: (userId: number, event: string, data: unknown) => void

  beforeAll(() => {
    jest.isolateModules(() => {
      setForwardingEnv()
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ws = require('../websocket') as typeof import('../websocket')
      sendToUser = ws.sendToUser
    })
  })

  afterAll(clearForwardingEnv)

  it('POSTs to the correct URL with the secret header', async () => {
    const mockFetch = mockFetchSuccess()
    sendToUser(42, 'TEST_EVENT', { x: 1 })
    // let promises resolve
    await new Promise<void>((r) => setTimeout(r, 50))
    expect(mockFetch).toHaveBeenCalledWith(
      `${LIVE_URL}/internal/publish`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'X-Internal-Secret': INTERNAL_SECRET,
        }),
      }),
    )
  })

  it('sends correct body shape for type=user', async () => {
    const mockFetch = mockFetchSuccess()
    sendToUser(99, 'USER_EVENT', { score: 42 })
    await new Promise<void>((r) => setTimeout(r, 50))
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string) as Record<string, unknown>
    expect(body.type).toBe('user')
    expect(body.event).toBe('USER_EVENT')
    expect(body.userId).toBe(99)
    expect(body.data).toEqual({ score: 42 })
  })
})

describe('broadcast — forwards to LIVE_SERVICE_URL', () => {
  let broadcast: (event: string, data: unknown) => void

  beforeAll(() => {
    jest.isolateModules(() => {
      setForwardingEnv()
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ws = require('../websocket') as typeof import('../websocket')
      broadcast = ws.broadcast
    })
  })

  afterAll(clearForwardingEnv)

  it('sends correct body shape for type=broadcast', async () => {
    const mockFetch = mockFetchSuccess()
    broadcast('GLOBAL_EVENT', { msg: 'hello' })
    await new Promise<void>((r) => setTimeout(r, 50))
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string) as Record<string, unknown>
    expect(body.type).toBe('broadcast')
    expect(body.event).toBe('GLOBAL_EVENT')
    expect('userId' in body).toBe(false)
    expect('participantIds' in body).toBe(false)
  })
})

describe('sendToSession — forwards to LIVE_SERVICE_URL', () => {
  let sendToSession: (ids: number[], event: string, data: unknown) => void

  beforeAll(() => {
    jest.isolateModules(() => {
      setForwardingEnv()
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ws = require('../websocket') as typeof import('../websocket')
      sendToSession = ws.sendToSession
    })
  })

  afterAll(clearForwardingEnv)

  it('sends correct body shape for type=session', async () => {
    const mockFetch = mockFetchSuccess()
    sendToSession([1, 2, 3], 'SESSION_EVENT', { round: 1 })
    await new Promise<void>((r) => setTimeout(r, 50))
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string) as Record<string, unknown>
    expect(body.type).toBe('session')
    expect(body.participantIds).toEqual([1, 2, 3])
  })
})

// ── 2. In-process delivery when env vars are absent ───────────────────────────

describe('sendToUser — in-process when env absent', () => {
  it('calls ws.send directly instead of fetching', async () => {
    jest.isolateModules(() => {
      // No LIVE_SERVICE_URL set
      clearForwardingEnv()
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ws = require('../websocket') as typeof import('../websocket')
      const mockWs = { readyState: 1 /* OPEN */, send: jest.fn() }
      ws.userClients.set(5, new Set([mockWs as unknown as import('ws').WebSocket]))

      const mockFetch = jest.fn()
      global.fetch = mockFetch as unknown as typeof fetch

      ws.sendToUser(5, 'LOCAL_EVENT', { a: 1 })
      expect(mockFetch).not.toHaveBeenCalled()
      expect(mockWs.send).toHaveBeenCalledWith(
        JSON.stringify({ event: 'LOCAL_EVENT', data: { a: 1 } }),
      )
    })
  })
})

// ── 3. Live-service mode disables forwarding ──────────────────────────────────

describe('sendToUser — live-service mode prevents forwarding', () => {
  it('delivers in-process even when LIVE_SERVICE_URL is set', async () => {
    jest.isolateModules(() => {
      setForwardingEnv()
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ws = require('../websocket') as typeof import('../websocket')
      ws.setLiveServiceMode() // simulate live server

      const mockWs = { readyState: 1, send: jest.fn() }
      ws.userClients.set(7, new Set([mockWs as unknown as import('ws').WebSocket]))

      const mockFetch = jest.fn()
      global.fetch = mockFetch as unknown as typeof fetch

      ws.sendToUser(7, 'IN_PROC', { y: 2 })
      expect(mockFetch).not.toHaveBeenCalled()
      expect(mockWs.send).toHaveBeenCalledWith(
        JSON.stringify({ event: 'IN_PROC', data: { y: 2 } }),
      )
    })
  })
})

// ── 4. Fetch failure — no throw, no unhandled rejection ───────────────────────

describe('sendToUser — fetch failure does not propagate', () => {
  let sendToUser: (userId: number, event: string, data: unknown) => void

  beforeAll(() => {
    jest.isolateModules(() => {
      setForwardingEnv()
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ws = require('../websocket') as typeof import('../websocket')
      sendToUser = ws.sendToUser
    })
  })

  afterAll(clearForwardingEnv)

  it('swallows a network rejection without throwing', async () => {
    mockFetchReject(new Error('ECONNREFUSED'))
    expect(() => sendToUser(10, 'FAIL_EVENT', {})).not.toThrow()
    await new Promise<void>((r) => setTimeout(r, 100))
    // If we got here without an unhandled-rejection crash, the test passes.
  })

  it('logs warn on failure but does not include the data payload', async () => {
    jest.clearAllMocks()
    mockFetchReject(new Error('timeout'))
    sendToUser(10, 'FAIL_EVENT', { secret: 'student-grades' })
    await new Promise<void>((r) => setTimeout(r, 100))

    expect(mockLogger.warn).toHaveBeenCalled()
    const warnCall = mockLogger.warn.mock.calls[0]
    // First arg is the log message key, second is the metadata object
    const meta = warnCall[1] as Record<string, unknown>
    // Data payload must never appear in the log
    expect(JSON.stringify(meta)).not.toContain('student-grades')
    expect(JSON.stringify(meta)).not.toContain('secret')
    // Type, event, and userId should be present
    expect(meta.type).toBe('user')
    expect(meta.event).toBe('FAIL_EVENT')
    expect(meta.userId).toBe(10)
  })
})
