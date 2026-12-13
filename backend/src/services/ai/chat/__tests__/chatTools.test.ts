// Unit tests for the AI chat tool infrastructure.
// Tests: dispatcher (allowlist, cap, timeouts, audit per call),
//        flag gating, age check, a couple of tool implementations,
//        and live-fetch dedupe + rate limit.

jest.mock('../../../../lib/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    profile: { findUnique: jest.fn() },
    assignment: { findMany: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    collegeListItem: { findMany: jest.fn() },
    collegeInsightsCache: { findMany: jest.fn() },
    counselorCourseRecommendation: { findMany: jest.fn() },
    counselorActionItem: { findMany: jest.fn() },
    complianceAuditLog: { create: jest.fn().mockResolvedValue({}) },
    schoolConnection: { findUnique: jest.fn(), update: jest.fn() },
  },
}))

jest.mock('../../../../lib/aiClient', () => ({
  createStudentDataCompletion: jest.fn(),
  streamStudentDataCompletion: jest.fn(),
}))

jest.mock('../../../../lib/sessionResolver', () => {
  const m: Record<string, jest.Mock> = {
    resolveSessionSilent: jest.fn(),
    autoReloginSilent: jest.fn(),
    toOrigin: jest.fn((url: string) => url),
  }
  // Tests set resolveSessionSilent; the detailed form follows it, or is set directly.
  m.resolveSessionDetailed = jest.fn(async (id: number) => {
    const entry = await m.resolveSessionSilent(id)
    return entry ? { entry, reason: 'ok' } : { entry: null, reason: 'unreachable' }
  })
  return m
})

jest.mock('../../../../integrations/grades/hacClient', () => ({
  loginHAC: jest.fn(),
  getGrades: jest.fn(),
  getTranscript: jest.fn(),
  getReportCard: jest.fn(),
  getProgressReport: jest.fn(),
  getAttendance: jest.fn(),
}))

jest.mock('../../../../integrations/grades/powerSchoolClient', () => ({
  loginPowerSchool: jest.fn(),
  getGrades: jest.fn(),
  getTranscript: jest.fn(),
}))

jest.mock('../../../../integrations/grades/credentialCrypto', () => ({
  decryptPassword: jest.fn(),
  encryptPassword: jest.fn(),
}))

jest.mock('../../../../integrations/grades/sessionStore', () => ({
  getSessionByUserId: jest.fn(),
  getSessionByToken: jest.fn(),
  restoreSessionFromCache: jest.fn(),
  wrapCachedSession: jest.fn(),
  unwrapCachedSession: jest.fn(),
}))

import { prisma } from '../../../../lib/prisma'
import { dispatchTool, dispatchToolBatch, TOOL_ALLOWLIST } from '../toolDispatcher'
import { getAssignmentsTool, getProfileTool, type ToolContext } from '../toolImplementations'
import { _resetRateBucketsForTest } from '../../../../lib/hacLiveFetch'

const mockPrisma = prisma as jest.Mocked<typeof prisma>

// A minimal valid ToolContext for most tests
const ctx: ToolContext = { userId: 42, isDemoAccount: false, ipAddress: '127.0.0.1' }
const demoCtx: ToolContext = { userId: 1, isDemoAccount: true, ipAddress: '127.0.0.1' }

// ── Allowlist tests ──────────────────────────────────────────────────────────

describe('TOOL_ALLOWLIST', () => {
  it('contains exactly 17 tools', () => {
    expect(TOOL_ALLOWLIST.size).toBe(17)
  })

  it('includes all expected tool names', () => {
    const expected = [
      'get_current_grades', 'get_grades_period', 'get_report_card',
      'get_progress_report', 'get_transcript', 'get_attendance', 'get_gpa',
      'get_assignments', 'get_profile', 'get_college_list',
      'get_college_insights', 'get_counselor_recommendations',
      'get_roadmap', 'get_app_guide',
    ]
    for (const name of expected) {
      expect(TOOL_ALLOWLIST.has(name)).toBe(true)
    }
  })

  it('rejects unknown tool names', () => {
    expect(TOOL_ALLOWLIST.has('execute_code')).toBe(false)
    expect(TOOL_ALLOWLIST.has('send_email')).toBe(false)
  })
})

