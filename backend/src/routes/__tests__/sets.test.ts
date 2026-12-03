/**
 * Tests for BUG-020: DELETE /sets/:id returns 409 (not 500) when the set
 * has been used in a live game (FK constraint from GameSession to QuestionSet).
 *
 * All Prisma calls are mocked — no live database needed.
 */

// ── Hoist: @vercel/functions ──────────────────────────────────────────────────
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))

// ── Mock: Prisma ──────────────────────────────────────────────────────────────

const mockQuestionSetDelete = jest.fn()
const mockQuestionSetFindUnique = jest.fn()

jest.mock('../../lib/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    questionSet: {
      findUnique: (...args: unknown[]) => mockQuestionSetFindUnique(...args),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      delete: (...args: unknown[]) => mockQuestionSetDelete(...args),
      findMany: jest.fn().mockResolvedValue([]),
    },
    question: {
      create: jest.fn().mockResolvedValue({}),
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    complianceAuditLog: { create: jest.fn().mockResolvedValue({}) },
    refreshToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    passwordResetToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    emailOTP: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    schoolConnection: { findUnique: jest.fn().mockResolvedValue(null) },
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn().mockResolvedValue([]),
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

// ── Actual imports (after all mocks are hoisted) ──────────────────────────────
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { AccountStatus, Prisma } from '@prisma/client'
import app from '../../app'
import { prisma } from '../../lib/prisma'

// ── Constants ─────────────────────────────────────────────────────────────────
const TEST_JWT_SECRET = 'test-secret-sets-suite'
const TEST_USER_ID = 55

const ACTIVE_USER = {
  id: TEST_USER_ID,
  name: 'Sets User',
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
  // Default: the set exists and belongs to this user
  mockQuestionSetFindUnique.mockResolvedValue({ creatorId: TEST_USER_ID })
})

// ── BUG-020: DELETE /sets/:id — FK error must yield 409, not 500 ──────────────

describe('DELETE /sets/:id — BUG-020: FK constraint yields 409', () => {
  it('returns 409 SET_IN_USE when the set has associated game sessions (P2003)', async () => {
    const fkError = new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed on the field: `GameSession_setId_fkey`',
      { code: 'P2003', clientVersion: '5.0.0', meta: { field_name: 'setId' } },
    )
    mockQuestionSetDelete.mockRejectedValue(fkError)

    const res = await request(app)
      .delete('/sets/1')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('SET_IN_USE')
    // Response must not expose a stack trace
    expect(JSON.stringify(res.body)).not.toMatch(/PrismaClientKnownRequestError/)
  })

  it('returns 200 when the set is successfully deleted', async () => {
    mockQuestionSetDelete.mockResolvedValue({ id: 1 })

    const res = await request(app)
      .delete('/sets/1')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(200)
    expect(res.body.data.id).toBe(1)
  })

  it('returns 404 when the set does not exist', async () => {
    mockQuestionSetFindUnique.mockResolvedValue(null)

    const res = await request(app)
      .delete('/sets/999')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(404)
  })

  it('returns 403 when the set belongs to a different user', async () => {
    mockQuestionSetFindUnique.mockResolvedValue({ creatorId: TEST_USER_ID + 1 })

    const res = await request(app)
      .delete('/sets/1')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(403)
  })
})
