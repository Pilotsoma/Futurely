// ClassLink login: how the login page is read, and what a student sees when we
// can't drive it. Regression for PAUSD (Palo Alto USD), whose students were told
// "Incorrect username or password" no matter what they typed, because
// launchpad.classlink.com/<tenant> now redirects to a JavaScript-rendered page
// (login.classlink.com/my/<tenant>) with no HTML form, and the client fell back
// to POSTing the password to a dead launchpad URL.
//
// No network: HTTP is mocked and every fixture below is synthetic.

const httpGet = jest.fn()
const httpPost = jest.fn()
jest.mock('axios', () => ({
  __esModule: true,
  default: { create: () => ({ get: httpGet, post: httpPost }) },
}))
jest.mock('axios-cookiejar-support', () => ({ wrapper: (x: unknown) => x }))

const schoolConnection = { upsert: jest.fn(), findFirst: jest.fn() }
jest.mock('../../../lib/prisma', () => ({ prisma: { schoolConnection } }))
jest.mock('../../../middleware/blockDemoAccount', () => ({
  blockDemoAccount: (_req: unknown, _res: unknown, next: () => void) => next(),
}))
const writeAuditLog = jest.fn()
jest.mock('../../../lib/auditLog', () => ({ writeAuditLog: (...a: unknown[]) => writeAuditLog(...a) }))
const runBackgroundSync = jest.fn(() => Promise.resolve())
jest.mock('../../grades/gradesRouter', () => ({ runBackgroundSync: (...a: unknown[]) => runBackgroundSync(...(a as [])) }))
jest.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => p }))
jest.mock('../../grades/credentialCrypto', () => ({ encryptPassword: () => 'enc', decryptPassword: () => 'pw' }))
const loginInfiniteCampus = jest.fn()
jest.mock('../../infiniteCampus/icClient', () => ({ loginInfiniteCampus: (...a: unknown[]) => loginInfiniteCampus(...a) }))

import express from 'express'
import request from 'supertest'
import { planClasslinkLogin, loginClasslink, clearClasslinkSession } from '../classlinkClient'
import classlinkRouter from '../classlinkRouter'
import { getDistrict } from '../districtConfig'
import { ClasslinkLoginError, IcSsoError } from '../../infiniteCampus/classlinkSso'

// Shape of login.classlink.com/my/pausd as served (Angular shell, no <form>).
const SPA_LOGIN_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>Login</title><meta name="Description" content="Login with ClassLink"></head>
<body><app-root></app-root>
<script src="runtime.js"></script><script src="polyfills.js"></script><script src="main.js"></script>
</body></html>`

// A form whose inputs carry ids only — submitted by JavaScript, not by a post.
const JS_DRIVEN_FORM_HTML = `<html><body><form>
<input type="text" id="username"><input type="password" id="password">
<button type="submit">Sign In</button></form></body></html>`

const CLASSIC_FORM_HTML = `<html><body>
<form id="search" action="/search"><input type="text" name="q"></form>
<form method="post" action="/idp/login?tenant=example">
  <input type="hidden" name="csrf" value="tok-123">
  <input type="hidden" name="state" value="st-9">
  <input type="text" name="username"><input type="password" name="password">
