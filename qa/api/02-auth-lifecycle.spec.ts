/**
 * F02 signup, F03 login/logout/refresh, F04 password reset, F05 email verification, F08 account deletion,
 * plus auth rate limiting and per-account lockout.
 */
import { test, expect } from '@playwright/test'
import { call, sql, evidence, LONG, XSS } from '../lib/api'
import { createStudent, newQaEmail, readOtpFromLog, readResetTokenFromLog, recordAccount, testNetIp, Session } from '../lib/accounts'
import { env } from '../lib/env'

const ip = () => ({ 'X-Forwarded-For': testNetIp() })
const consent = { agreedTos: true, agreedPrivacy: true, agreedAge: true }

// Not serial: each test is self-contained so one finding does not hide the rest.
// beforeAll re-runs (creating a fresh account) whenever a failure restarts the worker.
test.describe('auth lifecycle', () => {
  let s: Session
  test.beforeAll(async () => { s = await createStudent('auth-lifecycle', 'api', { name: `QA Life ${Date.now()}` }) })
  const freshLogin = async () => (await call('POST', '/auth/login', { body: { email: s.email, password: env.qaPassword }, headers: ip() })).body.data as { token: string; refreshToken: string }

  test('F02 send-otp rejects bad input', async () => {
    expect((await call('POST', '/auth/send-otp', { body: {}, headers: ip() })).status).toBe(400)
    expect((await call('POST', '/auth/send-otp', { body: { email: 'not-an-email' }, headers: ip() })).status).toBe(400)
    expect((await call('POST', '/auth/send-otp', { body: { email: 12345 }, headers: ip() })).status).toBe(400)
    // Domain with no MX record is rejected (the QA DNS shim only answers for myfuturely.ai)
    const nomx = await call('POST', '/auth/send-otp', { body: { email: 'qa@no-mx-domain.invalid' }, headers: ip() })
    expect(nomx.status).toBe(400)
  })

  test('F02 register validation: missing/invalid fields, weak password, consent, OTP, COPPA', async () => {
    const email = newQaEmail()
    const h = ip()
    expect((await call('POST', '/auth/send-otp', { body: { email }, headers: h })).status).toBe(200)
    const otp = await readOtpFromLog(email)
    const base = { email, password: env.qaPassword, otp, dateOfBirth: '2008-05-14', ...consent }
    const cases: Array<[string, Record<string, unknown>, number]> = [
      ['missing email', { ...base, email: undefined }, 400],
      ['email wrong type', { ...base, email: 42 }, 400],
      ['weak password (7 chars)', { ...base, password: 'abc1234' }, 400],
      ['password wrong type', { ...base, password: 12345678 }, 400],
      ['missing otp', { ...base, otp: undefined }, 400],
      ['malformed otp', { ...base, otp: '12ab' }, 400],
      ['wrong otp', { ...base, otp: otp === '000000' ? '111111' : '000000' }, 400],
      ['ToS not accepted', { ...base, agreedTos: false }, 400],
      ['missing DOB (student)', { ...base, dateOfBirth: undefined }, 400],
      ['future DOB', { ...base, dateOfBirth: '2099-01-01' }, 400],
      ['under-13 DOB (COPPA)', { ...base, dateOfBirth: new Date(Date.now() - 10 * 365.25 * 864e5).toISOString().slice(0, 10) }, 400],
      ['garbage DOB', { ...base, dateOfBirth: "' OR 1=1 --" }, 400],
      ['10k-char display name', { ...base, name: LONG }, 400],
    ]
    const results: Record<string, unknown> = {}
    for (const [label, body, want] of cases) {
      const r = await call('POST', '/auth/register', { body, headers: ip() })
      results[label] = { status: r.status, code: r.body?.error?.code, message: r.body?.error?.message }
      expect.soft(r.status, label).toBe(want)
    }
    evidence('register-validation', results)
    // The correct OTP must still be usable after the failed attempts above (none of them consumed it)
    const ok = await call('POST', '/auth/register', { body: base, headers: { ...ip(), 'X-Client-Platform': 'mobile' } })
    expect(ok.status).toBe(201)
    recordAccount({ email, id: ok.body.data.user.id, purpose: 'register-validation', platform: 'api', createdAt: new Date().toISOString() })
  })

  test('F02 happy-path signup returns tokens for mobile, cookies-only for web', async () => {
    expect(s.token).toBeTruthy()
    expect(s.refreshToken).toBeTruthy()
    const me = await call('GET', '/auth/me', { token: s.token })
    expect(me.status).toBe(200)
    expect(me.body.data.email).toBe(s.email)
    expect(me.body.data).not.toHaveProperty('passwordHash')
  })

  test('F02 duplicate signup with the same email is rejected', async () => {
    const otpAgain = await call('POST', '/auth/send-otp', { body: { email: s.email }, headers: ip() })
    expect(otpAgain.status).toBe(409)
    const dup = await call('POST', '/auth/register', { body: { email: s.email, password: env.qaPassword, otp: '123456', dateOfBirth: '2008-05-14', ...consent }, headers: ip() })
    expect(dup.status).toBe(409)
    // Case variant of the same address must also be treated as a duplicate
    const upper = s.email.toUpperCase()
    const dupCase = await call('POST', '/auth/send-otp', { body: { email: upper }, headers: ip() })
    evidence('duplicate-email-case', { status: dupCase.status, body: dupCase.body })
    expect.soft(dupCase.status, 'upper-cased duplicate email should be rejected (409), not allowed to sign up again').toBe(409)
  })

  test('F03 login: correct, wrong password, empty fields, unknown email, no enumeration', async () => {
    const ok = await call('POST', '/auth/login', { body: { email: s.email, password: env.qaPassword }, headers: ip() })
    expect(ok.status).toBe(200)
    expect(ok.body.data.token).toBeTruthy()
    expect(ok.body.data.user).not.toHaveProperty('passwordHash')

    const web = await fetch(env.apiBase + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Client-Platform': 'web', ...ip() }, body: JSON.stringify({ email: s.email, password: env.qaPassword }) })
    const webBody = await web.json()
    const cookies = web.headers.getSetCookie()
    expect(webBody.data.token, 'web client must not receive the raw JWT in the body').toBeUndefined()
    expect(cookies.some(c => /^access_token=.*HttpOnly/i.test(c))).toBe(true)
    expect(cookies.some(c => /^refresh_token=.*HttpOnly/i.test(c))).toBe(true)

    expect((await call('POST', '/auth/login', { body: { email: s.email, password: '' }, headers: ip() })).status).toBe(400)
    expect((await call('POST', '/auth/login', { body: {}, headers: ip() })).status).toBe(400)

    const wrong = await call('POST', '/auth/login', { body: { email: s.email, password: 'definitely-wrong-1' }, headers: ip() })
    expect(wrong.status).toBe(401)
    const unknown = await call('POST', '/auth/login', { body: { email: `nobody-${Date.now()}@myfuturely.ai`, password: 'definitely-wrong-1' }, headers: ip() })
    expect(unknown.status).toBe(401)
    evidence('login-enumeration', { existing: wrong.body, unknown: unknown.body })
    expect.soft(wrong.body.error.message, 'wrong-password and unknown-email messages should be identical (no account enumeration)').toBe(unknown.body.error.message)
    // Reset the failed-attempt counter
    expect((await call('POST', '/auth/login', { body: { email: s.email, password: env.qaPassword }, headers: ip() })).status).toBe(200)
  })

  test('F03 refresh rotates tokens and rejects reuse / garbage', async () => {
    const l = await freshLogin()
    const r1 = await call('POST', '/auth/refresh', { body: { refreshToken: l.refreshToken }, headers: ip() })
    expect(r1.status).toBe(200)
    expect(r1.body.data.token).toBeTruthy()
    const reuse = await call('POST', '/auth/refresh', { body: { refreshToken: l.refreshToken }, headers: ip() })
    expect(reuse.status, 'a rotated refresh token must not be accepted again').toBe(401)
    expect((await call('POST', '/auth/refresh', { body: { refreshToken: 'garbage' }, headers: ip() })).status).toBe(401)
    expect((await call('POST', '/auth/refresh', { body: {}, headers: ip() })).status).toBe(401)
    s.token = r1.body.data.token
    s.refreshToken = r1.body.data.refreshToken
  })

  test('F03 logout revokes the refresh token (mobile body + web cookie)', async () => {
    const l = await freshLogin()
    s.token = l.token; s.refreshToken = l.refreshToken
    const out = await call('POST', '/auth/logout', { body: { refreshToken: s.refreshToken }, headers: ip() })
    expect(out.status).toBe(200)
    expect((await call('POST', '/auth/refresh', { body: { refreshToken: s.refreshToken }, headers: ip() })).status).toBe(401)
    // Stateless JWT: the access token keeps working until it expires (15 min). Recorded, not failed.
    const stillValid = await call('GET', '/auth/me', { token: s.token })
    evidence('logout-access-token', { accessTokenStatusAfterLogout: stillValid.status, note: 'access JWT is stateless, valid until 15-minute expiry' })

    const web = await fetch(env.apiBase + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Client-Platform': 'web', ...ip() }, body: JSON.stringify({ email: s.email, password: env.qaPassword }) })
    const rt = web.headers.getSetCookie().find(c => c.startsWith('refresh_token='))!.split(';')[0]
    const wout = await fetch(env.apiBase + '/auth/logout', { method: 'POST', headers: { Cookie: rt, ...ip() } })
    expect(wout.status).toBe(200)
    expect(wout.headers.getSetCookie().some(c => /^access_token=;|^access_token=.*Expires=Thu, 01 Jan 1970/i.test(c))).toBe(true)
    const after = await fetch(env.apiBase + '/auth/refresh', { method: 'POST', headers: { Cookie: rt, 'Content-Type': 'application/json', ...ip() }, body: '{}' })
    expect(after.status, 'web refresh cookie must be revoked by logout').toBe(401)
  })

  test('F04 password reset end to end', async () => {
    const login = await call('POST', '/auth/login', { body: { email: s.email, password: env.qaPassword }, headers: ip() })
    const oldRefresh = login.body.data.refreshToken
    const unknown = await call('POST', '/auth/forgot-password', { body: { email: `nobody-${Date.now()}@myfuturely.ai` }, headers: ip() })
    evidence('forgot-password-unknown', { status: unknown.status, body: unknown.body })
    expect.soft(unknown.status, 'forgot-password should not reveal whether an account exists (expect a uniform 200)').toBe(200)
    expect((await call('POST', '/auth/forgot-password', { body: {}, headers: ip() })).status).toBe(400)

    const fp = await call('POST', '/auth/forgot-password', { body: { email: s.email }, headers: ip() })
    expect(fp.status).toBe(200)
    await new Promise(r => setTimeout(r, 500))
    const token = readResetTokenFromLog(s.email)
    expect(token, 'reset link printed by the local backend').toBeTruthy()

    expect((await call('POST', '/auth/reset-password', { body: { token, password: 'short' }, headers: ip() })).status).toBe(400)
    expect((await call('POST', '/auth/reset-password', { body: { token: 'bogus', password: env.qaPassword + 'X' }, headers: ip() })).status).toBe(400)
    const reset = await call('POST', '/auth/reset-password', { body: { token, password: env.qaPassword + 'X' }, headers: ip() })
    expect(reset.status).toBe(200)
    expect((await call('POST', '/auth/reset-password', { body: { token, password: env.qaPassword + 'Y' }, headers: ip() })).status, 'reset token is single-use').toBe(400)
    expect((await call('POST', '/auth/login', { body: { email: s.email, password: env.qaPassword }, headers: ip() })).status).toBe(401)
    const relog = await call('POST', '/auth/login', { body: { email: s.email, password: env.qaPassword + 'X' }, headers: ip() })
    expect(relog.status).toBe(200)
    expect((await call('POST', '/auth/refresh', { body: { refreshToken: oldRefresh }, headers: ip() })).status, 'reset revokes existing refresh tokens').toBe(401)
    // restore the shared run password for later tests
    await call('POST', '/auth/forgot-password', { body: { email: s.email }, headers: ip() })
    await new Promise(r => setTimeout(r, 500))
    const t2 = readResetTokenFromLog(s.email)
    expect((await call('POST', '/auth/reset-password', { body: { token: t2, password: env.qaPassword }, headers: ip() })).status).toBe(200)
  })

  test('F05 email verification endpoints reject junk', async () => {
    expect((await call('POST', '/auth/verify-email', { body: { token: 'junk' }, headers: ip() })).status).toBe(400)
    expect((await call('POST', '/auth/verify-email', { body: {}, headers: ip() })).status).toBe(400)
    const login = await call('POST', '/auth/login', { body: { email: s.email, password: env.qaPassword }, headers: ip() })
    const resend = await call('POST', '/auth/resend-verification', { token: login.body.data.token, headers: ip() })
    expect(resend.status).toBe(400) // already verified at signup
    s.token = login.body.data.token
  })

  test('per-account lockout after 5 failed logins', async () => {
    const victim = await createStudent('lockout', 'api')
    const h = ip()
    const statuses: number[] = []
    for (let i = 0; i < 5; i++) statuses.push((await call('POST', '/auth/login', { body: { email: victim.email, password: 'wrong-' + i + 'xxxx' }, headers: h })).status)
    const locked = await call('POST', '/auth/login', { body: { email: victim.email, password: env.qaPassword }, headers: h })
    evidence('lockout', { failed: statuses, afterCorrectPassword: locked.status, body: locked.body })
    expect(locked.status).toBe(429)
    const row = sql<{ failedLoginAttempts: number; lockedUntil: string | null }>(`SELECT "failedLoginAttempts", "lockedUntil" FROM "User" WHERE email = :'p0'`, [victim.email])[0]
    expect(row.lockedUntil).toBeTruthy()
  })

  test('IP rate limits trigger on /auth/login and /auth/register', async () => {
    const fixed = { 'X-Forwarded-For': '203.0.113.99' }
    let loginStatus = 0, n = 0
    for (n = 1; n <= 12; n++) {
      loginStatus = (await call('POST', '/auth/login', { body: { email: `rl-${n}@myfuturely.ai`, password: 'x'.repeat(8) }, headers: fixed })).status
      if (loginStatus === 429) break
    }
    let regStatus = 0, m = 0
    const fixed2 = { 'X-Forwarded-For': '203.0.113.98' }
    for (m = 1; m <= 7; m++) {
      regStatus = (await call('POST', '/auth/register', { body: { email: `rl-${m}@myfuturely.ai` }, headers: fixed2 })).status
      if (regStatus === 429) break
    }
    // Same IP limit is bypassed simply by changing X-Forwarded-For when the API is reached directly ('trust proxy' = 1)
    const spoof = await call('POST', '/auth/register', { body: { email: 'rl-spoof@myfuturely.ai' }, headers: { 'X-Forwarded-For': '203.0.113.97' } })
    evidence('rate-limits', { loginLimitedAtRequest: loginStatus === 429 ? n : null, registerLimitedAtRequest: regStatus === 429 ? m : null, afterChangingXff: spoof.status })
    expect(loginStatus).toBe(429)
    expect(regStatus).toBe(429)
  })

  test('F08 account deletion requires the password and really removes the data', async () => {
    const d = await createStudent('delete-account', 'api')
    const a = await call('POST', '/assignments', { token: d.token, body: { title: `del ${XSS}`, subject: 'Math', dueDate: new Date(Date.now() + 864e5).toISOString() } })
    expect(a.status).toBe(201)
    await call('POST', '/colleges', { token: d.token, body: { name: 'Rice University', scorecardUnitId: '227757' } })
    expect((await call('DELETE', '/auth/account', { token: d.token, body: {} })).status).toBe(400)
    expect((await call('DELETE', '/auth/account', { token: d.token, body: { password: 'wrong-password' } })).status).toBe(401)
    expect((await call('DELETE', '/auth/account', { token: null, body: { password: env.qaPassword } })).status).toBe(401)
    const del = await call('DELETE', '/auth/account', { token: d.token, body: { password: env.qaPassword } })
    expect(del.status).toBe(200)
    recordAccount({ email: d.email, purpose: 'delete-account', platform: 'api', createdAt: new Date().toISOString(), deleted: true })
    const me = await call('GET', '/auth/me', { token: d.token })
    expect([401, 404]).toContain(me.status)
    expect((await call('POST', '/auth/login', { body: { email: d.email, password: env.qaPassword }, headers: ip() })).status).toBe(401)
    const left = sql(`SELECT
      (SELECT count(*) FROM "User" WHERE id = ${d.id}) AS users,
      (SELECT count(*) FROM "Assignment" WHERE "userId" = ${d.id}) AS assignments,
      (SELECT count(*) FROM "CollegeListItem" WHERE "userId" = ${d.id}) AS colleges,
      (SELECT count(*) FROM "RefreshToken" WHERE "userId" = ${d.id}) AS refresh_tokens,
      (SELECT count(*) FROM "Notification" WHERE "userId" = ${d.id}) AS notifications,
      (SELECT count(*) FROM "ComplianceAuditLog" WHERE "userId" = ${d.id}) AS audit_rows`)
    evidence('account-deletion-residue', left[0])
    expect(Number(left[0].users)).toBe(0)
    expect(Number(left[0].assignments)).toBe(0)
    expect(Number(left[0].colleges)).toBe(0)
    expect(Number(left[0].refresh_tokens)).toBe(0)
  })
})
