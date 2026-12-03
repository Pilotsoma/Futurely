/**
 * Tests for lib/liveServer.ts — WebSocket ticket authentication and Origin
 * checking against a real http.Server on an ephemeral port.
 *
 * Uses the `ws` client to make real WebSocket connections.
 * Prisma is mocked; verifyAccessToken is mocked; no live database needed.
 */

// @vercel/functions is imported transitively by lib/websocket.ts.
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))

// Prisma — mocked to satisfy BATTLE_NEED_AMMO / ensureRegistered paths.
jest.mock('../prisma', () => ({
  prisma: {
    gameSession: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    gameParticipant: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    question: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    refreshToken: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    user: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  },
}))

// verifyAccessToken — mocked so the cookie path can be tested without a DB.
const mockVerifyAccessToken = jest.fn()
jest.mock('../../middleware/auth', () => ({
  verifyAccessToken: (...args: unknown[]) => mockVerifyAccessToken(...args),
}))

// Logger — suppress output in tests.
jest.mock('../../common/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}))

import http from 'http'
import { WebSocket } from 'ws'
import jwt from 'jsonwebtoken'
import { attachLiveServer } from '../liveServer'
import {
  userClients,
  broadcast,
  playerSessions,
  sessionPlayers,
  sessionAlive,
  sessionHealth,
  sessionAmmo,
  BATTLE_START_HP,
} from '../websocket'
import { prisma } from '../prisma'

// ── Constants ─────────────────────────────────────────────────────────────────

const TEST_WS_TICKET_SECRET = 'test-ws-ticket-secret-32-characters!!'
const TEST_JWT_SECRET = 'test-jwt-secret-32-characters-padding!!'
const TEST_USER_ID = 55

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeTicket(opts: {
  secret?: string
  userId?: number
  pur?: string
  jti?: string
  expiresIn?: string | number
}): string {
  const uid = opts.userId ?? TEST_USER_ID
  return jwt.sign(
    {
      sub: String(uid),
      uid,
      pur: opts.pur ?? 'ws_ticket',
      jti: opts.jti ?? `jti-${Date.now()}-${Math.random()}`,
    },
    opts.secret ?? TEST_WS_TICKET_SECRET,
    { algorithm: 'HS256', expiresIn: opts.expiresIn ?? 60 },
  )
}

function waitForMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('waitForMessage timeout')), 2000)
    ws.on('message', (data) => {
      clearTimeout(timer)
      resolve(JSON.parse(data.toString()) as Record<string, unknown>)
    })
  })
}

function waitForClose(ws: WebSocket): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('waitForClose timeout')), 3000)
    ws.on('close', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })
}

function connect(port: number, opts?: { origin?: string }): Promise<WebSocket> {
  return new Promise<WebSocket>((resolve, reject) => {
    const headers: Record<string, string> = {}
    if (opts?.origin) headers['Origin'] = opts.origin

    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers })
    ws.on('open', () => resolve(ws))
    ws.on('error', (err) => reject(err))
  })
}

// ── Ticket auth suite ─────────────────────────────────────────────────────────