</form></body></html>`

const PAUSD_LANDING = 'https://login.classlink.com/my/pausd'

describe('planClasslinkLogin', () => {
  it('reports the JavaScript-rendered ClassLink login page as unsupported', () => {
    const plan = planClasslinkLogin(SPA_LOGIN_HTML, PAUSD_LANDING)
    expect(plan.kind).toBe('unsupported')
    if (plan.kind === 'unsupported') expect(plan.reason).toMatch(/no HTML login form/)
  })

  it('reports a form with unnamed, JavaScript-driven inputs as unsupported', () => {
    const plan = planClasslinkLogin(JS_DRIVEN_FORM_HTML, PAUSD_LANDING)
    expect(plan.kind).toBe('unsupported')
  })

  it('reports a password form with no action as unsupported instead of guessing a URL', () => {
    const html = '<form><input name="username"><input type="password" name="password"></form>'
    expect(planClasslinkLogin(html, PAUSD_LANDING)).toEqual({ kind: 'unsupported', reason: 'login form has no action URL' })
  })

  it('picks the form with the password field, resolves its action, and keeps hidden fields', () => {
    const plan = planClasslinkLogin(CLASSIC_FORM_HTML, 'https://launchpad.classlink.com/example')
    expect(plan.kind).toBe('form')
    if (plan.kind !== 'form') return
    expect(plan.postUrl).toBe('https://launchpad.classlink.com/idp/login?tenant=example')
    expect(plan.usernameField).toBe('username')
    expect(plan.passwordField).toBe('password')
    expect(plan.fields.get('csrf')).toBe('tok-123')
    expect(plan.fields.get('state')).toBe('st-9')
    expect(plan.fields.has('q')).toBe(false)
  })

  it('detects a Google SSO redirect', () => {
    expect(planClasslinkLogin('<html></html>', 'https://accounts.google.com/o/oauth2/auth?x=1'))
      .toEqual({ kind: 'google_sso' })
  })
})

describe('loginClasslink', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    clearClasslinkSession(1)
  })

  it('never sends the password when the login page is the JavaScript app', async () => {
    httpGet.mockResolvedValue({ data: SPA_LOGIN_HTML, request: { res: { responseUrl: PAUSD_LANDING } } })

    await expect(loginClasslink(1, 'student', 's3cret', getDistrict('pausd')))
      .rejects.toThrow(/^CLASSLINK_LOGIN_UNSUPPORTED/)
    expect(httpGet).toHaveBeenCalledWith('https://launchpad.classlink.com/pausd')
    expect(httpPost).not.toHaveBeenCalled()
  })

  it('still posts to a classic form with the detected field names', async () => {
    httpGet.mockResolvedValue({ data: CLASSIC_FORM_HTML, request: { res: { responseUrl: 'https://launchpad.classlink.com/pausd' } } })
    httpPost.mockResolvedValue({ data: '', request: { res: { responseUrl: 'https://myapps.classlink.com/home' } } })

    await loginClasslink(1, 'student', 's3cret', getDistrict('pausd'))

    expect(httpPost).toHaveBeenCalledTimes(1)
    const [url, body] = httpPost.mock.calls[0]
    expect(url).toBe('https://launchpad.classlink.com/idp/login?tenant=example')
    const sent = new URLSearchParams(body as string)
    expect(sent.get('username')).toBe('student')
    expect(sent.get('password')).toBe('s3cret')
    expect(sent.get('csrf')).toBe('tok-123')
  })
})

describe('POST /connect', () => {
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => { (req as unknown as { userId: number }).userId = 1; next() })
  app.use('/integrations/classlink', classlinkRouter)

  beforeEach(() => jest.clearAllMocks())

  const connect = (districtId: string) => request(app)
    .post('/integrations/classlink/connect')
    .send({ districtId, username: 'student', password: 's3cret' })

  it('tells a student of a district without SSO support that the password is not the problem', async () => {
    httpGet.mockResolvedValue({ data: SPA_LOGIN_HTML, request: { res: { responseUrl: 'https://login.classlink.com/my/srvusd' } } })

    const res = await connect('srvusd')

    expect(res.status).toBe(501)
    expect(res.body.error.code).toBe('CLASSLINK_LOGIN_UNSUPPORTED')
    expect(res.body.error.message).toContain('San Ramon Valley Unified School District')
    expect(res.body.error.message).toMatch(/isn't a problem with your username or password/)
    expect(res.body.error.message).not.toMatch(/incorrect/i)
    expect(httpPost).not.toHaveBeenCalled()
    expect(schoolConnection.upsert).not.toHaveBeenCalled()
    expect(loginInfiniteCampus).not.toHaveBeenCalled()
  })

  it('connects PAUSD through Infinite Campus SSO and stores an InfiniteCampus connection', async () => {
    loginInfiniteCampus.mockResolvedValue('session-token')
    schoolConnection.findFirst.mockResolvedValue(null)

    const res = await connect('pausd')

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ success: true, districtName: 'Palo Alto Unified School District', schoology: false, infiniteCampus: true })
    expect(loginInfiniteCampus).toHaveBeenCalledWith(getDistrict('pausd'), 'student', 's3cret', 1)
    expect(httpGet).not.toHaveBeenCalled() // the old launchpad scraper is not used
    const saved = schoolConnection.upsert.mock.calls[0][0]
    expect(saved.create).toMatchObject({
      userId: 1, systemType: 'InfiniteCampus', districtUrl: 'https://pausdca.infinitecampus.org/',
      hacUsername: 'student', encryptedPassword: 'enc',
    })
    expect(JSON.stringify(saved)).not.toContain('s3cret')
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ userId: 1, action: 'IC_CONNECT' }))
    expect(runBackgroundSync).toHaveBeenCalledWith(1, 'session-token', expect.objectContaining({ force: true, trigger: 'portal_connect' }))
  })

  it.each([
    [new ClasslinkLoginError('invalid_credentials', 'x'), 401, 'INVALID_CREDENTIALS', /incorrect classlink username or password/i],
    [new ClasslinkLoginError('captcha_required', 'x'), 403, 'CLASSLINK_CAPTCHA', /security check/],
    [new ClasslinkLoginError('mfa_required', 'x'), 403, 'CLASSLINK_MFA', /two-step verification/],
    [new ClasslinkLoginError('too_many_attempts', 'x'), 429, 'CLASSLINK_LOCKED', /too many attempts/],
    [new ClasslinkLoginError('password_change_required', 'x'), 403, 'CLASSLINK_PASSWORD_CHANGE', /change your password/],
    [new IcSsoError('idp', 'no SAML form'), 502, 'IC_SSO_FAILED', /isn't a problem with your username or password/],
  ])('maps %p to %p %p and saves nothing', async (err, status, code, message) => {
    loginInfiniteCampus.mockRejectedValue(err)

    const res = await connect('pausd')

    expect(res.status).toBe(status)
    expect(res.body.error.code).toBe(code)
    expect(res.body.error.message).toMatch(message)
    expect(res.body.error.message).not.toContain('429.1')
    expect(schoolConnection.upsert).not.toHaveBeenCalled()
    expect(runBackgroundSync).not.toHaveBeenCalled()
  })

  it('refuses a school account already linked to another user', async () => {
    loginInfiniteCampus.mockResolvedValue('session-token')
    schoolConnection.findFirst.mockResolvedValue({ userId: 2 })

    const res = await connect('pausd')

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('SCHOOL_ACCOUNT_TAKEN')
    expect(schoolConnection.upsert).not.toHaveBeenCalled()
  })
})

describe('PAUSD district config', () => {
  it('points Infinite Campus at the host the IC district directory lists', () => {
    expect(getDistrict('pausd').infiniteCampus.baseUrl).toBe('https://pausdca.infinitecampus.org')
  })

  it('uses Infinite Campus SSO app "paloalto", configID 10', () => {
    expect(getDistrict('pausd').infiniteCampus.sso).toEqual({ districtAppName: 'paloalto', configId: 10 })
  })
})
