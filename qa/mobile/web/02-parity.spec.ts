/**
 * Phase 5 — web vs mobile parity on ONE local qa+ account (seeded transcript, saved college, profile).
 *  - Web: Next.js app at WEB_BASE_URL (cookie mode), desktop 1440x900, in its own browser context.
 *  - Mobile: Expo web export (react-native-web, Pixel 7) sending its own X-Client-Platform header (run 1 rewrote it; BUG-040 fixed).
 *  - Planner both directions through the UIs: create on web -> visible on mobile; create on mobile -> visible on web.
 * MF_TEST_EMAIL parity is covered separately in 03-demo-account-parity.spec.ts (it is the app's demo
 * account, which serves canned HAC-shaped grades locally; prod rejected the supplied password). The
 * HAC-linked qa+ account could not be created because both valid-credential HAC links failed upstream
 * (REPORT P1), so this spec's grade list compares the not-linked state on both sides.
 */
import { Browser, Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { test, expect, uiLogin, dismissWhatsNew } from '../../web/fixtures'
import { createStudent, testNetIp } from '../../lib/accounts'
import { call, sql, sqlWrite } from '../../lib/api'
import { env } from '../../lib/env'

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
async function mobileLogin(page: Page, email: string, password: string) {
  await page.goto('/'); await settle(page)
  await stickyFill(page, [[page.getByPlaceholder('you@example.com').first(), email], [page.getByPlaceholder('Enter your password'), password]])
  await page.getByRole('button', { name: /^Sign in$/ }).click()
  await expect(page.getByPlaceholder('Enter your password')).toBeHidden({ timeout: 30_000 })
  await settle(page)
}
async function skipConnect(page: Page) { const s = page.getByText('Skip for now'); await s.waitFor({ timeout: 15_000 }).then(() => s.click()).catch(() => {}); await settle(page) }
async function tab(page: Page, name: string) {
  await page.getByRole('tab', { name: new RegExp(name, 'i') }).or(page.getByRole('link', { name: new RegExp(`^${name}`, 'i') })).or(page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') })).first().click({ timeout: 15_000 })
  await settle(page)
}
async function webPage(browser: Browser) {
  const ctx = await browser.newContext({ baseURL: env.webBase, viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'X-Forwarded-For': testNetIp() } })
  // same HAC guard as the fixture: the web context must never reach a school portal login
  await ctx.route(/\/(api\/)?integrations\/grades\/(hac|powerschool)\/login/, r => r.fulfill({ status: 401, contentType: 'application/json', body: '{"data":null,"error":{"code":"AUTH_ERROR","message":"guard"}}' }))
  return { ctx, page: await ctx.newPage() }
}
const COURSES = [
  { name: 'AP Calc BC', pct: 95, letter: 'A', credits: 1, type: 'AP' },
  { name: 'KAP English 10', pct: 92, letter: 'A', credits: 1, type: 'HONORS' },
  { name: 'Chemistry', pct: 85, letter: 'B', credits: 1, type: 'STANDARD' },
]

test.describe('parity: web vs mobile, same account', () => {
  // BUG-040 fixed: no X-Client-Platform rewrite any more; the app's own header is used.

  test('P5 GPA, grade list, planner (both directions), saved colleges, profile', async ({ page, browser, qa }) => {
    test.setTimeout(300_000)
    const s = await createStudent('parity-web-mobile', 'mobile-web')
    for (const c of COURSES) {
      const courseId = sqlWrite<{ id: number }>(
        `INSERT INTO "Course" ("userId", name, teacher, period, semester, "courseType", "creditHours", "updatedAt") VALUES (${s.id}, :'p0', 'QA', '1', 'Fall 2026', '${c.type}', ${c.credits}, now()) RETURNING id`, [c.name])[0].id
      sqlWrite(`INSERT INTO "Grade" ("courseId", "userId", "letterGrade", percentage, "gradingPeriod", "updatedAt") VALUES (${courseId}, ${s.id}, :'p0', ${c.pct}, 'CURRENT', now()) RETURNING id`, [c.letter])
    }
    await call('PATCH', '/students/me/profile', { token: s.token, body: { futureDecision: 'QA parity' } })
    const college = `QA Parity College ${Date.now()}`
    const saved = await call('POST', '/colleges', { token: s.token, body: { name: college } })
    const me = (await call('GET', '/students/me', { token: s.token })).body?.data
    const apiGpa = { lib: (await call('GET', '/grades', { token: s.token })).body?.data?.gpa ?? null, profile: { weighted: me?.profile?.weightedGpa ?? null, unweighted: me?.profile?.unweightedGpa ?? null }, portal: (await call('GET', '/integrations/grades/gpa', { token: s.token })).status }

    // ---------- WEB ----------
    const web = await webPage(browser)
    await uiLogin(web.page, s.email, env.qaPassword)
    await web.page.waitForTimeout(3000) // GPA tile count-up animation
    const webGpaTile = (await web.page.locator('.td-gv').allInnerTexts().catch(() => [])).join(' | ')
    await web.page.screenshot({ path: path.join(qa.dir, 'p5-web-dashboard.png'), fullPage: true })
    await web.page.goto('/grades'); await settle(web.page); await dismissWhatsNew(web.page, 1500)
    const webGrades = await web.page.locator('main').innerText().catch(() => '')
    await web.page.screenshot({ path: path.join(qa.dir, 'p5-web-grades.png'), fullPage: true })
    // planner: create on web through the UI
    const webTask = `QA web->mobile ${Date.now()}`
    await web.page.goto('/planner'); await settle(web.page); await dismissWhatsNew(web.page, 1500)
    await web.page.getByRole('button', { name: /Add task/ }).first().click()
    const tTitle = web.page.getByPlaceholder('Math homework')
    await tTitle.fill(webTask)
    const cls = web.page.locator('#pl-add-form select').first()
    if (await cls.isVisible().catch(() => false)) await cls.selectOption({ label: 'Other' }).catch(() => {})
    await web.page.getByPlaceholder('Enter the class name').fill('QA Class').catch(() => {})
    await web.page.locator('#pl-add-form input[type="date"]').last().fill(new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10))
    await web.page.locator('button[form="pl-add-form"]').click()
    await settle(web.page)
    const webTaskInDb = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "Assignment" WHERE "userId" = ${s.id} AND title = :'p0'`, [webTask])[0]?.n ?? 0
    await web.page.goto('/colleges'); await settle(web.page); await dismissWhatsNew(web.page, 1500)
    await web.page.getByRole('tab', { name: /^Colleges/ }).or(web.page.getByRole('button', { name: /^Colleges$/ })).first().click().catch(() => {})
    await settle(web.page)
    const webColleges = await web.page.locator('main').innerText().catch(() => '')
    await web.page.goto('/settings'); await settle(web.page); await dismissWhatsNew(web.page, 1500)
    const webSettings = await web.page.locator('main').innerText().catch(() => '')
    await web.page.screenshot({ path: path.join(qa.dir, 'p5-web-settings.png'), fullPage: true })

    // ---------- MOBILE ----------
    await mobileLogin(page, s.email, env.qaPassword)
    await skipConnect(page)
    const mobToday = await page.locator('body').innerText()
    await qa.shot('p5-mobile-today')
    await tab(page, 'Grades')
    const mobGrades = await page.locator('body').innerText()
    await qa.shot('p5-mobile-grades')
    await tab(page, 'Planner')
    const mobPlannerBefore = await page.locator('body').innerText()
    await qa.shot('p5-mobile-planner-web-task')
    // planner: create on mobile through the UI
    const mobTask = `QA mobile->web ${Date.now()}`
    await page.getByLabel('New task').first().click({ timeout: 10_000 })
    await stickyFill(page, [[page.getByLabel('Title', { exact: true }).first(), mobTask], [page.getByPlaceholder('2026-07-15'), new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10)]])
    await page.getByRole('button', { name: /^Create$/ }).or(page.getByText('Create', { exact: true })).first().click()
    await settle(page, 2500)
    await qa.shot('p5-mobile-planner-created')
    const mobTaskInDb = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "Assignment" WHERE "userId" = ${s.id} AND title = :'p0'`, [mobTask])[0]?.n ?? 0
    await tab(page, 'Future')
    await page.getByText(/^My colleges$/i).first().click({ timeout: 10_000 }).catch(() => {})
    await settle(page, 2500)
    await settle(page)
    const mobColleges = await page.locator('body').innerText()
    await qa.shot('p5-mobile-colleges')
    // settings / profile (gear or avatar on Today)
    await tab(page, 'Today')
    await page.getByLabel(/Settings|Profile|Account/i).first().click({ timeout: 8_000 }).catch(() => {})
    await settle(page)
    const mobSettings = await page.locator('body').innerText()
    await qa.shot('p5-mobile-settings')

    // web sees the mobile-created task
    await web.page.goto('/planner'); await settle(web.page, 2000)
    const webPlannerAfter = await web.page.locator('main').innerText().catch(() => '')
    await web.page.screenshot({ path: path.join(qa.dir, 'p5-web-planner-mobile-task.png'), fullPage: true })
    await web.ctx.close()

    const num = (t: string) => (t.match(/\b\d\.\d{1,2}\b/g) ?? [])
    const result = {
      api: { gpa: apiGpa, savedCollegeStatus: saved.status, profile: { name: me?.name, gradeLevel: me?.profile?.gradeLevel ?? null, graduationYear: me?.profile?.graduationYear ?? null } },
      gpa: { webDashboardTile: webGpaTile, mobileTodayNumbers: num(mobToday), mobileGradesNumbers: num(mobGrades), mobileShowsGpaError: /GPA could not be loaded|connect|portal/i.test(mobToday + mobGrades) },
      gradeList: { webShowsCourses: COURSES.map(c => webGrades.includes(c.name)), mobileShowsCourses: COURSES.map(c => mobGrades.includes(c.name)), webSample: webGrades.slice(0, 300), mobileSample: mobGrades.slice(0, 300) },
      planner: { webTaskInDb, webTaskOnMobile: mobPlannerBefore.includes(webTask), mobTaskInDb, mobTaskOnWeb: webPlannerAfter.includes(mobTask) },
      colleges: { onWeb: webColleges.includes(college), onMobile: mobColleges.includes(college) },
      profile: {
        nameOnWeb: Boolean(me?.name) && webSettings.includes(me.name), nameOnMobile: Boolean(me?.name) && mobSettings.includes(String(me.name).split(' ')[0]),
        gradeOnWeb: /\b\d{1,2}(st|nd|rd|th) grade|Grade \d{1,2}/i.exec(webSettings)?.[0] ?? null, gradeOnMobile: /Grade \d{1,2}/i.exec(mobSettings)?.[0] ?? null,
      },
    }
    fs.writeFileSync(path.join(qa.dir, 'p5-parity.json'), JSON.stringify(result, null, 2))
    expect.soft(result.planner.webTaskInDb, 'web UI created the task').toBe(1)
    expect.soft(result.planner.webTaskOnMobile, 'web task visible on mobile').toBe(true)
    expect.soft(result.planner.mobTaskInDb, 'mobile UI created the task').toBe(1)
    expect.soft(result.planner.mobTaskOnWeb, 'mobile task visible on web').toBe(true)
    expect.soft(result.colleges.onWeb, 'saved college on web').toBe(true)
    expect.soft(result.colleges.onMobile, 'saved college on mobile').toBe(true)
    expect.soft(result.gradeList.webShowsCourses, 'grade list parity').toEqual(result.gradeList.mobileShowsCourses)
  })
})
