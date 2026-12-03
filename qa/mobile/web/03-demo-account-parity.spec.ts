/**
 * Phase 5 with the MF_TEST_EMAIL account. MF_TEST_EMAIL is the app's built-in public demo account
 * (backend/src/lib/demoAccount.ts). In the local QA DB it was provisioned with the supplied MF_TEST_PASSWORD,
 * so the supplied credentials from qa/.env.test are used (never printed).
 *
 * Why this matters: for the demo account, a router-level middleware in gradesRouter.ts answers EVERY
 * /integrations/grades/* endpoint with canned data and refuses /hac/login. Zero HAC traffic, but the full
 * grades UI (current grades, all sub-views, portal GPA) renders on web and mobile. That covers F10/F11/F12
 * parity, which the failed real HAC link (BUG-005) blocked.
 * Local DB only. Planner items created here are deleted again at the end.
 */
import { Browser, Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { test, expect, uiLogin, dismissWhatsNew } from '../../web/fixtures'
import { testNetIp } from '../../lib/accounts'
import { call } from '../../lib/api'
import { env, QA_ROOT } from '../../lib/env'

const SRC = fs.readFileSync(path.join(QA_ROOT, '../backend/src/lib/demoAccount.ts'), 'utf8')
const DEMO_EMAIL = SRC.match(/DEMO_ACCOUNT_EMAIL\s*=\s*'([^']+)'/)?.[1] ?? ''
const scrub = (s: string) => [process.env.MF_TEST_PASSWORD ?? '', DEMO_EMAIL, process.env.MF_TEST_EMAIL ?? ''].filter(v => v.length >= 4).reduce((a, v) => a.split(v).join('***'), s)

