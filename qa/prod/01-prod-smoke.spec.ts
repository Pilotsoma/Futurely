/**
 * Phase 6 — PRODUCTION smoke, READ-ONLY, MF_TEST_EMAIL only.
 *
 * Hard rules enforced in code:
 *  - No account creation, no HAC link, no AI generation.
 *  - Exactly ONE login attempt (no retry, so a typo can never walk the account toward lockout).
 *  - Every browser request is filtered:
 *      * /api/integrations/**  -> answered locally with 503 QA_GUARD (even GET /status runs autoRelogin
 *        against Katy HAC with stored creds; the run-wide HAC budget of 3 is already spent).
 *      * AI-generating GETs (/ai/study-plan, /roadmap/insights, /colleges/:id/insights) -> 503 QA_GUARD.
 *      * Any non-GET/HEAD/OPTIONS request except /api/auth/{login,logout,refresh} -> 503 QA_GUARD.
 *  - No X-Forwarded-For spoofing against prod.
 *  - Screenshots show the test account's data, so they go to the gitignored artifacts/private/prod/.
 *  - The test email and password are masked in every file written.
 */
import { test, expect, request as pwRequest, Page, Route } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { env, mask, QA_ROOT } from '../lib/env'

const OUT = path.join(QA_ROOT, 'artifacts/prod')
const SHOTS = path.join(QA_ROOT, 'artifacts/private/prod')
fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(SHOTS, { recursive: true })

const maskAll = (v: unknown) => {
  let s = mask(v)
  const email = process.env.MF_TEST_EMAIL
  if (email) s = s.split(email).join('***@***').split(email.toLowerCase()).join('***@***')
  // infrastructure hostnames (e.g. the DB host /api/health exposes) are reported, not republished
  return s.replace(/ep-[a-z0-9-]+(\.[a-z0-9-]+)*\.neon\.tech/gi, 'ep-***.neon.tech')
}
const write = (name: string, data: unknown) => fs.writeFileSync(path.join(OUT, name), maskAll(JSON.stringify(data, null, 2)))