// ── Dispatcher: allowlist gate ────────────────────────────────────────────────

describe('dispatchTool allowlist', () => {
  it('returns not_allowed for an unknown tool without calling any handler', async () => {
    const result = await dispatchTool({ tool: 'rm_rf_slash', argumentsJson: '{}', ctx })
    expect((result.result as { reason: string }).reason).toBe('not_allowed')
  })
})

// ── Dispatcher: 4-call cap ────────────────────────────────────────────────────

describe('dispatchToolBatch 4-call cap', () => {
  it('runs up to the cap and returns cap_exceeded for the rest', async () => {
    // Mock getAssignmentsTool's underlying Prisma call
    ;(mockPrisma.assignment.findMany as jest.Mock).mockResolvedValue([])

    const calls = Array.from({ length: 6 }, (_, i) => ({
      id: `call-${i}`,
      tool: 'get_assignments',
      argumentsJson: '{}',
    }))
    const remaining = { count: 3 }
    const results = await dispatchToolBatch(calls, ctx, remaining)

    expect(results).toHaveLength(6)
    // First 3 ran
    const ran = results.filter(r => (r.result as { reason?: string }).reason !== 'cap_exceeded')
    expect(ran).toHaveLength(3)
    // Last 3 were capped
    const capped = results.filter(r => (r.result as { reason?: string }).reason === 'cap_exceeded')
    expect(capped).toHaveLength(3)
    expect(remaining.count).toBe(0)
  })
})

// ── Dispatcher: audit log per call ───────────────────────────────────────────

describe('dispatchTool audit log', () => {
  beforeEach(() => {
    ;(mockPrisma.assignment.findMany as jest.Mock).mockResolvedValue([])
    ;(mockPrisma.complianceAuditLog.create as jest.Mock).mockResolvedValue({})
  })

  it('writes one audit log entry per executed tool call', async () => {
    ;(mockPrisma.complianceAuditLog.create as jest.Mock).mockClear()
    await dispatchTool({ tool: 'get_assignments', argumentsJson: '{}', ctx })
    expect(mockPrisma.complianceAuditLog.create).toHaveBeenCalledTimes(1)
    const call = (mockPrisma.complianceAuditLog.create as jest.Mock).mock.calls[0][0]
    expect(call.data.action).toBe('ai_chat_read')
    expect(call.data.userId).toBe(ctx.userId)
    // No PII fields
    expect(call.data).not.toHaveProperty('gradeValue')
    expect(call.data).not.toHaveProperty('name')
  })
})

// ── Dispatcher: timeout ───────────────────────────────────────────────────────

describe('dispatchTool timeout', () => {
  it('returns { available: false, reason: "timeout" } when the tool hangs beyond 2s', async () => {
    // Replace get_app_guide with a slow implementation by mocking prisma to hang
    // We test timeout behavior via a custom tool that never resolves.
    // Since get_app_guide is synchronous and fast, we test the timeout by
    // using jest fake timers on a slow tool (get_profile with a hanging DB).
    jest.useFakeTimers()
    ;(mockPrisma.profile.findUnique as jest.Mock).mockImplementation(
      () => new Promise(() => {}) // never resolves
    )
    const promise = dispatchTool({ tool: 'get_profile', argumentsJson: '{}', ctx })
    jest.advanceTimersByTime(2001)
    const { result } = await promise
    expect((result as { available: boolean; reason: string }).available).toBe(false)
    expect((result as { available: boolean; reason: string }).reason).toBe('timeout')
    jest.useRealTimers()
  })
})

// ── get_assignments: demo account path ───────────────────────────────────────