describe('attachLiveServer — WebSocket ticket auth', () => {
  let server: http.Server
  let port: number

  beforeAll(async () => {
    process.env.WS_TICKET_SECRET = TEST_WS_TICKET_SECRET
    process.env.JWT_SECRET = TEST_JWT_SECRET
    // Ensure no LIVE_SERVICE_URL so websocket.ts delivers in-process.
    delete process.env.LIVE_SERVICE_URL

    server = http.createServer()
    // authTimeoutMs shortened to 300ms so the timeout test doesn't add 5s each run.
    attachLiveServer(server, { authTimeoutMs: 300 })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as { port: number }).port
  })

  afterAll(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      }),
  )

  afterEach(() => {
    jest.clearAllMocks()
    // Clean up any connections left from the previous test.
    userClients.clear()
  })

  // ── 1. Valid ticket ────────────────────────────────────────────────────────

  it('valid ticket → AUTH_OK with correct userId', async () => {
    const ticket = makeTicket({})
    const ws = await connect(port)
    ws.send(JSON.stringify({ type: 'AUTH', ticket }))
    const msg = await waitForMessage(ws)
    expect(msg.event).toBe('AUTH_OK')
    expect((msg.data as { userId: number }).userId).toBe(TEST_USER_ID)
    ws.close()
  })

  it('valid ticket → userId is registered in userClients', async () => {
    const ticket = makeTicket({ userId: 66 })
    const ws = await connect(port)
    ws.send(JSON.stringify({ type: 'AUTH', ticket }))
    await waitForMessage(ws) // AUTH_OK
    expect(userClients.has(66)).toBe(true)
    ws.close()
  })

  // ── 2. Expired ticket ─────────────────────────────────────────────────────

  it('expired ticket → close 4001', async () => {
    // expiresIn:1 → 1 second; we wait just over 1s before connecting
    const ticket = makeTicket({ expiresIn: 1 })
    await new Promise<void>((r) => setTimeout(r, 1100))

    const ws = await connect(port)
    ws.send(JSON.stringify({ type: 'AUTH', ticket }))
    const code = await waitForClose(ws)
    expect(code).toBe(4001)
  })

  // ── 3. Reused ticket ──────────────────────────────────────────────────────

  it('reused ticket → second connection gets close 4001', async () => {
    const jti = `unique-jti-${Date.now()}`
    const ticket = makeTicket({ jti })

    // First use: should succeed
    const ws1 = await connect(port)
    ws1.send(JSON.stringify({ type: 'AUTH', ticket }))
    await waitForMessage(ws1) // AUTH_OK
    ws1.close()
    // Brief pause to ensure the first connection's handlers have run.
    await new Promise<void>((r) => setTimeout(r, 50))

    // Second use: same jti → rejected
    const ws2 = await connect(port)
    ws2.send(JSON.stringify({ type: 'AUTH', ticket }))
    const code = await waitForClose(ws2)
    expect(code).toBe(4001)
  })

  // ── 4. Wrong secret ───────────────────────────────────────────────────────

  it('ticket signed with wrong secret → close 4001', async () => {
    const ticket = makeTicket({ secret: 'wrong-secret-32-characters-padding!!' })
    const ws = await connect(port)
    ws.send(JSON.stringify({ type: 'AUTH', ticket }))
    const code = await waitForClose(ws)
    expect(code).toBe(4001)
  })

  // ── 5. Wrong pur ──────────────────────────────────────────────────────────

  it('ticket with pur=access_token → close 4001', async () => {
    const ticket = makeTicket({ pur: 'access_token' })
    const ws = await connect(port)
    ws.send(JSON.stringify({ type: 'AUTH', ticket }))
    const code = await waitForClose(ws)
    expect(code).toBe(4001)
  })

  // ── 6. No AUTH within timeout ─────────────────────────────────────────────

  it('no AUTH message within authTimeoutMs → close 4001', async () => {
    // Don't send anything; server should close the socket after 300ms.
    const ws = await connect(port)
    const code = await waitForClose(ws)
    expect(code).toBe(4001)
  })

  // ── 7. Auth timer cleared on success ─────────────────────────────────────

  it('auth timer does not fire after successful ticket auth', async () => {
    // If the timer fires even after auth, the socket would be closed.
    const ticket = makeTicket({ userId: 88 })
    const ws = await connect(port)
    ws.send(JSON.stringify({ type: 'AUTH', ticket }))
    const msg = await waitForMessage(ws)
    expect(msg.event).toBe('AUTH_OK')

    // Wait longer than authTimeoutMs; socket should stay open.
    const stillOpen = await new Promise<boolean>((resolve) => {
      let closed = false
      ws.on('close', () => { closed = true })
      setTimeout(() => resolve(!closed), 500)
    })
    expect(stillOpen).toBe(true)
    ws.close()
  })

  // ── 7b. Broadcasts reach authenticated sockets only ──────────────────────

  it('an unauthenticated socket never receives broadcasts; an authenticated one does', async () => {
    const anon = await connect(port)
    const authed = await connect(port)
    try {
      const anonMessages: string[] = []
      anon.on('message', (d) => anonMessages.push(d.toString()))

      authed.send(JSON.stringify({ type: 'AUTH', ticket: makeTicket({ userId: 89 }) }))
      expect((await waitForMessage(authed)).event).toBe('AUTH_OK')

      const received = waitForMessage(authed)
      broadcast('NEW_POST', { postId: 1 })
      expect(await received).toEqual({ event: 'NEW_POST', data: { postId: 1 } })
      await new Promise((r) => setTimeout(r, 100))
      expect(anonMessages).toEqual([])
    } finally {
      anon.terminate(); authed.terminate()
    }
  })

  // ── 7c. A bad cookie does not exempt a socket from the deadline ──────────

  it('a socket with an invalid cookie is still closed at the auth deadline', async () => {
    mockVerifyAccessToken.mockResolvedValue({ ok: false })
    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const s = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Cookie: 'access_token=not-a-valid-token' } })
      s.on('open', () => resolve(s))
      s.on('error', reject)
    })
    expect(await waitForClose(ws)).toBe(4001)
  })

  // ── 7d. Battle messages act only on a battle the user belongs to ──────────

  it('a user outside a battle cannot enter it, hit its players, move in it or read its questions', async () => {
    const CODE = 'QAB123'
    const HOST = 300
    const MEMBER = 301
    const OUTSIDER = 302
    const session = {
      joinCode: CODE,
      hostId: HOST,
      participants: [{ userId: MEMBER }],
      set: { questions: [{ id: 1, questionText: 'q', options: ['a', 'b'], correctAnswer: 'a' }] },
    }
    const findUnique = prisma.gameSession.findUnique as jest.Mock
    findUnique.mockImplementation(async ({ where }: { where: { joinCode: string } }) =>
      where.joinCode === CODE ? session : null,
    )
    const socks: WebSocket[] = []
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
    async function authed(userId: number) {
      const ws = await connect(port)
      socks.push(ws)
      const inbox: Array<{ event?: string; data?: { hp?: number } }> = []
      ws.on('message', (d) => inbox.push(JSON.parse(d.toString())))
      ws.send(JSON.stringify({ type: 'AUTH', ticket: makeTicket({ userId }) }))
      for (let i = 0; i < 40 && !inbox.some((m) => m.event === 'AUTH_OK'); i++) await pause(25)
      expect(inbox.some((m) => m.event === 'AUTH_OK')).toBe(true)
      return { ws, inbox }
    }
    try {
      const member = await authed(MEMBER)
      const outsider = await authed(OUTSIDER)

      for (const m of [
        { type: 'BATTLE_READY', code: CODE },
        { type: 'BATTLE_DAMAGE', targetUserId: MEMBER, damage: 50 },
        { type: 'BATTLE_POSITION', x: 1, y: 2, z: 3, rotY: 0 },
        { type: 'BATTLE_NEED_AMMO' },
      ]) {
        outsider.ws.send(JSON.stringify(m))
        await pause(60)
      }
      await pause(150)
      expect(member.inbox.filter((m) => m.event?.startsWith('BATTLE_'))).toEqual([])
      expect(outsider.inbox.some((m) => m.event === 'BATTLE_QUESTION')).toBe(false)
      expect(sessionHealth.get(CODE)?.get(MEMBER) ?? BATTLE_START_HP).toBe(BATTLE_START_HP)

      // Control: the host, who is in the battle, can hit the member.
      const host = await authed(HOST)
      host.ws.send(JSON.stringify({ type: 'BATTLE_READY', code: CODE }))
      await pause(60)
      host.ws.send(JSON.stringify({ type: 'BATTLE_DAMAGE', targetUserId: MEMBER, damage: 25 }))
      for (let i = 0; i < 40 && !member.inbox.some((m) => m.event === 'BATTLE_PLAYER_HEALTH'); i++) await pause(25)
      expect(member.inbox.find((m) => m.event === 'BATTLE_PLAYER_HEALTH')?.data?.hp).toBe(BATTLE_START_HP - 25)
    } finally {
      socks.forEach((s) => s.terminate())
      findUnique.mockImplementation(async () => null)
      for (const map of [sessionPlayers, sessionAlive, sessionHealth, sessionAmmo]) map.delete(CODE)
      for (const uid of [HOST, MEMBER, OUTSIDER]) playerSessions.delete(uid)
    }
  })

  // ── 8. Origin checking ────────────────────────────────────────────────────

  it('connection with no Origin header succeeds in test (non-production)', async () => {
    const origNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'test'
    try {
      // No Origin header — allowed in non-production.
      const ws = new WebSocket(`ws://127.0.0.1:${port}`)
      const opened = await new Promise<boolean>((resolve) => {
        ws.on('open', () => resolve(true))
        ws.on('error', () => resolve(false))
      })
      expect(opened).toBe(true)
      ws.close()
    } finally {
      process.env.NODE_ENV = origNodeEnv
    }
  })

  it('connection with disallowed Origin in production → upgrade rejected (403)', async () => {
    const origNodeEnv = process.env.NODE_ENV
    const origAllowed = process.env.ALLOWED_ORIGINS
    process.env.NODE_ENV = 'production'
    process.env.ALLOWED_ORIGINS = 'https://app.futurely.app'
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Origin: 'https://evil.com' },
      })
      const result = await new Promise<string>((resolve) => {
        ws.on('open', () => resolve('opened'))
        ws.on('error', () => resolve('error'))
        ws.on('close', () => resolve('closed'))
      })
      expect(result).toMatch(/error|closed/)
    } finally {
      process.env.NODE_ENV = origNodeEnv
      if (origAllowed !== undefined) {
        process.env.ALLOWED_ORIGINS = origAllowed
      } else {
        delete process.env.ALLOWED_ORIGINS
      }
    }
  })
})
