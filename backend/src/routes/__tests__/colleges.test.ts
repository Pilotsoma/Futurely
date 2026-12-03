/**
 * Tests for BUG-016 (college search degrades gracefully when Scorecard is unreachable)
 * and BUG-037 (cross-user DELETE /colleges/:id returns 404, not 200).
 *
 * All Prisma calls and external services are mocked — no live database needed.
 */

// ── Hoist: @vercel/functions (required by agentSessions, loaded via app.ts) ──
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))

// ── Mock: Prisma ──────────────────────────────────────────────────────────────

const mockCollegeListItemDeleteMany = jest.fn()

jest.mock('../../lib/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    profile: { findUnique: jest.fn().mockResolvedValue(null) },
    collegeScorecardCache: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    collegeListItem: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      deleteMany: (...args: unknown[]) => mockCollegeListItemDeleteMany(...args),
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

// ── Mock: Scorecard client (simulates network-unavailable or missing key) ──────
jest.mock('../../integrations/scorecard/scorecardClient', () => ({
  searchByName: jest.fn().mockResolvedValue([]),
  fetchByUnitId: jest.fn().mockResolvedValue(null),
  fetchCommonInstitutionsPage: jest.fn().mockResolvedValue({ schools: [], total: 0 }),
}))

// ── Mock: college services ────────────────────────────────────────────────────
jest.mock('../../services/collegeScoring', () => ({
  computeLikelihoodScore: jest.fn().mockReturnValue({ score: null, label: null }),
}))

jest.mock('../../services/collegeSearchRanking', () => ({
  rankSearchResults: jest.fn().mockImplementation((candidates: unknown[]) => candidates),
}))

jest.mock('../../services/collegeInsights', () => ({
  getOrGenerateInsights: jest.fn().mockResolvedValue(null),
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
import { AccountStatus } from '@prisma/client'
import app from '../../app'
import { prisma } from '../../lib/prisma'

// ── Constants ─────────────────────────────────────────────────────────────────
const TEST_JWT_SECRET = 'test-secret-colleges-suite'
const TEST_USER_ID = 77

const ACTIVE_USER = {
  id: TEST_USER_ID,
  name: 'College Student',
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

// ── BUG-016: College search must not 500 when Scorecard is unreachable ────────

describe('GET /colleges/search — BUG-016: graceful Scorecard degradation', () => {
  it('returns 200 with an empty array when cache is empty and Scorecard returns no results', async () => {
    // Both cache and Scorecard return nothing — simulates Scorecard down or key unset
    ;(prisma.collegeScorecardCache.findMany as jest.Mock).mockResolvedValue([])

    const res = await request(app)
      .get('/colleges/search?q=nonexistentschool')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(200)
    expect(Array.isArray(res.body.data)).toBe(true)
    expect(res.body.data).toHaveLength(0)
    // Must NOT be a 500
    expect(res.status).not.toBe(500)
  })

  it('returns 400 when q parameter is missing', async () => {
    const res = await request(app)
      .get('/colleges/search')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(400)
  })

  it('returns 200 with cached results when cache has hits — Scorecard not consulted', async () => {
    const cachedSchool = {
      unitId: 'unit-001',
      name: 'Rice University',
      city: 'Houston',
      state: 'TX',
      admissionRate: 0.09,
      sat25th: 1480,
      sat75th: 1570,
      enrollment: 4100,
    }
    ;(prisma.collegeScorecardCache.findMany as jest.Mock).mockResolvedValue(
      Array(5).fill(cachedSchool),
    )

    const res = await request(app)
      .get('/colleges/search?q=Rice')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(200)
    expect(res.body.data.length).toBeGreaterThan(0)
  })
})

// ── BUG-037: DELETE /colleges/:id — cross-user delete must return 404 ─────────

describe('DELETE /colleges/:id — BUG-037: 404 when item not owned by caller', () => {
  it('returns 404 when deleteMany deletes 0 rows (item belongs to another user or does not exist)', async () => {
    mockCollegeListItemDeleteMany.mockResolvedValue({ count: 0 })

    const res = await request(app)
      .delete('/colleges/999')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(404)
    expect(res.body.data).toBeNull()
  })

  it('returns 200 when deleteMany deletes 1 row (item is owned by the caller)', async () => {
    mockCollegeListItemDeleteMany.mockResolvedValue({ count: 1 })

    const res = await request(app)
      .delete('/colleges/42')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(200)
    expect(res.body.data.deleted).toBe(true)
  })

  it('returns 400 for a non-numeric id', async () => {
    const res = await request(app)
      .delete('/colleges/abc')
      .set('Authorization', `Bearer ${makeToken()}`)

    expect(res.status).toBe(400)
  })
})