const LEAK = /\bat [\w.<>]+ \(|node_modules|\/home\/|\/var\/task|\/opt\/render|\/app\/(src|dist)|PrismaClient|Invalid `prisma|DATABASE_URL|postgres(ql)?:\/\/|JWT_SECRET|CREDENTIAL_ENCRYPTION_KEY|sk-ant-|ANTHROPIC_API_KEY|"stack"\s*:/i
const leakIn = (s: string) => { const m = s.match(LEAK); return m ? m[0] : null }

// not serial: a header failure must not skip the page walks (workers=1 keeps order)

test('prod: HTTPS, security headers, no stack traces or env values in error responses', async () => {
  test.skip(!env.prodWeb, 'PROD_WEB_BASE_URL not set')
  const web = env.prodWeb.replace(/\/$/, '')
  const api = (env.prodApi || `${web}/api`).replace(/\/$/, '')
  const egress = process.env.HTTPS_PROXY || process.env.https_proxy
  const ctx = await pwRequest.newContext({ maxRedirects: 0, ...(egress ? { proxy: { server: egress } } : {}) })
  const out: Record<string, unknown> = {}

  // 1. HTTP -> HTTPS
  const httpUrl = web.replace(/^https:/, 'http:') + '/'
  const plain = await ctx.get(httpUrl).catch(e => ({ status: () => -1, headers: () => ({ error: String(e) }) } as any))
  out.httpRedirect = { url: httpUrl, status: plain.status(), location: plain.headers().location ?? null }

  // 2. headers on HTML pages and on the API
  const headerSet = async (url: string) => {
    const r = await ctx.get(url)
    const h = r.headers()
    return {
      url, status: r.status(),
      hsts: h['strict-transport-security'] ?? null,
      csp: h['content-security-policy'] ?? null,
      cspReportOnly: h['content-security-policy-report-only'] ?? null,
      xfo: h['x-frame-options'] ?? null,
      xcto: h['x-content-type-options'] ?? null,
      referrerPolicy: h['referrer-policy'] ?? null,
      permissionsPolicy: h['permissions-policy'] ?? null,
      xPoweredBy: h['x-powered-by'] ?? null,
      server: h['server'] ?? null,
    }
  }
  out.headers = {
    landing: await headerSet(`${web}/`),
    login: await headerSet(`${web}/login`),
    dashboard: await headerSet(`${web}/dashboard`),
    apiUnauth: await headerSet(`${api}/students/me`),
  }

  // 3. error responses: no stack traces / env values / internals
  const probes: { name: string; method: 'GET' | 'POST'; url: string; data?: string; headers?: Record<string, string> }[] = [
    { name: 'api-unknown-route', method: 'GET', url: `${api}/qa-no-such-route-${Date.now()}` },
    { name: 'api-unauth-me', method: 'GET', url: `${api}/students/me` },
    { name: 'api-bad-bearer', method: 'GET', url: `${api}/students/me`, headers: { Authorization: 'Bearer not.a.jwt' } },
    { name: 'api-malformed-json-login', method: 'POST', url: `${api}/auth/login`, data: '{"email":', headers: { 'Content-Type': 'application/json' } },
    { name: 'api-college-search-array-param', method: 'GET', url: `${api}/colleges/search?q[]=a&q[]=b` },
    { name: 'api-health', method: 'GET', url: `${api}/health` },
    { name: 'web-unknown-page', method: 'GET', url: `${web}/qa-no-such-page-${Date.now()}` },
    { name: 'web-dotenv', method: 'GET', url: `${web}/.env` },
    { name: 'web-backend-dotenv', method: 'GET', url: `${web}/backend/.env` },
    { name: 'web-git-config', method: 'GET', url: `${web}/.git/config` },
  ]
  const errorProbes: unknown[] = []
  for (const p of probes) {
    const r = p.method === 'GET'
      ? await ctx.get(p.url, { headers: p.headers })
      : await ctx.post(p.url, { data: p.data, headers: p.headers })
    const body = await r.text()
    errorProbes.push({ name: p.name, method: p.method, url: p.url, status: r.status(), contentType: r.headers()['content-type'] ?? null, leak: leakIn(body), bodySample: body.slice(0, 400) })
  }
  out.errorProbes = errorProbes

  // 4. production source maps exposed?
  const html = await (await ctx.get(`${web}/login`)).text()
  const chunk = html.match(/\/_next\/static\/chunks\/[^"']+?\.js/)?.[0]
  if (chunk) {
    const m = await ctx.get(`${web}${chunk}.map`)
    out.sourceMap = { chunk, mapStatus: m.status() }
  }
  await ctx.dispose()
  write('prod-headers-and-errors.json', out)

  const h = out.headers as Record<string, any>
  expect.soft(String((out.httpRedirect as any)?.location ?? ''), 'http:// redirects to https://').toMatch(/^https:\/\//)
  for (const [k, v] of Object.entries(h)) {
    expect.soft(v.hsts, `${k}: Strict-Transport-Security`).toBeTruthy()
    expect.soft(v.xcto, `${k}: X-Content-Type-Options`).toBe('nosniff')
    expect.soft(v.xPoweredBy, `${k}: X-Powered-By hidden`).toBeNull()
  }
  for (const k of ['landing', 'login', 'dashboard']) {
    expect.soft(h[k].csp, `${k}: Content-Security-Policy present`).toBeTruthy()
    expect.soft(Boolean(h[k].xfo) || /frame-ancestors/.test(h[k].csp ?? ''), `${k}: clickjacking protection (XFO or frame-ancestors)`).toBe(true)
  }
  for (const p of errorProbes as any[]) {
    expect.soft(p.leak, `${p.name}: no stack trace / env / internals in body`).toBeNull()
    if (/dotenv|git-config/.test(p.name)) expect.soft(p.status, `${p.name} not served`).not.toBe(200)
  }
  if (out.sourceMap) expect.soft((out.sourceMap as any).mapStatus, 'production JS source maps not public').not.toBe(200)
})

test('prod: MF_TEST_EMAIL login, visit every page, no errors, logout (read-only)', async ({ page, context }) => {
  test.skip(!env.prodWeb, 'PROD_WEB_BASE_URL not set')
  // Account protection: if a previous run's single attempt was rejected, never try again automatically.
  const prev = path.join(OUT, 'prod-smoke.json')
  const prevFailed = fs.existsSync(prev) && JSON.parse(fs.readFileSync(prev, 'utf8')).loginOk === false
  test.skip(prevFailed && process.env.QA_PROD_LOGIN_RETRY !== '1', 'previous prod login was rejected; set QA_PROD_LOGIN_RETRY=1 after fixing MF_TEST credentials')
  test.setTimeout(600_000)
  const guarded: string[] = []
  const consoleErrors: { page: string; text: string }[] = []
  const http5xx: { page: string; status: number; url: string }[] = []
  let current = 'login'

  const block = (r: Route, why: string) => {
    guarded.push(`${why} ${r.request().method()} ${new URL(r.request().url()).pathname}`)
    return r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ data: null, error: { code: 'QA_GUARD', message: 'blocked by read-only prod smoke' } }) })
  }
  // registered first = runs last; the specific guards below win
  await context.route('**/*', r => {
    const req = r.request()
    const u = new URL(req.url())
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return r.fallback()
    if (/\/api\/auth\/(login|logout|refresh)$/.test(u.pathname)) return r.fallback()
    if (u.origin !== new URL(env.prodWeb).origin) return r.fallback() // third-party beacons are not ours to block
    return block(r, 'WRITE-GUARD')
  })
  await context.route(/\/api\/(ai\/study-plan|roadmap\/insights|colleges\/\d+\/insights)/, r => block(r, 'AI-GUARD'))
  await context.route(/\/api\/integrations\//, r => block(r, 'HAC-GUARD'))

  page.on('console', m => { if (m.type() === 'error') consoleErrors.push({ page: current, text: m.text().slice(0, 300) }) })
  page.on('pageerror', e => consoleErrors.push({ page: current, text: `pageerror: ${e.message.slice(0, 300)}` }))
  page.on('response', r => { if (r.status() >= 500 && !guarded.some(g => g.endsWith(new URL(r.url()).pathname))) http5xx.push({ page: current, status: r.status(), url: r.url() }) })

  const shot = async (name: string) => { const f = path.join(SHOTS, `${name}.png`); await page.screenshot({ path: f, fullPage: true, animations: 'disabled' }).catch(() => page.screenshot({ path: f })); return path.relative(QA_ROOT, f) }

  // ---- login: one attempt only ----
  await page.goto('/login')
  await page.waitForLoadState('networkidle').catch(() => {})
  const emailIn = page.getByPlaceholder('you@example.com').first()
  const pwIn = page.locator('input[type="password"]').first()
  let stuck = false
  for (let i = 0; i < 8 && !stuck; i++) {
    await emailIn.fill(env.mfEmail); await pwIn.fill(env.mfPassword)
    await page.waitForTimeout(300)
    stuck = (await emailIn.inputValue()) === env.mfEmail && (await pwIn.inputValue()) === env.mfPassword
  }
  expect(stuck, 'login form accepted the typed values (not submitting otherwise)').toBe(true)
  const loginReqs: number[] = []
  page.on('request', r => { if (/\/api\/auth\/login$/.test(new URL(r.url()).pathname)) loginReqs.push(Date.now()) })
  await page.getByRole('button', { name: /^Log In$/ }).last().click()
  const landed = await page.waitForURL(u => !/\/login/.test(u.pathname), { timeout: 60_000 }).then(() => true).catch(() => false)
  const loginShot = await shot('01-after-login')
  if (!landed) {
    const msg = await page.locator('p, [role="alert"]').filter({ hasText: /./ }).allInnerTexts().catch(() => [])
    write('prod-smoke.json', { loginOk: false, loginRequests: loginReqs.length, messages: msg, screenshot: loginShot })
    throw new Error('prod login did not leave /login (see artifacts/prod/prod-smoke.json); not retrying to protect the account')
  }
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 6_000 }).catch(() => {})
  const cookies = (await context.cookies()).filter(c => /token/i.test(c.name)).map(c => ({ name: c.name, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite, domain: c.domain }))
  const role = await page.evaluate(async () => { const r = await fetch('/api/students/me', { credentials: 'include' }); return { status: r.status } }).catch(() => null)

  // ---- visit every student page ----
  const pages = ['/dashboard', '/grades', '/planner', '/colleges', '/roadmap', '/ai', '/ai/activity', '/settings', '/feed', '/sets', '/marketplace', '/play', '/classroom', '/battle', '/my-counselor']
  const visits: unknown[] = []
  for (const p of pages) {
    current = p
    const before = { c: consoleErrors.length, s: http5xx.length }
    const resp = await page.goto(p, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => null)
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {})
    await page.getByRole('button', { name: 'Got it' }).click({ timeout: 1_500 }).catch(() => {})
    await page.waitForTimeout(1_500)
    const text = (await page.locator('body').innerText().catch(() => '')).slice(0, 4000)
    const errorUi = text.match(/Application error|Something went wrong|Unhandled Runtime Error|This page could not be found|Internal Server Error|404/i)?.[0] ?? null
    visits.push({
      path: p, finalPath: new URL(page.url()).pathname, docStatus: resp?.status() ?? null,
      errorUi, consoleErrors: consoleErrors.slice(before.c), http5xx: http5xx.slice(before.s),
      leak: leakIn(text), screenshot: await shot(`page${p.replace(/\//g, '-')}`),
    })
  }
  current = 'logout'

  // ---- logout ----
  const menu = page.getByRole('button', { name: 'Account menu' })
  await page.goto('/dashboard'); await page.waitForLoadState('networkidle').catch(() => {})
  if (await menu.isVisible().catch(() => false)) { await menu.click(); await page.getByRole('menuitem', { name: /Sign out/ }).click() }
  else await page.getByRole('button', { name: /Log out|Sign out/ }).first().click()
  const loggedOut = await page.waitForURL(/\/login/, { timeout: 30_000 }).then(() => true).catch(() => false)
  await shot('99-after-logout')
  const meAfter = await page.evaluate(async () => (await fetch('/api/students/me', { credentials: 'include' })).status).catch(() => null)

  write('prod-smoke.json', { loginOk: true, loginRequests: loginReqs.length, meStatusAfterLogin: role, cookies, visits, guarded, loggedOut, meStatusAfterLogout: meAfter })

  for (const v of visits as any[]) {
    expect.soft(v.errorUi, `${v.path}: no error UI`).toBeNull()
    expect.soft(v.http5xx, `${v.path}: no 5xx`).toEqual([])
    expect.soft(v.leak, `${v.path}: no internals on screen`).toBeNull()
    expect.soft(v.consoleErrors.filter((c: any) => !/503|QA_GUARD/.test(c.text)), `${v.path}: no console errors (guard-caused 503s excluded)`).toEqual([])
  }
  for (const c of cookies) {
    expect.soft(c.httpOnly, `${c.name} httpOnly`).toBe(true)
    expect.soft(c.secure, `${c.name} secure`).toBe(true)
  }
  expect(loginReqs.length, 'one login request').toBe(1)
  expect(loggedOut, 'logout returns to /login').toBe(true)
  expect(meAfter, 'API rejects the session after logout').toBe(401)
})