describe('getAssignmentsTool', () => {
  it('filters to SEED assignments for demo account', async () => {
    ;(mockPrisma.assignment.findMany as jest.Mock).mockResolvedValue([
      { title: 'Demo HW', subject: 'Math', dueDate: new Date('2026-01-15') },
    ])
    const result = await getAssignmentsTool(demoCtx) as { upcoming: Array<{ title: string }> }
    expect(result.upcoming).toHaveLength(1)
    // Verify the query included isDemoAccount filter (inspect mock call)
    const query = (mockPrisma.assignment.findMany as jest.Mock).mock.calls[0][0]
    const orClause = query.where.OR
    expect(orClause).toBeDefined()
    // The demo clause restricts to SEED source
    const demoClause = orClause.find((c: Record<string, unknown>) => c['source'] === 'SEED')
    expect(demoClause).toBeDefined()
  })

  it('returns fetch_error on DB exception', async () => {
    ;(mockPrisma.assignment.findMany as jest.Mock).mockRejectedValue(new Error('DB down'))
    const result = await getAssignmentsTool(ctx) as { available: boolean; reason: string }
    expect(result.available).toBe(false)
    expect(result.reason).toBe('fetch_error')
  })
})

// ── get_profile: no-connection path ──────────────────────────────────────────

describe('getProfileTool', () => {
  it('returns no_profile when profile row is missing', async () => {
    ;(mockPrisma.profile.findUnique as jest.Mock).mockResolvedValue(null)
    const result = await getProfileTool(ctx) as { available: boolean; reason: string }
    expect(result.available).toBe(false)
    expect(result.reason).toBe('no_profile')
  })

  it('returns profile data when row exists', async () => {
    ;(mockPrisma.profile.findUnique as jest.Mock).mockResolvedValue({
      gradeLevel: 11,
      graduationYear: 2026,
      satScore: 1400,
      actScore: 32,
      futureDecision: 'Four-year college',
    })
    const result = await getProfileTool(ctx) as Record<string, unknown>
    expect(result['gradeLevel']).toBe(11)
    expect(result['satScore']).toBe(1400)
  })
})

// ── Live-fetch rate limit ─────────────────────────────────────────────────────

describe('hacLiveFetch rate limit', () => {
  beforeEach(() => {
    _resetRateBucketsForTest()
  })

  it('allows up to 5 fetches per 60s, blocks the 6th', async () => {
    // Dynamically require to avoid top-level import issues with mock state
    const { liveFetch } = await import('../../../../lib/hacLiveFetch')
    const { resolveSessionSilent } = await import('../../../../lib/sessionResolver')

    ;(resolveSessionSilent as jest.Mock).mockResolvedValue({
      token: 'tok',
      session: { systemType: 'HAC', baseUrl: 'https://example.com/', userId: 99, expiresAt: Date.now() + 60000, sessionData: '', createdAt: Date.now() },
    })
    ;(mockPrisma.schoolConnection.update as jest.Mock).mockResolvedValue({})

    const fastFetch = jest.fn().mockResolvedValue({ data: 'x' })
    for (let i = 0; i < 5; i++) {
      const r = await liveFetch(99, `key${i}`, 60000, fastFetch)
      expect(r.ok).toBe(true)
    }
    // 6th fetch: rate limited
    const r6 = await liveFetch(99, 'key6', 60000, fastFetch)
    expect(r6.ok).toBe(false)
    if (!r6.ok) expect(r6.reason).toBe('rate_limited')
  })

  it('returns unsupported for non-HAC portals without consuming a rate-limit slot', async () => {
    const { liveFetch } = await import('../../../../lib/hacLiveFetch')
    const { resolveSessionSilent } = await import('../../../../lib/sessionResolver')

    ;(resolveSessionSilent as jest.Mock).mockResolvedValue({
      token: 'tok',
      session: { systemType: 'PowerSchool', baseUrl: 'https://ps.example.com/', userId: 55, expiresAt: Date.now() + 60000, sessionData: '', createdAt: Date.now() },
    })

    const fastFetch = jest.fn().mockResolvedValue({ data: 'x' })

    // 5 unsupported calls must NOT consume rate-limit slots, so a real HAC
    // fetch (once system type changes) should still pass.
    for (let i = 0; i < 5; i++) {
      const r = await liveFetch(55, `pskey${i}`, 60000, fastFetch, 'HAC')
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.reason).toBe('unsupported')
    }

    // Now simulate the portal switching to HAC and verify no rate limit hit
    ;(resolveSessionSilent as jest.Mock).mockResolvedValue({
      token: 'tok2',
      session: { systemType: 'HAC', baseUrl: 'https://hac.example.com/', userId: 55, expiresAt: Date.now() + 60000, sessionData: '', createdAt: Date.now() },
    })
    ;(mockPrisma.schoolConnection.update as jest.Mock).mockResolvedValue({})
    const r = await liveFetch(55, 'hackey', 60000, fastFetch, 'HAC')
    expect(r.ok).toBe(true)
  })
})

