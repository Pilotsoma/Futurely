/**
 * Tests for POST /live/ticket
 *
 * Covers:
 *  1. 401 when no auth token is provided
 *  2. 503 LIVE_NOT_CONFIGURED when env vars are missing
 *  3. 200 returns a ticket signed with WS_TICKET_SECRET, pur=ws_ticket,
 *     string sub, numeric uid, jti present
 *  4. Ticket is NOT verifiable with JWT_SECRET
 *  5. 429 after 30 requests within the rate-limit window
 *  6. A ticket presented as an access token to a requireAuth route is rejected
 */

// ── @vercel/functions ─────────────────────────────────────────────────────────
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))

// ── Prisma ────────────────────────────────────────────────────────────────────
jest.mock('../../lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    refreshToken: {
      findUnique: jest.fn().mockResolvedValue(null),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    passwordResetToken: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    emailOTP: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    schoolConnection: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    agentSession: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    agentToolCall: {
      create: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    complianceAuditLog: {
      create: jest.fn().mockResolvedValue({}),
    },
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $queryRaw: jest.fn().mockResolvedValue([]),
  },
}))

// ── Peripheral modules loaded transitively by app.ts ─────────────────────────
jest.mock('../../lib/aiClient', () => ({
  createChatCompletion: jest.fn(),
  createTieredChatCompletion: jest.fn(),
  resolveTierForScore: jest.fn().mockReturnValue(undefined),
  getAiClient: jest.fn(),
  getAiModel: jest.fn().mockReturnValue('test-model'),
}))
jest.mock('../../services/ai/intentRouter', () => ({
  chatIntentRouter: { analyze: jest.fn() },
  ChatIntentRouter: jest.fn(),
}))
jest.mock('../../lib/auditLog', () => ({
  writeAuditLog: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('../../lib/studentContext', () => ({
  getPortalData: jest.fn().mockResolvedValue(null),
  deriveGradeLevel: jest.fn().mockReturnValue(null),
}))
jest.mock('../../services/agent/agentExecution.service', () => ({
  startSession: jest.fn().mockResolvedValue({ sessionId: 1 }),
  completeSession: jest.fn().mockResolvedValue(undefined),
  computeAge: jest.fn(),
}))
jest.mock('../../services/agent/agentOrchestrator', () => ({
  runAgentOrchestrator: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('../../middleware/requireAdmin', () => ({
  hasDevPowers: jest.fn().mockResolvedValue(false),
  isDevPowerUser: jest.fn().mockReturnValue(false),
  hasModOrDevPowers: jest.fn().mockResolvedValue(false),
  hasPremiumAiAccess: jest.fn().mockResolvedValue(true),
  requireAdmin: jest.fn((_r: unknown, _s: unknown, next: () => void) => next()),
  requireMod: jest.fn((_r: unknown, _s: unknown, next: () => void) => next()),
  requireParent: jest.fn((_r: unknown, _s: unknown, next: () => void) => next()),
  requireTeacher: jest.fn((_r: unknown, _s: unknown, next: () => void) => next()),
  requireCounselor: jest.fn((_r: unknown, _s: unknown, next: () => void) => next()),
  requireEducator: jest.fn((_r: unknown, _s: unknown, next: () => void) => next()),
  requirePremiumAiAccess: jest.fn((_r: unknown, _s: unknown, next: () => void) => next()),
}))

// ── Actual imports ────────────────────────────────────────────────────────────
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { AccountStatus } from '@prisma/client'
import app from '../../app'
import { prisma } from '../../lib/prisma'

// ── Constants ─────────────────────────────────────────────────────────────────

const TEST_JWT_SECRET = 'test-jwt-secret-for-live-ticket-suite!!'
const TEST_WS_TICKET_SECRET = 'test-ws-ticket-secret-32-characters!!'
const TEST_LIVE_SERVICE_URL = 'http://localhost:3002'
const TEST_USER_ID = 77

const ACTIVE_USER = {
  id: TEST_USER_ID,
  name: 'Live Ticket User',
  tosAcceptedAt: new Date('2024-01-01'),
  privacyAcceptedAt: new Date('2024-01-01'),
  ageConfirmedAt: new Date('2024-01-01'),
  accountStatus: AccountStatus.ACTIVE,
  bannedUntilDate: null,
}

function makeAccessToken(userId = TEST_USER_ID): string {
  return jwt.sign({ sub: userId }, TEST_JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })
}

const mockUserFindUnique = prisma.user.findUnique as jest.Mock
const mockRefreshTokenFindUnique = prisma.refreshToken.findUnique as jest.Mock

// ── Setup ──────────────────────────────────────────────────────────────────────

beforeAll(() => {
  process.env.JWT_SECRET = TEST_JWT_SECRET
  process.env.WS_TICKET_SECRET = TEST_WS_TICKET_SECRET
  process.env.LIVE_SERVICE_URL = TEST_LIVE_SERVICE_URL
})

afterAll(() => {
  delete process.env.JWT_SECRET
  delete process.env.WS_TICKET_SECRET
  delete process.env.LIVE_SERVICE_URL
})

beforeEach(() => {
  jest.clearAllMocks()
  mockUserFindUnique.mockResolvedValue(ACTIVE_USER)
  // refreshToken.findUnique is called by verifyAccessToken for the sid check;
  // tokens signed without a sid skip that path.
  mockRefreshTokenFindUnique.mockResolvedValue(null)
})

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('POST /live/ticket', () => {
  it('returns 401 when no Authorization header is provided', async () => {
    const res = await request(app).post('/live/ticket')
    expect(res.status).toBe(401)
  })

  it('returns 503 LIVE_NOT_CONFIGURED when WS_TICKET_SECRET is missing', async () => {
    const saved = process.env.WS_TICKET_SECRET
    delete process.env.WS_TICKET_SECRET
    try {
      const res = await request(app)
        .post('/live/ticket')
        .set('Authorization', `Bearer ${makeAccessToken()}`)
      expect(res.status).toBe(503)
      expect(res.body.error?.code).toBe('LIVE_NOT_CONFIGURED')
    } finally {
      process.env.WS_TICKET_SECRET = saved
    }
  })

  it('returns 503 LIVE_NOT_CONFIGURED when LIVE_SERVICE_URL is missing', async () => {
    const saved = process.env.LIVE_SERVICE_URL
    delete process.env.LIVE_SERVICE_URL
    try {
      const res = await request(app)
        .post('/live/ticket')
        .set('Authorization', `Bearer ${makeAccessToken()}`)
      expect(res.status).toBe(503)
      expect(res.body.error?.code).toBe('LIVE_NOT_CONFIGURED')
    } finally {
      process.env.LIVE_SERVICE_URL = saved
    }
  })

  it('returns 200 with a valid ticket when configured', async () => {
    const res = await request(app)
      .post('/live/ticket')
      .set('Authorization', `Bearer ${makeAccessToken()}`)

    expect(res.status).toBe(200)
    expect(res.body.data).toBeDefined()
    expect(typeof res.body.data.ticket).toBe('string')
    expect(res.body.data.expiresIn).toBe(60)
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('issued ticket is verifiable with WS_TICKET_SECRET and has correct claims', async () => {
    const res = await request(app)
      .post('/live/ticket')
      .set('Authorization', `Bearer ${makeAccessToken()}`)

    const { ticket } = res.body.data as { ticket: string }
    const payload = jwt.verify(ticket, TEST_WS_TICKET_SECRET, {
      algorithms: ['HS256'],
    }) as Record<string, unknown>

    expect(payload.pur).toBe('ws_ticket')
    expect(typeof payload.sub).toBe('string')           // string sub
    expect(typeof payload.uid).toBe('number')           // numeric uid
    expect(payload.uid).toBe(TEST_USER_ID)
    expect(typeof payload.jti).toBe('string')
    expect((payload.jti as string).length).toBeGreaterThan(0)
  })

  it('issued ticket is NOT verifiable with JWT_SECRET', async () => {
    const res = await request(app)
      .post('/live/ticket')
      .set('Authorization', `Bearer ${makeAccessToken()}`)

    const { ticket } = res.body.data as { ticket: string }
    expect(() => jwt.verify(ticket, TEST_JWT_SECRET, { algorithms: ['HS256'] })).toThrow()
  })

  it('returns 429 after 30 requests within the rate-limit window', async () => {
    // Use a distinct userId (999) so this test does not exhaust the
    // rate-limit counter for TEST_USER_ID used by other tests.
    const RATE_LIMIT_TEST_USER_ID = 999
    const token = makeAccessToken(RATE_LIMIT_TEST_USER_ID)
    // Make 30 successful requests
    for (let i = 0; i < 30; i++) {
      await request(app)
        .post('/live/ticket')
        .set('Authorization', `Bearer ${token}`)
    }
    // The 31st should be rate-limited
    const res = await request(app)
      .post('/live/ticket')
      .set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(429)
    expect(res.body.error?.code).toBe('RATE_LIMITED')
  })

  it('a ticket presented as an access token to a requireAuth route is rejected', async () => {
    // Issue a ticket
    const ticketRes = await request(app)
      .post('/live/ticket')
      .set('Authorization', `Bearer ${makeAccessToken()}`)
    const { ticket } = ticketRes.body.data as { ticket: string }

    // Try to use it as a bearer token on a protected endpoint.
    // The ticket has a string sub; verifyAccessToken requires a numeric sub,
    // so it must return 401.
    const res = await request(app)
      .get('/users/me')
      .set('Authorization', `Bearer ${ticket}`)
    expect(res.status).toBe(401)
  })
})
