/**
 * Tests for BUG-022: Assignment API validation
 *
 * 1. POST /assignments with estimatedMinutes: "abc" (string instead of number)
 *    must return 422, not 201.
 * 2. PATCH /assignments/99999999999999999999/complete (id > INT_MAX)
 *    must return 422, not 500.
 *
 * All Prisma calls and services are mocked — no live database needed.
 */

// ── Hoist: @vercel/functions ──────────────────────────────────────────────────
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))

// ── Mock: Prisma ──────────────────────────────────────────────────────────────

jest.mock('../../lib/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    assignment: {
      create: jest.fn().mockResolvedValue({ id: 1, title: 'Test', estimatedMinutes: null }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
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
  },
}))

// ── Mock: assignment priority scorer ─────────────────────────────────────────
jest.mock('../../services/assignmentPriorityScorer', () => ({
  scoreSingleAssignmentPriority: jest.fn().mockResolvedValue(undefined),
}))

// ── Mock: notifications ───────────────────────────────────────────────────────
jest.mock('../../lib/notifications', () => ({
  createAndSendNotification: jest.fn().mockResolvedValue(undefined),
}))

// ── Mock: peripheral modules ──────────────────────────────────────────────────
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
const TEST_JWT_SECRET = 'test-secret-assign-validation'
const TEST_USER_ID = 66

const ACTIVE_USER = {
  id: TEST_USER_ID,
  name: 'Assignment User',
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

// Valid future due date used by the create tests
const FUTURE_DUE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()

// ── BUG-022: POST /assignments — estimatedMinutes type validation ──────────────

describe('POST /assignments — BUG-022: type validation', () => {
  it('returns 422 when estimatedMinutes is a string (not a number)', async () => {
    const res = await request(app)
      .post('/assignments')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ title: 'Algebra homework', dueDate: FUTURE_DUE, estimatedMinutes: 'abc' })

    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
  })

  it('returns 422 when estimatedMinutes is a non-integer float', async () => {
    const res = await request(app)
      .post('/assignments')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ title: 'Algebra homework', dueDate: FUTURE_DUE, estimatedMinutes: 30.5 })

    expect(res.status).toBe(422)
  })

  it('returns 422 when estimatedMinutes exceeds 1440 (24 hours)', async () => {
    const res = await request(app)
      .post('/assignments')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ title: 'Algebra homework', dueDate: FUTURE_DUE, estimatedMinutes: 9999 })

    expect(res.status).toBe(422)
  })

  it('returns 201 when estimatedMinutes is a valid integer', async () => {
    // The prisma mock returns a minimal assignment object
    ;(prisma.assignment.create as jest.Mock).mockResolvedValue({
      id: 1,
      title: 'Algebra homework',
      estimatedMinutes: 60,
      dueDate: new Date(FUTURE_DUE),
      completed: false,
    })
    ;(prisma.assignment.findFirst as jest.Mock).mockResolvedValue({
      id: 1,
      title: 'Algebra homework',
      estimatedMinutes: 60,
    })

    const res = await request(app)
      .post('/assignments')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ title: 'Algebra homework', dueDate: FUTURE_DUE, estimatedMinutes: 60 })

    expect(res.status).toBe(201)
  })

  it('returns 201 when estimatedMinutes is omitted (optional field)', async () => {
    ;(prisma.assignment.create as jest.Mock).mockResolvedValue({
      id: 2,
      title: 'History essay',
      estimatedMinutes: null,
      dueDate: new Date(FUTURE_DUE),
      completed: false,
    })

    const res = await request(app)
      .post('/assignments')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ title: 'History essay', dueDate: FUTURE_DUE })

    expect(res.status).toBe(201)
  })
})

// ── BUG-022: PATCH /assignments/:id/complete — huge id must return 422 ─────────

describe('PATCH /assignments/:id/complete — BUG-022: oversized id returns 422', () => {
  it('returns 422 for an id exceeding Postgres INT_MAX (would otherwise 500)', async () => {
    // 99999999999999999999 >> 2^31-1 → Zod .max(2147483647) rejects it
    const res = await request(app)
      .patch('/assignments/99999999999999999999/complete')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ completed: true })

    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
  })

  it('returns 404 for an in-range id that does not belong to the user', async () => {
    ;(prisma.assignment.updateMany as jest.Mock).mockResolvedValue({ count: 0 })

    const res = await request(app)
      .patch('/assignments/999999/complete')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ completed: true })

    expect(res.status).toBe(404)
  })
})