// ── Live-fetch in-flight dedupe ───────────────────────────────────────────────

describe('hacLiveFetch in-flight dedupe', () => {
  beforeEach(() => {
    _resetRateBucketsForTest()
  })

  it('only calls the fetch function once and does not consume a rate-limit slot for the dedup hit', async () => {
    const { liveFetch } = await import('../../../../lib/hacLiveFetch')
    const { resolveSessionSilent } = await import('../../../../lib/sessionResolver')

    ;(resolveSessionSilent as jest.Mock).mockResolvedValue({
      token: 'tok',
      session: { systemType: 'HAC', baseUrl: 'https://example.com/', userId: 77, expiresAt: Date.now() + 60000, sessionData: '', createdAt: Date.now() },
    })
    ;(mockPrisma.schoolConnection.update as jest.Mock).mockResolvedValue({})

    let resolveSlowFetch!: (v: unknown) => void
    const slowFetchPromise = new Promise<unknown>(res => { resolveSlowFetch = res })
    const mockFn = jest.fn().mockReturnValue(slowFetchPromise)

    // Start two concurrent fetches for the same key
    const p1 = liveFetch(77, 'shared-key', 60000, mockFn)
    const p2 = liveFetch(77, 'shared-key', 60000, mockFn)

    resolveSlowFetch({ result: 'data' })
    const [r1, r2] = await Promise.all([p1, p2])

    // Both should succeed
    expect(r1.ok).toBe(true)
    // The fetch function was only called once (dedupe: p2 awaited p1's promise)
    expect(mockFn).toHaveBeenCalledTimes(1)
    // r2 reuses r1's result
    if (r2.ok) expect(r2.data).toEqual(r1.ok ? r1.data : undefined)

    // Verify the dedup hit refunded its rate-limit slot: only 1 real slot was
    // consumed (by p1), leaving 4 remaining before the per-user limit is hit.
    for (let i = 0; i < 4; i++) {
      const r = await liveFetch(77, `unique${i}`, 60000, mockFn)
      expect(r.ok).toBe(true)
    }
    // 6th unique fetch (5 real + 1 dedup-refunded = only 5 counted) should be blocked
    const rLimited = await liveFetch(77, 'over-limit', 60000, mockFn)
    expect(rLimited.ok).toBe(false)
    if (!rLimited.ok) expect(rLimited.reason).toBe('rate_limited')
  })
})

// ── get_grades_period: period validation ─────────────────────────────────────