async function settle(page: Page, ms = 1500) { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(ms) }
async function stickyFill(page: Page, pairs: Array<[ReturnType<Page['locator']>, string]>) {
  for (let i = 0; i < 6; i++) {
    for (const [l, v] of pairs) await l.fill(v)
    await page.waitForTimeout(300)
    let ok = true
    for (const [l, v] of pairs) if ((await l.inputValue()) !== v) ok = false
    if (ok) return
  }
}
async function tab(page: Page, name: string) {
  await page.getByRole('tab', { name: new RegExp(name, 'i') }).or(page.getByRole('link', { name: new RegExp(`^${name}`, 'i') })).or(page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') })).first().click({ timeout: 15_000 })
  await settle(page)
}
const redBox = (t: string) => /Uncaught|Unhandled|TypeError|ReferenceError|Something went wrong|Render Error|Application error/i.test(t)
const nums = (t: string) => t.match(/\b\d\.\d{1,3}\b/g) ?? []

test.describe('MF_TEST_EMAIL (demo account): web vs mobile', () => {
  // BUG-040 fixed: no X-Client-Platform rewrite any more; the app's own header is used.

  test('P5-MF GPA, grade list, sub-views, planner both ways, colleges, profile', async ({ page, browser, qa }) => {
    test.setTimeout(480_000)
    expect(DEMO_EMAIL.toLowerCase(), 'MF_TEST_EMAIL is the demo account').toBe(env.mfEmail.toLowerCase())
    const h = { 'X-Forwarded-For': testNetIp(), 'X-Client-Platform': 'mobile' }
    const login = await call('POST', '/auth/login', { body: { email: env.mfEmail, password: env.mfPassword }, headers: h })
    expect(login.status, 'demo login (local)').toBe(200)
    const token = login.body.data.token as string
    const api = {
      portalGpa: (await call('GET', '/integrations/grades/gpa', { token })).body?.data,
      libGpa: (await call('GET', '/grades', { token })).body?.data?.gpa,
      profile: (await call('GET', '/students/me', { token })).body?.data?.profile,
      name: (await call('GET', '/students/me', { token })).body?.data?.name,
      current: ((await call('GET', '/integrations/grades/current', { token })).body?.data?.grades ?? []).map((g: any) => ({ name: g.courseName ?? g.name, avg: g.average ?? g.percentage ?? g.grade })),
      assignments: ((await call('GET', '/assignments', { token })).body?.data ?? []).map((a: any) => ({ id: a.id, title: a.title, completed: a.completed })),
      colleges: ((await call('GET', '/colleges', { token })).body?.data ?? []).map((c: any) => c.name),
      hacLoginRefused: (await call('POST', '/integrations/grades/hac/login', { token, body: { baseUrl: 'https://homeaccess.katyisd.org/', username: 'QAFAKE00', password: 'not-a-real-password' } })).body?.error?.code,
    }

    // ---------- WEB ----------
    const wctx = await browser.newContext({ baseURL: env.webBase, viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': testNetIp() } })
    await wctx.route(/\/(api\/)?integrations\/grades\/(hac|powerschool)\/login/, r => r.fulfill({ status: 400, contentType: 'application/json', body: '{"data":null,"error":{"code":"QA_GUARD"}}' }))
    const web = await wctx.newPage()
    const webErrors: string[] = []
    web.on('pageerror', e => webErrors.push(`pageerror ${e.message.slice(0, 200)}`))
    web.on('response', r => { if (r.status() >= 500) webErrors.push(`${r.status()} ${new URL(r.url()).pathname}`) })
    await uiLogin(web, env.mfEmail, env.mfPassword)
    await web.waitForTimeout(3000)
    const webTile = (await web.locator('.td-gv').allInnerTexts().catch(() => [])).join(' | ')
    const webDash = await web.locator('main').innerText().catch(() => '')
    await web.screenshot({ path: path.join(qa.dir, 'mf-web-dashboard.png'), fullPage: true })
    await web.goto('/grades'); await settle(web); await dismissWhatsNew(web, 1500)
    const webGrades = await web.locator('main').innerText().catch(() => '')
    await web.screenshot({ path: path.join(qa.dir, 'mf-web-grades.png'), fullPage: true })
    const webSub: Record<string, { status: number | null; errorUi: boolean; chars: number }> = {}
    for (const sv of ['classwork', 'report-card', 'progress', 'transcript', 'schedule', 'attendance', 'contact', 'what-if']) {
      const r = await web.goto(`/grades/${sv}`).catch(() => null); await settle(web, 1200)
      const t = await web.locator('main').innerText().catch(() => '')
      webSub[sv] = { status: r?.status() ?? null, errorUi: redBox(t) || /could not|failed to load|error/i.test(t.slice(0, 400)), chars: t.length }
      await web.screenshot({ path: path.join(qa.dir, `mf-web-grades-${sv}.png`), fullPage: true })
    }
    const webTask = `QA MF web->mobile ${Date.now()}`
    await web.goto('/planner'); await settle(web); await dismissWhatsNew(web, 1500)
    const webPlannerBefore = await web.locator('main').innerText().catch(() => '')
    await web.getByRole('button', { name: /Add task/ }).first().click()
    await web.getByPlaceholder('Math homework').fill(webTask)
    const cls = web.locator('#pl-add-form select').first()
    if (await cls.isVisible().catch(() => false)) await cls.selectOption({ label: 'Other' }).catch(() => {})
    await web.getByPlaceholder('Enter the class name').fill('QA Class').catch(() => {})
    await web.locator('#pl-add-form input[type="date"]').last().fill(new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10))
    await web.locator('button[form="pl-add-form"]').click()
    await settle(web)
    await web.goto('/colleges'); await settle(web); await dismissWhatsNew(web, 1500)
    await web.getByRole('tab', { name: /^Colleges/ }).or(web.getByRole('button', { name: /^Colleges$/ })).first().click().catch(() => {})
    await settle(web)
    const webColleges = await web.locator('main').innerText().catch(() => '')
    await web.goto('/settings'); await settle(web); await dismissWhatsNew(web, 1500)
    const webSettings = await web.locator('main').innerText().catch(() => '')
    await web.screenshot({ path: path.join(qa.dir, 'mf-web-settings.png'), fullPage: true })

    // ---------- MOBILE ----------
    await page.goto('/'); await settle(page)
    await stickyFill(page, [[page.getByPlaceholder('you@example.com').first(), env.mfEmail], [page.getByPlaceholder('Enter your password'), env.mfPassword]])
    await page.getByRole('button', { name: /^Sign in$/ }).click()
    await expect(page.getByPlaceholder('Enter your password')).toBeHidden({ timeout: 30_000 })
    await settle(page, 2500)
    await page.getByText('Skip for now').click({ timeout: 3_000 }).catch(() => {})
    const mobToday = await page.locator('body').innerText()
    await qa.shot('mf-mobile-today')
    await tab(page, 'Grades'); await settle(page, 1500)
    const mobGrades = await page.locator('body').innerText()
    await qa.shot('mf-mobile-grades')
    const mobSub: Record<string, { opened: boolean; redBox: boolean; chars: number }> = {}
    for (const tile of ['Classwork', 'Report Card', 'Schedule', 'What-If', 'Teachers', 'Progress', 'Transcript', 'Attendance']) {
      await tab(page, 'Grades')
      const el = page.getByText(tile, { exact: true }).first()
      await el.scrollIntoViewIfNeeded().catch(() => {})
      const opened = await el.click({ timeout: 8_000 }).then(() => true).catch(() => false)
      await settle(page, 1500)
      const t = await page.locator('body').innerText()
      mobSub[tile] = { opened, redBox: redBox(t), chars: t.length }
      await qa.shot(`mf-mobile-grades-${tile.toLowerCase().replace(/\W+/g, '-')}`)
      await page.goBack().catch(() => {}); await settle(page, 800)
    }
    await tab(page, 'Planner'); await settle(page, 1500)
    const mobPlanner = await page.locator('body').innerText()
    await qa.shot('mf-mobile-planner')
    const mobTask = `QA MF mobile->web ${Date.now()}`
    await page.getByLabel('New task').first().click({ timeout: 10_000 })
    await stickyFill(page, [[page.getByLabel('Title', { exact: true }).first(), mobTask], [page.getByPlaceholder('2026-07-15'), new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10)]])
    await page.getByRole('button', { name: /^Create$/ }).or(page.getByText('Create', { exact: true })).first().click()
    await settle(page, 2500)
    await tab(page, 'Future')
    await page.getByText(/^My colleges$/i).first().click({ timeout: 10_000 }).catch(() => {})
    await settle(page, 2000)
    const mobColleges = await page.locator('body').innerText()
    await qa.shot('mf-mobile-colleges')
    await tab(page, 'Today')
    await page.getByLabel(/settings/i).first().click({ timeout: 8_000 }).catch(() => {})
    await settle(page, 1500)
    const mobSettings = await page.locator('body').innerText()
    await qa.shot('mf-mobile-settings')

    await web.goto('/planner'); await settle(web, 2000)
    const webPlannerAfter = await web.locator('main').innerText().catch(() => '')
    await wctx.close()

    // tidy: remove the two planner items from the shared local demo account
    const after = ((await call('GET', '/assignments', { token })).body?.data ?? []) as any[]
    for (const a of after.filter(a => a.title === webTask || a.title === mobTask)) await call('DELETE', `/assignments/${a.id}`, { token })

    const openTitles = api.assignments.filter((a: any) => !a.completed).map((a: any) => a.title as string)
    const result = {
      api: { ...api, assignments: api.assignments.length, openAssignments: openTitles.length },
      gpa: {
        apiPortal_D: api.portalGpa, apiLib_A: api.libGpa, apiProfile_B: { weighted: api.profile?.weightedGpa, unweighted: api.profile?.unweightedGpa },
        webDashboardTile: webTile, webDashboardNumbers: nums(webDash).slice(0, 8), webGradesNumbers: nums(webGrades).slice(0, 8),
        mobileTodayNumbers: nums(mobToday).slice(0, 8), mobileGradesNumbers: nums(mobGrades).slice(0, 8),
      },
      gradeList: api.current.map((c: any) => ({ course: c.name, avg: c.avg, onWeb: webGrades.includes(c.name), onMobile: mobGrades.includes(c.name) })),
      subViews: { web: webSub, mobile: mobSub },
      planner: {
        openDemoTitlesOnWeb: openTitles.filter((t: string) => webPlannerBefore.includes(t)).length, openDemoTitlesOnMobile: openTitles.filter((t: string) => mobPlanner.includes(t)).length, openTotal: openTitles.length,
        webTaskOnMobile: null as boolean | null, mobTaskOnWeb: webPlannerAfter.includes(mobTask), createdThenDeleted: after.filter(a => a.title === webTask || a.title === mobTask).length,
      },
      colleges: { api: api.colleges, onWeb: api.colleges.map((n: string) => webColleges.includes(n)), onMobile: api.colleges.map((n: string) => mobColleges.includes(n)) },
      profile: {
        api: { name: api.name, gradeLevel: api.profile?.gradeLevel, graduationYear: api.profile?.graduationYear },
        web: { name: Boolean(api.name) && webSettings.includes(api.name), grade: /\b\d{1,2}(st|nd|rd|th) grade|Grade \d{1,2}/i.exec(webSettings)?.[0] ?? null, classOf: /Class of \d{4}/.exec(webSettings)?.[0] ?? null },
        mobile: { name: Boolean(api.name) && mobSettings.includes(api.name), grade: /Grade \d{1,2}/i.exec(mobSettings)?.[0] ?? null, classOf: /Class of \d{4}/.exec(mobSettings)?.[0] ?? null },
      },
      webErrors,
    }
    // web->mobile: mobile planner was read before the web task existed? No: web task was created first.
    result.planner.webTaskOnMobile = mobPlanner.includes(webTask)
    fs.writeFileSync(path.join(qa.dir, 'p5-mf-demo-parity.json'), scrub(JSON.stringify(result, null, 2)))

    expect.soft(api.hacLoginRefused, 'demo account refuses HAC login (no HAC traffic)').toBe('DEMO_ACCOUNT')
    expect.soft(result.gradeList.map((g: { onWeb: boolean }) => g.onWeb), 'every course on web').toEqual(result.gradeList.map(() => true))
    expect.soft(result.gradeList.map((g: { onMobile: boolean }) => g.onMobile), 'every course on mobile').toEqual(result.gradeList.map(() => true))
    expect.soft(Object.entries(webSub).filter(([, v]) => v.errorUi || (v.status ?? 0) >= 400).map(([k]) => k), 'web grade sub-views render').toEqual([])
    expect.soft(Object.entries(mobSub).filter(([, v]) => !v.opened || v.redBox).map(([k]) => k), 'mobile grade sub-views open').toEqual([])
    expect.soft(result.planner.webTaskOnMobile, 'web task visible on mobile').toBe(true)
    expect.soft(result.planner.mobTaskOnWeb, 'mobile task visible on web').toBe(true)
    expect.soft(webErrors, 'no web page errors / 5xx').toEqual([])
  })
})
