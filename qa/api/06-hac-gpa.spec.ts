/**
 * F09 HAC link (HAC login 1 of 3) and F10/F11/F12 grades, sub-views and GPA, plus the clean-error check
 * (HAC login 2 of 3, using a NON-EXISTENT username so the real student account can never be locked).
 *
 * Rules enforced: at most 3 real HAC logins per run (lib/hac.ts), >= 60 s apart, stop on lockout/captcha/429.
 * Student grade data never leaves the gitignored qa/artifacts/private/ folder; committed evidence holds
 * only counts, types and sanity checks.
 */
import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { call, sql, evidence } from '../lib/api'
import { createStudent, Session } from '../lib/accounts'
import { env, mask, QA_ROOT } from '../lib/env'
import { reserveHacLogin, recordOutcome, stopHac, looksLikeLockout, hacLoginCount } from '../lib/hac'

const BASE = 'https://homeaccess.katyisd.org/'
const PRIVATE = path.join(QA_ROOT, 'artifacts/private')
const SUBVIEWS = ['current', 'gpa', 'transcript', 'schedule', 'info', 'classwork', 'report-card', 'progress-report', 'attendance', 'contact-teachers']

test.describe.serial('HAC link + grades + GPA', () => {
  test.setTimeout(300_000)
  let H: Session
  let linked = false

  test('F09 link HAC with real credentials (HAC login 1/3)', async () => {
    H = await createStudent('hac-linked', 'api', { name: `QA HAC ${Date.now()}` })
    fs.writeFileSync(path.join(QA_ROOT, '.env.hac-account.local'), `QA_HAC_ACCOUNT_EMAIL=${H.email}\nQA_HAC_ACCOUNT_ID=${H.id}\n`, { mode: 0o600 })
    const before = hacLoginCount()
    await reserveHacLogin('api', 'valid-credentials')
    const t0 = Date.now()
    const r = await call('POST', '/integrations/grades/hac/login', { token: H.token, body: { baseUrl: BASE, username: env.hacUser, password: env.hacPassword } })
    const ms = Date.now() - t0
    recordOutcome(`HTTP ${r.status}`)
    evidence('hac-link', { status: r.status, ms, systemType: r.body?.data?.systemType, expiresIn: r.body?.data?.expiresIn, error: r.body?.error ?? null, realLoginsStarted: hacLoginCount() - before })
    if (r.status !== 200 && looksLikeLockout(r.text)) { stopHac(`lockout/captcha signal on link: ${mask(r.body?.error?.message ?? '')}`); test.fail(true, 'HAC lockout signal'); }
    expect(r.status).toBe(200)
    expect(hacLoginCount() - before).toBe(1)
    linked = true
  })

  test('F09 stored HAC credentials are encrypted at rest (AES-256-GCM format, not plaintext)', async () => {
    test.skip(!linked, 'HAC link failed')
    const row = sql<{ encryptedPassword: string | null; hacUsername: string; cachedSession: string | null; cache: string | null }>(
      `SELECT "encryptedPassword", "hacUsername", "cachedSession", "hacDataCache"::text AS cache FROM "SchoolConnection" WHERE "userId" = ${H.id}`)[0]
    expect(row, 'SchoolConnection row exists').toBeTruthy()
    const enc = row.encryptedPassword ?? ''
    const checks = {
      encryptedPasswordPresent: enc.length > 0,
      notEqualToPlaintext: enc !== env.hacPassword,
      doesNotContainPlaintext: !enc.includes(env.hacPassword),
      gcmFormat_iv12_tag16: /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/.test(enc),
      plaintextNowhereInRow: !JSON.stringify(row).includes(env.hacPassword),
      hacUsernameStoredInClear: row.hacUsername === env.hacUser,
      cachedSessionHasRawAuthCookie: /ASPXAUTH|ASP\.NET_SessionId/i.test(row.cachedSession ?? ''),
      gradeCacheStoredAsPlainJson: (row.cache ?? '').length > 2,
    }
    evidence('hac-encryption-at-rest', checks)
    expect(checks.encryptedPasswordPresent).toBe(true)
    expect(checks.notEqualToPlaintext).toBe(true)
    expect(checks.doesNotContainPlaintext).toBe(true)
    expect(checks.gcmFormat_iv12_tag16).toBe(true)
    expect(checks.plaintextNowhereInRow).toBe(true)
  })

  test('F10/F11/F12 grades, every sub-view and GPA load from the stored session (no extra HAC logins)', async () => {
    test.skip(!linked, 'HAC link failed')
    const before = hacLoginCount()
    // wait for the post-link background sync to settle
    for (let i = 0; i < 40; i++) {
      const st = await call('GET', '/integrations/grades/sync-status', { token: H.token })
      if (st.status === 200 && !/running|pending|in_progress/i.test(JSON.stringify(st.body))) break
      await new Promise(r => setTimeout(r, 3000))
    }
    const out: Record<string, unknown> = {}
    const raw: Record<string, unknown> = {}
    for (const v of SUBVIEWS) {
      const t0 = Date.now()
      const r = await call('GET', `/integrations/grades/${v}`, { token: H.token })
      raw[v] = r.body
      const d = r.body?.data
      out[v] = { status: r.status, ms: Date.now() - t0, shape: d === null || d === undefined ? null : Array.isArray(d) ? `array(${d.length})` : `object{${Object.keys(d).slice(0, 12).join(',')}}`, error: r.body?.error?.code ?? null }
      expect.soft(r.status, `/integrations/grades/${v}`).toBe(200)
    }
    const status = await call('GET', '/integrations/grades/status', { token: H.token })
    out.status = { status: status.status, connected: status.body?.data?.connected, systemType: status.body?.data?.systemType }
    const grades = await call('GET', '/grades', { token: H.token })
    raw.legacyGrades = grades.body
    out.legacyGrades = { status: grades.status, courses: grades.body?.data?.courses?.length ?? null, gpa: grades.body?.data?.gpa ?? null }
    out.extraHacLoginsDuringReads = hacLoginCount() - before
    evidence('hac-subviews', out)
    fs.mkdirSync(PRIVATE, { recursive: true })
    fs.writeFileSync(path.join(PRIVATE, 'hac-raw-responses.local.json'), mask(JSON.stringify(raw, null, 2)))
    expect(hacLoginCount() - before, 'reads must reuse the stored session, not log in to HAC again').toBe(0)
    expect(status.body.data.connected).toBe(true)
  })

  test('F12 GPA sanity + spot-check record (inputs/outputs for manual verification)', async () => {
    test.skip(!linked, 'HAC link failed')
    const gpa = await call('GET', '/integrations/grades/gpa', { token: H.token })
    const cur = await call('GET', '/integrations/grades/current', { token: H.token })
    const tr = await call('GET', '/integrations/grades/transcript', { token: H.token })
    const nums: Record<string, number | null> = {}
    const walk = (o: unknown, p = '') => {
      if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, p ? `${p}.${k}` : k)
      else if (/gpa/i.test(p)) nums[p] = typeof o === 'number' ? o : (typeof o === 'string' && o.trim() !== '' && !isNaN(Number(o)) ? Number(o) : null)
    }
    walk(gpa.body?.data, 'gpa'); walk(tr.body?.data, 'transcript')
    const values = Object.values(nums).filter((v): v is number => v !== null)
    const sanity = {
      gpaFieldsFound: Object.keys(nums),
      allFinite: values.every(Number.isFinite),
      noneNegative: values.every(v => v >= 0),
      noneAbove6: values.every(v => v <= 6.0), // Katy ISD weighted scale tops out below 6.0; AP/IB A = 5.0 in backend/src/lib/gpa.ts
      courseCount: Array.isArray(cur.body?.data?.courses) ? cur.body.data.courses.length : Array.isArray(cur.body?.data) ? cur.body.data.length : null,
    }
    evidence('gpa-sanity', sanity)
    fs.mkdirSync(PRIVATE, { recursive: true })
    fs.writeFileSync(path.join(PRIVATE, 'gpa-spotcheck.local.json'), mask(JSON.stringify({ note: 'Student education record. Do NOT commit. For Sai to check against the Katy ISD transcript.', gpaEndpoint: gpa.body, currentGrades: cur.body, transcript: tr.body }, null, 2)))
    expect(values.length, 'at least one GPA number returned').toBeGreaterThan(0)
    expect(sanity.allFinite).toBe(true)
    expect(sanity.noneNegative).toBe(true)
    expect(sanity.noneAbove6).toBe(true)
  })

  test('linking HAC auto-promotes the account to DEV (hardcoded student IDs)', async () => {
    test.skip(!linked, 'HAC link failed')
    const me = await call('GET', '/auth/me', { token: H.token })
    const admin = await call('GET', '/admin/stats', { token: H.token })
    evidence('hac-dev-role', { roleAfterLink: me.body.data.role, adminStatsStatus: admin.status })
    expect.soft(me.body.data.role, 'a student account must not become DEV just because of which HAC ID it linked').toBe('STUDENT')
  })

  test('HAC-linked student is discoverable (with email + student ID) by any self-registered counselor, and their HAC name shows on the public profile (by decision)', async () => {
    test.skip(!linked, 'HAC link failed')
    const other = await createStudent('hac-profile-viewer', 'api')
    const prof = await call('GET', `/feed/user/profile/${H.id}`, { token: other.token })
    const hacName = sql<{ hacName: string | null }>(`SELECT "hacName" FROM "User" WHERE id = ${H.id}`)[0]?.hacName
    const leaksHacName = !!hacName && prof.text.includes(hacName)
    const prefix = env.hacUser.slice(0, 2)
    const { newQaEmail, readOtpFromLog, recordAccount, testNetIp } = await import('../lib/accounts')
    const email = newQaEmail(); const h = { 'X-Forwarded-For': testNetIp(), 'X-Client-Platform': 'mobile' }
    await call('POST', '/auth/send-otp', { body: { email }, headers: h })
    const otp = await readOtpFromLog(email)
    const c = await call('POST', '/auth/register', { body: { email, password: env.qaPassword, otp, role: 'COUNSELOR', agreedTos: true, agreedPrivacy: true, agreedAge: true }, headers: h })
    recordAccount({ email, id: c.body.data.user.id, purpose: 'self-registered-COUNSELOR-search', platform: 'api', createdAt: new Date().toISOString() })
    const search = await call('GET', `/counselor/students/search?q=${prefix}`, { token: c.body.data.token })
    const hit = Array.isArray(search.body?.data) ? search.body.data.find((x: { id: number }) => x.id === H.id) : null
    const link = await call('POST', '/counselor/students', { token: c.body.data.token, body: { studentId: H.id } })
    const view = await call('GET', `/counselor/students/${H.id}`, { token: c.body.data.token })
    const courses = await call('GET', `/counselor/students/${H.id}/courses`, { token: c.body.data.token })
    evidence('counselor-reaches-hac-student', {
      publicProfileLeaksRealHacName: leaksHacName,
      searchByTwoCharPrefix: { status: search.status, found: !!hit, returnsEmail: !!hit?.email, returnsStudentId: !!hit?.hacUsername },
      link: link.status, viewStudent: view.status, viewIncludesGpa: /weightedGpa/.test(view.text), courses: courses.status,
    })
    // Product decision (QA run 2, 2026-12-03): public profiles show the student's school-portal name, so
    // `publicProfileLeaksRealHacName` is recorded as evidence only, not asserted.
    expect.soft(!!hit, 'counselor search must not let an unverified counselor enumerate students by ID prefix').toBe(false)
    expect.soft(view.status, 'unverified counselor must not read a HAC-linked student\'s record').not.toBe(200)
  })

  test('F09 wrong HAC credentials give a clean error, not a 500 (HAC login 2/3, non-existent username)', async () => {
    const W = await createStudent('hac-wrong-creds', 'api')
    await reserveHacLogin('api', 'invalid-credentials (non-existent username)')
    const before = hacLoginCount()
    const r = await call('POST', '/integrations/grades/hac/login', { token: W.token, body: { baseUrl: BASE, username: 'QAZZ0000', password: 'qa-not-a-real-password' } })
    recordOutcome(`HTTP ${r.status}`)
    evidence('hac-wrong-credentials', { status: r.status, error: r.body?.error ?? null, realLoginsStarted: hacLoginCount() - before })
    if (looksLikeLockout(r.text)) stopHac(`lockout/captcha signal on wrong-creds attempt: ${r.body?.error?.message ?? ''}`)
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(r.status).toBeLessThan(500)
    expect(r.text).not.toMatch(/node_modules|at \w+ \(\/|stack/i)
    expect(sql(`SELECT count(*)::int AS n FROM "SchoolConnection" WHERE "userId" = ${W.id}`)[0].n).toBe(0)
  })

  test('F09 disconnect (unlink) removes the stored credentials', async () => {
    test.skip(!linked, 'HAC link failed')
    const before = hacLoginCount()
    const d = await call('DELETE', '/integrations/grades/session', { token: H.token })
    expect(d.status).toBe(200)
    const st = await call('GET', '/integrations/grades/status', { token: H.token })
    const rows = sql(`SELECT count(*)::int AS n FROM "SchoolConnection" WHERE "userId" = ${H.id}`)[0].n
    evidence('hac-unlink', { deleteStatus: d.status, connectedAfter: st.body?.data?.connected, schoolConnectionRows: rows })
    expect(st.body.data.connected).toBe(false)
    expect(rows).toBe(0)
    const g = await call('GET', '/integrations/grades/current', { token: H.token })
    expect(g.status).not.toBe(200)
    expect(hacLoginCount() - before, 'unlink must not trigger a HAC login').toBe(0)
  })
})