describe('getGradesPeriod period validation', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('returns period_not_found with availablePeriods when the period is unknown', async () => {
    // Simulate cached classwork:__default__ with known periods
    ;(mockPrisma.schoolConnection.findUnique as jest.Mock).mockResolvedValue({
      hacDataCache: {
        'classwork:__default__': {
          data: {
            classes: [],
            availablePeriods: ['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks'],
            currentPeriod: '3rd Six Weeks',
          },
          cachedAt: Date.now(),
        },
      },
    })

    const { getGradesPeriod } = await import('../toolImplementations')
    const result = await getGradesPeriod(ctx, 'last six weeks') as {
      available: boolean
      reason: string
      availablePeriods: string[]
    }

    expect(result.available).toBe(false)
    expect(result.reason).toBe('period_not_found')
    expect(result.availablePeriods).toEqual(['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks'])
  })

  it('proceeds to cache lookup when the period matches an available period exactly', async () => {
    // Simulate cache with the period data already present
    ;(mockPrisma.schoolConnection.findUnique as jest.Mock).mockResolvedValue({
      hacDataCache: {
        'classwork:__default__': {
          data: {
            classes: [{ name: 'Math', categoryWeights: { Daily: 0.4 } }],
            availablePeriods: ['1st Six Weeks', '2nd Six Weeks'],
            currentPeriod: '2nd Six Weeks',
          },
          cachedAt: Date.now(),
        },
        'classwork:1st Six Weeks': {
          data: {
            classes: [{ name: 'Math', average: '90', categoryWeights: { Daily: 0.4 } }],
            availablePeriods: ['1st Six Weeks', '2nd Six Weeks'],
            currentPeriod: '1st Six Weeks',
          },
          cachedAt: Date.now(),
        },
      },
    })

    const { getGradesPeriod } = await import('../toolImplementations')
    const result = await getGradesPeriod(ctx, '1st Six Weeks') as {
      classes: unknown[]
    }

    // Should return the cached data (not an unavailable result)
    expect(result).toHaveProperty('classes')
  })

  it('proceeds to live fetch when no availablePeriods are cached yet', async () => {
    // No default cache entry — cannot validate periods yet
    ;(mockPrisma.schoolConnection.findUnique as jest.Mock).mockResolvedValue({
      hacDataCache: {},
    })

    // Mock liveGrades returning unsupported so we can verify it was attempted
    const { resolveSessionSilent } = await import('../../../../lib/sessionResolver')
    ;(resolveSessionSilent as jest.Mock).mockResolvedValue({
      token: 'tok',
      session: { systemType: 'PowerSchool', baseUrl: 'https://ps.example.com/', userId: 42, expiresAt: Date.now() + 60000, sessionData: '', createdAt: Date.now() },
    })

    const { getGradesPeriod } = await import('../toolImplementations')
    _resetRateBucketsForTest()
    const result = await getGradesPeriod(ctx, 'some period') as { available: boolean; reason: string }

    // Should attempt live fetch (and get unsupported since portal is PowerSchool)
    expect(result.available).toBe(false)
    expect(result.reason).toBe('unsupported')
  })

  it('matches period names case-insensitively and passes canonical spelling to liveGrades', async () => {
    // The model often sends "1st six weeks" (all lower) or "1ST SIX WEEKS" —
    // we should map those to the exact HAC spelling "1st Six Weeks".
    ;(mockPrisma.schoolConnection.findUnique as jest.Mock).mockResolvedValue({
      hacDataCache: {
        'classwork:__default__': {
          data: {
            classes: [],
            availablePeriods: ['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks'],
            currentPeriod: '3rd Six Weeks',
          },
          cachedAt: Date.now(),
        },
        // The cache entry for the canonical name should be served back
        'classwork:1st Six Weeks': {
          data: {
            classes: [{ name: 'Math', average: '88', categoryWeights: { Daily: 0.4 } }],
            availablePeriods: ['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks'],
            currentPeriod: '1st Six Weeks',
          },
          cachedAt: Date.now(),
        },
      },
    })

    const { getGradesPeriod } = await import('../toolImplementations')
    // Try a variety of casings — all should resolve to the cached canonical entry
    for (const variant of ['1st six weeks', '1ST SIX WEEKS', '  1st Six Weeks  ']) {
      const result = await getGradesPeriod(ctx, variant) as { classes: unknown[] }
      expect(result).toHaveProperty('classes')
      expect((result as { available?: boolean }).available).not.toBe(false)
    }
  })
})

// ── liveGrades / liveReportCard: post-fetch period validation ─────────────────