test('prod: signed-out walk — public pages render, protected pages redirect to /login (no login attempt)', async ({ page }) => {
  test.skip(!env.prodWeb, 'PROD_WEB_BASE_URL not set')
  test.setTimeout(300_000)
  // nothing may be written in prod from this test
  const guarded: string[] = []
  await page.route('**/*', r => {
    const u = new URL(r.request().url())
    if (['GET', 'HEAD', 'OPTIONS'].includes(r.request().method()) || u.origin !== new URL(env.prodWeb).origin || /\/api\/auth\/refresh$/.test(u.pathname)) return r.fallback()
    guarded.push(`${r.request().method()} ${u.pathname}`)
    return r.fulfill({ status: 503, body: 'QA_GUARD' })
  })
  const refreshCalls: string[] = []
  page.on('response', r => { if (/\/api\/auth\/refresh$/.test(new URL(r.url()).pathname)) refreshCalls.push(`${r.status()}`) })
  const errs: string[] = []
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)) })
  page.on('pageerror', e => errs.push(`pageerror: ${e.message.slice(0, 300)}`))
  const rows: unknown[] = []
  const pub = ['/', '/login', '/reset-password']
  const prot = ['/dashboard', '/grades', '/planner', '/colleges', '/roadmap', '/ai', '/settings', '/feed', '/sets', '/marketplace', '/play', '/classroom']
  for (const p of [...pub, ...prot]) {
    const before = errs.length
    const resp = await page.goto(p, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => null)
    if (prot.includes(p)) await page.waitForURL(/\/login/, { timeout: 30_000 }).catch(() => {})
    else await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {})
    const text = (await page.locator('body').innerText().catch(() => '')).slice(0, 3000)
    const f = path.join(OUT, `signed-out${p === '/' ? '-landing' : p.replace(/\//g, '-')}.png`)
    if (pub.includes(p)) await page.screenshot({ path: f, fullPage: true }).catch(() => {})
    rows.push({ path: p, docStatus: resp?.status() ?? null, finalPath: new URL(page.url()).pathname, protected: prot.includes(p),
      errorUi: text.match(/Application error|Something went wrong|Unhandled Runtime Error|Internal Server Error/i)?.[0] ?? null,
      consoleErrors: errs.slice(before), screenshot: pub.includes(p) ? path.relative(QA_ROOT, f) : null })
  }
  write('prod-signed-out.json', { rows, guarded, refreshStatuses: refreshCalls })
  expect.soft(guarded, 'signed-out pages attempt no writes').toEqual([])
  for (const r of rows as any[]) {
    expect.soft(r.errorUi, `${r.path}: no error UI`).toBeNull()
    // a signed-out /api/auth/refresh 401 is expected; Chrome logs it as a resource error
    expect.soft(r.consoleErrors.filter((c: string) => !/status of 401/.test(c)), `${r.path}: no console errors`).toEqual([])
    if (r.protected) expect.soft(r.finalPath, `${r.path}: redirects to /login when signed out`).toBe('/login')
  }
})
