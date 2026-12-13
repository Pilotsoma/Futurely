import request from 'supertest'
import { isDeployedEnvironment, resolveDevAuthBypass } from '../devAuthBypass'

describe('resolveDevAuthBypass', () => {
  it('is off when the flag is unset or not exactly "true"', () => {
    expect(resolveDevAuthBypass({})).toBe(false)
    expect(resolveDevAuthBypass({ ENABLE_DEV_INTEGRATION_AUTH_BYPASS: 'false' })).toBe(false)
    expect(resolveDevAuthBypass({ ENABLE_DEV_INTEGRATION_AUTH_BYPASS: '1' })).toBe(false)
  })

  it('is on locally (NODE_ENV development or unset, not on Vercel)', () => {
    const warn = jest.fn()
    expect(resolveDevAuthBypass({ ENABLE_DEV_INTEGRATION_AUTH_BYPASS: 'true', NODE_ENV: 'development' }, warn)).toBe(true)
    expect(resolveDevAuthBypass({ ENABLE_DEV_INTEGRATION_AUTH_BYPASS: 'true' }, warn)).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([
    ['NODE_ENV=production', { NODE_ENV: 'production' }],
    ['Vercel production with NODE_ENV unset', { VERCEL_ENV: 'production' }],
    ['Vercel preview with NODE_ENV=development', { VERCEL_ENV: 'preview', NODE_ENV: 'development' }],
  ])('is ignored, with a warning, on a deployed server: %s', (_label, env) => {
    const warn = jest.fn()
    expect(resolveDevAuthBypass({ ENABLE_DEV_INTEGRATION_AUTH_BYPASS: 'true', ...env }, warn)).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toMatch(/ignored on a deployed server/)
  })

  it('treats a local Vercel dev run (VERCEL_ENV=development) as not deployed', () => {
    expect(isDeployedEnvironment({ VERCEL_ENV: 'development' })).toBe(false)
  })
})

// The real app, booted as production with the flag on: a request with no
// login must be refused, not run as user 1.
describe('app with ENABLE_DEV_INTEGRATION_AUTH_BYPASS=true in production', () => {
  const saved = { ...process.env }
  afterEach(() => {
    process.env = { ...saved }
    jest.resetModules()
  })

  it('still requires authentication on protected routes and logs the warning', async () => {
    process.env.ENABLE_DEV_INTEGRATION_AUTH_BYPASS = 'true'
    process.env.NODE_ENV = 'production'
    process.env.JWT_SECRET = 'test-secret'
    process.env.ALLOWED_ORIGINS = 'https://example.test'
    process.env.CREDENTIAL_ENCRYPTION_KEY = 'a'.repeat(64) // app.ts exits in production without one

    const findUnique = jest.fn().mockResolvedValue({
      id: 1, tosAcceptedAt: new Date(), privacyAcceptedAt: new Date(), ageConfirmedAt: new Date(),
      accountStatus: 'ACTIVE', bannedUntilDate: null,
    })
    const warn = jest.fn()
    jest.doMock('../prisma', () => ({
      prisma: {
        user: { findUnique, updateMany: jest.fn() },
        aiChatSession: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        $queryRaw: jest.fn().mockResolvedValue([]),
        $disconnect: jest.fn(),
      },
    }))
    jest.doMock('../../common/logger', () => ({ logger: { info: jest.fn(), warn, error: jest.fn(), debug: jest.fn() } }))
    const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never)

    const app = (await import('../../app')).default
    const res = await request(app).get('/ai/sessions')

    expect(res.status).toBe(401)
    expect(findUnique).not.toHaveBeenCalled()
    expect(exit).not.toHaveBeenCalled()
    expect(warn.mock.calls.some(c => /ENABLE_DEV_INTEGRATION_AUTH_BYPASS=true is ignored/.test(String(c[0])))).toBe(true)
    exit.mockRestore()
  })
})