describe('liveGrades post-fetch period mismatch guard', () => {
  const HAC_SESSION = {
    token: 'tok',
    session: { systemType: 'HAC', baseUrl: 'https://hac.example.com/', userId: 50, expiresAt: Date.now() + 60000, sessionData: '', createdAt: Date.now() },
  }

  beforeEach(() => {
    _resetRateBucketsForTest()
    jest.clearAllMocks()
  })

  it('returns period_not_found (with availablePeriods) when HAC silently returns a different period', async () => {
    const { liveGrades } = await import('../../../../lib/hacLiveFetch')
    const { resolveSessionSilent } = await import('../../../../lib/sessionResolver')
    const { getGrades } = await import('../../../../integrations/grades/hacClient')

    ;(resolveSessionSilent as jest.Mock).mockResolvedValue(HAC_SESSION)
    // HAC received "1st Six Weeks" but returned the current period "3rd Six Weeks"
    ;(getGrades as jest.Mock).mockResolvedValue({
      classes: [{ name: 'Math', average: '90' }],
      availablePeriods: ['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks'],
      currentPeriod: '3rd Six Weeks',  // wrong — not what we requested
    })
    // No default cache to provide knownPeriods (validation is skipped pre-fetch)
    ;(mockPrisma.schoolConnection.findUnique as jest.Mock).mockResolvedValue({ hacDataCache: {} })
    ;(mockPrisma.schoolConnection.update as jest.Mock).mockResolvedValue({})

    const result = await liveGrades(50, '1st Six Weeks') as { ok: boolean; reason?: string; availablePeriods?: string[] }

    expect(result.ok).toBe(false)
    expect(result.reason).toBe('period_not_found')
    expect(result.availablePeriods).toEqual(['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks'])
    // Cache must NOT have been written with wrong-period data
    expect(mockPrisma.schoolConnection.update).not.toHaveBeenCalled()
  })

  it('returns ok with data and writes cache when HAC returns the correct period', async () => {
    const { liveGrades } = await import('../../../../lib/hacLiveFetch')
    const { resolveSessionSilent } = await import('../../../../lib/sessionResolver')
    const { getGrades } = await import('../../../../integrations/grades/hacClient')

    ;(resolveSessionSilent as jest.Mock).mockResolvedValue(HAC_SESSION)
    ;(getGrades as jest.Mock).mockResolvedValue({
      classes: [{ name: 'Math', average: '88', categoryWeights: { Daily: 0.4 } }],
      availablePeriods: ['1st Six Weeks', '2nd Six Weeks'],
      currentPeriod: '1st Six Weeks',  // correct
    })
    ;(mockPrisma.schoolConnection.findUnique as jest.Mock).mockResolvedValue({ hacDataCache: {} })
    ;(mockPrisma.schoolConnection.update as jest.Mock).mockResolvedValue({})

    const result = await liveGrades(50, '1st Six Weeks') as { ok: boolean; data?: unknown }

    expect(result.ok).toBe(true)
    // Cache write should have been triggered (fire-and-forget)
    // Give the void promise one tick to run
    await new Promise(r => setTimeout(r, 0))
    expect(mockPrisma.schoolConnection.update).toHaveBeenCalled()
  })
})

// ── findCanonicalPeriod ───────────────────────────────────────────────────────

describe('findCanonicalPeriod', () => {
  it('returns canonical spelling for case-insensitive matches', async () => {
    const { findCanonicalPeriod: fcp } = await import('../../../../lib/hacLiveFetch')
    const periods = ['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks']
    expect(fcp('1st six weeks', periods)).toBe('1st Six Weeks')
    expect(fcp('1ST SIX WEEKS', periods)).toBe('1st Six Weeks')
    expect(fcp('  2nd Six Weeks  ', periods)).toBe('2nd Six Weeks')
  })

  it('returns null when no match', async () => {
    const { findCanonicalPeriod: fcp } = await import('../../../../lib/hacLiveFetch')
    expect(fcp('last six weeks', ['1st Six Weeks', '2nd Six Weeks'])).toBeNull()
    expect(fcp('', ['1st Six Weeks'])).toBeNull()
  })
})

// ── Portal failure reasons (only a real failure means "reconnect") ──────────

describe('hacLiveFetch portal failure reasons', () => {
  beforeEach(() => { _resetRateBucketsForTest() })

  it.each([
    ['no_credentials', 'portal_not_connected'],
    ['auth_failed', 'portal_login_rejected'],
    ['unreachable', 'portal_unreachable'],
  ])('maps %s to %s', async (why, expected) => {
    const { liveFetch } = await import('../../../../lib/hacLiveFetch')
    const { resolveSessionDetailed } = await import('../../../../lib/sessionResolver')
    ;(resolveSessionDetailed as jest.Mock).mockResolvedValueOnce({ entry: null, reason: why })
    const r = await liveFetch(123, 'k', 60000, jest.fn())
    expect(r).toEqual({ ok: false, reason: expected })
  })
})
