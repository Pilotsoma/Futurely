/**
 * Two-process integration test for the live server.
 *
 * Uses createLiveService() (which puts lib/websocket into live-service mode)
 * as the "live server" process, and jest.isolateModules to get a fresh copy
 * of lib/websocket with LIVE_SERVICE_URL configured as the "app/forwarding"
 * process.
 *
 * Flow:
 *   isolated sendToUser(uid, event, data)
 *     → POST /internal/publish on live server
 *     → live server calls MAIN websocket.sendToUser (live-service mode)
 *     → delivers to WS client registered in MAIN websocket.userClients
 *     → test asserts the client received the message
 */

jest.mock('@vercel/functions', () => ({
  // Let the promise actually run so the HTTP POST completes in tests.
  waitUntil: jest.fn((p: Promise<unknown>) => p),
}))

jest.mock('../prisma', () => ({
  prisma: {
    gameSession: { findUnique: jest.fn().mockResolvedValue(null) },
    gameParticipant: { findFirst: jest.fn().mockResolvedValue(null) },
    question: { findUnique: jest.fn().mockResolvedValue(null) },
    refreshToken: { findUnique: jest.fn().mockResolvedValue(null) },
    user: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  },
}))

jest.mock('../../middleware/auth', () => ({
  verifyAccessToken: jest.fn().mockResolvedValue({ ok: false, reason: 'invalid' }),
}))

jest.mock('../../common/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}))

import { WebSocket } from 'ws'
import jwt from 'jsonwebtoken'
import { createLiveService, LiveService } from '../../live'
import { userClients } from '../websocket'

// ── Constants ─────────────────────────────────────────────────────────────────

const TEST_WS_TICKET_SECRET = 'integration-ws-ticket-secret-32ch!!'
const TEST_INTERNAL_SECRET  = 'integration-internal-secret-32chars!'
const TEST_USER_ID = 123

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeTicket(userId = TEST_USER_ID): string {
  return jwt.sign(
    {
      sub: String(userId),
      uid: userId,
      pur: 'ws_ticket',
      jti: `integration-jti-${Date.now()}-${Math.random()}`,
    },
    TEST_WS_TICKET_SECRET,
    { algorithm: 'HS256', expiresIn: 60 },
  )
}

function getForwardingModule(liveUrl: string): {
  sendToUser: (uid: number, event: string, data: unknown) => void
  broadcast: (event: string, data: unknown) => void
  sendToSession: (ids: number[], event: string, data: unknown) => void
} {
  let mod!: {
    sendToUser: (uid: number, event: string, data: unknown) => void
    broadcast: (event: string, data: unknown) => void
    sendToSession: (ids: number[], event: string, data: unknown) => void
  }
  jest.isolateModules(() => {
    process.env.LIVE_SERVICE_URL = liveUrl
    process.env.LIVE_INTERNAL_SECRET = TEST_INTERNAL_SECRET
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('../websocket') as typeof import('../websocket')
  })
  return mod
}

function connectAndAuth(port: number): Promise<WebSocket> {
  return new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`)
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'AUTH', ticket: makeTicket() }))
    })
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>
      if (msg.event === 'AUTH_OK') resolve(ws)
    })
    ws.on('error', reject)
    setTimeout(() => reject(new Error('connectAndAuth timeout')), 3000)
  })
}

function nextMessage(ws: WebSocket, eventName: string): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`nextMessage("${eventName}") timeout`)), 2000)
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>
      if (msg.event === eventName) {
        clearTimeout(timer)
        resolve(msg)
      }
    })
  })
}

// ── Integration suite ─────────────────────────────────────────────────────────

describe('live server two-process integration', () => {
  let liveService: LiveService
  let livePort: number

  beforeAll(async () => {
    process.env.WS_TICKET_SECRET = TEST_WS_TICKET_SECRET
    process.env.LIVE_INTERNAL_SECRET = TEST_INTERNAL_SECRET
    // Don't set LIVE_SERVICE_URL in the MAIN module — only in the isolated one.
    delete process.env.LIVE_SERVICE_URL

    liveService = createLiveService()
    await new Promise<void>((resolve) => liveService.server.listen(0, '127.0.0.1', resolve))
    livePort = (liveService.server.address() as { port: number }).port
  })

  afterAll(async () => {
    await liveService.stop()
    delete process.env.WS_TICKET_SECRET
    delete process.env.LIVE_INTERNAL_SECRET
    userClients.clear()
  })

  afterEach(() => {
    userClients.clear()
  })

  // ── sendToUser ─────────────────────────────────────────────────────────────

  it('sendToUser forwarded via HTTP reaches the connected ws client', async () => {
    const liveUrl = `http://127.0.0.1:${livePort}`
    const { sendToUser } = getForwardingModule(liveUrl)

    const ws = await connectAndAuth(livePort)
    const msgPromise = nextMessage(ws, 'TEST_EVENT')

    sendToUser(TEST_USER_ID, 'TEST_EVENT', { x: 1 })

    const received = await msgPromise
    expect(received).toEqual({ event: 'TEST_EVENT', data: { x: 1 } })
    ws.close()
  })

  // ── broadcast ─────────────────────────────────────────────────────────────

  it('broadcast forwarded via HTTP reaches the connected ws client', async () => {
    const liveUrl = `http://127.0.0.1:${livePort}`
    const { broadcast } = getForwardingModule(liveUrl)

    const ws = await connectAndAuth(livePort)
    const msgPromise = nextMessage(ws, 'GLOBAL_MSG')

    broadcast('GLOBAL_MSG', { text: 'hello all' })

    const received = await msgPromise
    expect(received).toEqual({ event: 'GLOBAL_MSG', data: { text: 'hello all' } })
    ws.close()
  })

  // ── sendToSession ─────────────────────────────────────────────────────────

  it('sendToSession forwarded via HTTP reaches the participant ws client', async () => {
    const liveUrl = `http://127.0.0.1:${livePort}`
    const { sendToSession } = getForwardingModule(liveUrl)

    const ws = await connectAndAuth(livePort)
    const msgPromise = nextMessage(ws, 'SESSION_EVENT')

    sendToSession([TEST_USER_ID, 999], 'SESSION_EVENT', { round: 2 })

    const received = await msgPromise
    expect(received).toEqual({ event: 'SESSION_EVENT', data: { round: 2 } })
    ws.close()
  })

  // ── Health endpoint ───────────────────────────────────────────────────────

  it('GET /health returns 200 {"ok":true}', async () => {
    const res = await fetch(`http://127.0.0.1:${livePort}/health`)
    expect(res.status).toBe(200)
    const body = await res.json() as Record<string, unknown>
    expect(body.ok).toBe(true)
  })

  // ── /internal/publish auth ────────────────────────────────────────────────

  it('POST /internal/publish with wrong secret returns 401', async () => {
    const res = await fetch(`http://127.0.0.1:${livePort}/internal/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': 'wrong-secret',
      },
      body: JSON.stringify({ type: 'broadcast', event: 'test', data: {} }),
    })
    expect(res.status).toBe(401)
  })

  it('POST /internal/publish with invalid schema returns 400', async () => {
    const res = await fetch(`http://127.0.0.1:${livePort}/internal/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': TEST_INTERNAL_SECRET,
      },
      body: JSON.stringify({ type: 'unknown_type', event: 'test' }),
    })
    expect(res.status).toBe(400)
    const body = await res.json() as Record<string, unknown>
    expect(body.reason).toBe('schema_error')
  })
})
