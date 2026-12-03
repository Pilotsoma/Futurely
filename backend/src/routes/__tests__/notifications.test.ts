/**
 * Tests for BUG-037: POST /notifications/:id/read must return 404 when the
 * notification does not belong to the authenticated user (or does not exist),
 * rather than silently returning 200.
 *
 * All Prisma calls are mocked — no live database needed.
 */

// ── Hoist: @vercel/functions ──────────────────────────────────────────────────
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))

// ── Mock: Prisma ──────────────────────────────────────────────────────────────

const mockNotificationUpdateMany = jest.fn()

jest.mock('../../lib/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    notification: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: (...args: unknown[]) => mockNotificationUpdateMany(...args),
    },
    complianceAuditLog: { create: jest.fn().mockResolvedValue({}) },
    refreshToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    passwordResetToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    emailOTP: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    schoolConnection: { findUnique: jest.fn().mockResolvedValue(null) },
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $queryRaw: jest.fn().mockResolvedValue([]),
  },
}))

// ── Mock: peripheral modules loaded transitively by app.ts ───────────────────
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
const TEST_JWT_SECRET = 'test-secret-notifications-suite'
const TEST_USER_ID = 88

const ACTIVE_USER = {
  id: TEST_USER_ID,
  name: 'Notification User',
  tosAcceptedAt: new Date('2024-01-01'),
  privacyAcceptedAt: new Date('2024-01-01'),
  ageConfirmedAt: new Date('2024-01-01'),
  accountStatus: AccountStatus.ACTIVE,
  bannedUntilDate: null,
}

function makeToken(): string {
  return jwt.sign({ sub: TEST_USER_ID }, TEST_JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })
}

const mockUserFindUnique = prisma.user.findUnique as unknown as jest.Mock

beforeAll(() => { process.env.JWT_SECRET = TEST_JWT_SECRET })
afterAll(() => { delete process.env.JWT_SECRET })
beforeEach(() => {
  jest.clearAllMocks()
  mockUserFindUnique.mockResolvedValue(ACTIVE_USER)
})

// ── BUG-037: POST /notifications/:id/read ─────────────────────────────────────

describe('POST /notifications/:id/read — BUG-037: 404 when notification not owned by caller', () => {
  it('returns 404 when updateMany matches 0 rows (notification belongs to another user)', async () => {
    mockNotificationUpdateMany.mockResolvedValue({ count: 0 })

    const res = await request(app)
      .post('/notifications/999/read')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(404)
  })

  it('returns 200 when updateMany matches 1 row (notification belongs to caller)', async () => {
    mockNotificationUpdateMany.mockResolvedValue({ count: 1 })

    const res = await request(app)
      .post('/notifications/42/read')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(200)
    expect(res.body.data.ok).toBe(true)
  })

  it('returns 400 for a non-numeric notification id', async () => {
    const res = await request(app)
      .post('/notifications/abc/read')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(400)
  })
})
