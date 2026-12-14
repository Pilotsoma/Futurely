// The school site (myfuturely.app) is served by the same Express app as
// myfuturely.ai. These tests check the AI and integration endpoints refuse
// requests on the school host, before any auth, AI or integration code runs, and
// are unchanged on the full site. See lib/siteMode.ts and middleware/blockInSchoolMode.ts.

jest.mock('../../lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    complianceAuditLog: { create: jest.fn().mockResolvedValue({}) },
    refreshToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    passwordResetToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    emailOTP: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $queryRaw: jest.fn().mockResolvedValue([]),
  },
}))

jest.mock('../../lib/aiClient', () => ({
  createChatCompletion: jest.fn(),
  createStudentDataCompletion: jest.fn(),
  streamStudentDataCompletion: jest.fn(),
  createTieredChatCompletion: jest.fn(),
  resolveTierForScore: jest.fn().mockReturnValue(undefined),
  getAiClient: jest.fn(),
  getAiModel: jest.fn().mockReturnValue('test-model'),
}))

jest.mock('../../lib/auditLog', () => ({
  writeAuditLog: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('../../services/roadmap/roadmapCore.service', () => ({
  gatherRoadmapCore: jest.fn(),
}))

jest.mock('../../services/ai/roadmapInsights', () => ({
  generatePersonalizedMilestones: jest.fn(),
  buildFallbackMilestones: jest.fn(),
}))

import request from 'supertest'
import jwt from 'jsonwebtoken'
import { AccountStatus } from '@prisma/client'
import app from '../../app'
import { prisma } from '../../lib/prisma'
import { gatherRoadmapCore } from '../../services/roadmap/roadmapCore.service'
import { buildFallbackMilestones, generatePersonalizedMilestones } from '../../services/ai/roadmapInsights'

const TEST_JWT_SECRET = 'test-secret-for-school-mode-suite'
const TEST_USER_ID = 42

const FAKE_CONSENTED_USER = {
  id: TEST_USER_ID,
  name: 'Test Student',
  role: 'STUDENT',
  tosAcceptedAt: new Date('2024-01-01'),
  privacyAcceptedAt: new Date('2024-01-01'),
  ageConfirmedAt: new Date('2024-01-01'),
  accountStatus: AccountStatus.ACTIVE,
  bannedUntilDate: null,
}

function authHeader(): string {
  return `Bearer ${jwt.sign({ sub: TEST_USER_ID }, TEST_JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })}`
}

beforeAll(() => { process.env.JWT_SECRET = TEST_JWT_SECRET })
afterAll(() => { delete process.env.JWT_SECRET })

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(prisma.user.findUnique).mockResolvedValue(FAKE_CONSENTED_USER as never)
})

const AI_ENDPOINTS: Array<[method: 'get' | 'post' | 'put', path: string]> = [
  ['post', '/ai/chat'],
  ['post', '/ai/chat/stream'],
  ['get', '/ai/study-plan'],
  ['get', '/ai/sessions'],
  ['put', '/ai/feedback'],
  ['post', '/ai/agent/session'],
  ['get', '/ai/agent/sessions'],
  ['get', '/colleges/123/insights'],
  ['post', '/parent/students/7/chat'],
]

// Integration endpoints: the school portal (Home Access Center, PowerSchool,
// ClassLink), Canvas and auto-sync. The school site connects to none of them;
// students type in their own GPA, SAT and tasks there instead.
const INTEGRATION_ENDPOINTS: Array<[method: 'get' | 'post' | 'delete', path: string]> = [
  ['get', '/integrations/grades/status'],
  ['get', '/integrations/grades/current'],
  ['get', '/integrations/grades/gpa'],
  ['post', '/integrations/grades/hac/login'],
  ['post', '/integrations/grades/powerschool/login'],
  ['post', '/integrations/grades/sync-profile'],
  ['delete', '/integrations/grades/session'],
  ['get', '/integrations/classlink/districts'],
  ['post', '/integrations/classlink/connect'],
  ['get', '/integrations/canvas/status'],
  ['post', '/integrations/canvas/connect'],
  ['post', '/integrations/canvas/sync'],
  ['get', '/integrations/canvas/dashboard'],
  ['delete', '/integrations/canvas/disconnect'],
  ['post', '/integrations/auto-sync'],
  ['post', '/parent/link-student'],
]

describe('school site (myfuturely.app)', () => {
  it.each(INTEGRATION_ENDPOINTS)('refuses integration endpoint %s %s with 403, even when signed in', async (method, path) => {
    const res = await request(app)[method](path)
      .set('Host', 'myfuturely.app')
      .set('Authorization', authHeader())
      .send({})
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('NOT_AVAILABLE_ON_SCHOOL_SITE')
  })

  it.each(AI_ENDPOINTS)('refuses %s %s with 403, even when signed in', async (method, path) => {
    const res = await request(app)[method](path)
      .set('Host', 'myfuturely.app')
      .set('Authorization', authHeader())
      .send({})
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('NOT_AVAILABLE_ON_SCHOOL_SITE')
    expect(JSON.stringify(res.body)).not.toMatch(/\bAI\b/)
  })

  it('refuses when only X-Forwarded-Host names the school site (local /api rewrite)', async () => {
    const res = await request(app).get('/ai/sessions')
      .set('Host', 'localhost:3001')
      .set('X-Forwarded-Host', 'school.localhost:3000')
    expect(res.status).toBe(403)
  })

  it('serves the standard roadmap goals without an LLM call', async () => {
    jest.mocked(gatherRoadmapCore).mockResolvedValue({ gradeLevel: 10 } as never)
    jest.mocked(buildFallbackMilestones).mockReturnValue([{ grade: 9, label: 'Standard', done: true }] as never)

    const res = await request(app).get('/roadmap/insights')
      .set('Host', 'myfuturely.app')
      .set('Authorization', authHeader())

    expect(res.status).toBe(200)
    expect(res.body.data.milestones).toEqual([{ grade: 9, label: 'Standard', done: true }])
    expect(generatePersonalizedMilestones).not.toHaveBeenCalled()
  })

  it('allows CORS preflight from the school origin', async () => {
    const res = await request(app).options('/auth/login')
      .set('Origin', 'https://myfuturely.app')
      .set('Access-Control-Request-Method', 'POST')
    expect(res.status).toBe(204)
    expect(res.headers['access-control-allow-origin']).toBe('https://myfuturely.app')
  })
})

describe('full site (myfuturely.ai) is unchanged', () => {
  it.each(INTEGRATION_ENDPOINTS)('does not school-block integration endpoint %s %s (unauthenticated → 401)', async (method, path) => {
    const res = await request(app)[method](path).set('Host', 'myfuturely.ai').send({})
    expect(res.status).toBe(401)
  })

  it.each(AI_ENDPOINTS)('does not school-block %s %s (unauthenticated → 401)', async (method, path) => {
    const res = await request(app)[method](path).set('Host', 'myfuturely.ai').send({})
    expect(res.status).toBe(401)
  })

  it('still personalizes roadmap goals', async () => {
    jest.mocked(gatherRoadmapCore).mockResolvedValue({ gradeLevel: 10 } as never)
    jest.mocked(generatePersonalizedMilestones).mockResolvedValue([{ grade: 9, label: 'Personal', done: true }] as never)

    const res = await request(app).get('/roadmap/insights')
      .set('Host', 'myfuturely.ai')
      .set('Authorization', authHeader())

    expect(res.status).toBe(200)
    expect(res.body.data.milestones).toEqual([{ grade: 9, label: 'Personal', done: true }])
    expect(buildFallbackMilestones).not.toHaveBeenCalled()
  })
})
