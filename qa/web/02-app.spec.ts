/**
 * Web E2E, signed in: dashboard/GPA, grades + what-if, planner, colleges, AI chat (forced 500),
 * roadmap, settings persistence, school-portal unlink, and a smoke + axe pass over the other pages.
 * HAC: the browser can never reach HAC (fixture guard). The "linked" state for the unlink test is
 * created against qa/harness/fake-hac-server.cjs with a fake username (no Katy ISD traffic).
 */
import { spawn, ChildProcess } from 'child_process'
import fs from 'fs'
import path from 'path'
import { test, expect, uiLogin, dismissWhatsNew, RECORDED } from './fixtures'
import { createStudent, Session } from '../lib/accounts'
import { call, sql, sqlWrite } from '../lib/api'
import { env, QA_ROOT } from '../lib/env'

const TRANSCRIPT = [
  ['AP Calculus BC', 95, 'A', 1.0, 'AP'], ['KAP English 10', 92, 'A', 1.0, 'HONORS'], ['Chemistry', 85, 'B', 1.0, 'STANDARD'],
  ['Dual Credit Government', 88, 'B', 0.5, 'DUAL_CREDIT'], ['Spanish III', 75, 'C', 1.0, 'STANDARD'], ['Athletics', 98, 'A', 0.5, 'STANDARD'],
] as const

test.describe('signed-in app', () => {
  let s: Session
  test.beforeAll(async ({}, info) => {
    s = await createStudent(`web-app-${info.project.name}`, info.project.name, { name: `QA App ${Date.now()}` })
  })

  test('dashboard with seeded courses: GPA tile vs API GPA endpoints', async ({ page, qa }) => {
    const g = await createStudent(`web-gpa-${qa.project}`, qa.project, { name: `QA GPA ${Date.now()}` })
    for (const [i, [name, pct, letter, credits, type]] of TRANSCRIPT.entries()) {
      const cid = sqlWrite<{ id: number }>(`INSERT INTO "Course" ("userId", name, teacher, period, semester, "courseType", "creditHours", "updatedAt") VALUES (${g.id}, :'p0', 'QA Teacher', ${i + 1}, 'FALL', :'p1', ${credits}, now()) RETURNING id`, [name, type])[0].id
      sqlWrite(`INSERT INTO "Grade" ("courseId", "userId", "letterGrade", percentage, "gradingPeriod", "updatedAt") VALUES (${cid}, ${g.id}, :'p0', ${pct}, 'CURRENT', now()) RETURNING id`, [letter])
    }
    await call('PATCH', '/students/me/profile', { token: g.token, body: { futureDecision: 'QA' } })
    await uiLogin(page, g.email, env.qaPassword)
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForTimeout(3000) // GPA tile counts up (~900 ms); read the settled value
    await qa.shot('dashboard-seeded-gpa')
    const gpaTile = (await page.locator('.td-gv').allInnerTexts()).join(' / ') + ' | ' + ((await page.locator('text=/\\d+ courses?/').first().textContent().catch(() => '')) ?? '')
    const grades = await call('GET', '/grades', { token: g.token })
    const me = await call('GET', '/students/me', { token: g.token })
    const out = { dashboardGpaTileText: gpaTile.slice(0, 200), GET_grades_gpa: grades.body?.data?.gpa, students_me_weighted: me.body?.data?.profile?.weightedGpa, students_me_unweighted: me.body?.data?.profile?.unweightedGpa }
    fs.writeFileSync(path.join(qa.dir, 'gpa-dashboard-vs-api.json'), JSON.stringify(out, null, 2))
    const a = await qa.axe('dashboard')
    expect.soft(a.critical, `critical axe on dashboard: ${a.ids}`).toBe(0)
    expect.soft(gpaTile, 'dashboard shows a GPA for a student whose courses/grades are on file').toMatch(/\d\.\d/)
  })

  test('grades page (no school account) shows a clear empty state; what-if simulator renders', async ({ page, qa }) => {
    await uiLogin(page, s.email, env.qaPassword)
    await page.goto('/grades')
    await page.waitForLoadState('networkidle').catch(() => {})
    await qa.shot('grades-not-connected')
    const body = await page.locator('main, body').first().innerText()
    expect(body, 'empty state explains how to connect').toMatch(/connect/i)
    expect(body).not.toMatch(/undefined|NaN|\[object Object\]/)
    const a = await qa.axe('grades-empty')
    expect.soft(a.critical, `critical axe on grades: ${a.ids}`).toBe(0)
    await page.goto('/grades/what-if')
    await page.waitForLoadState('networkidle').catch(() => {})
    await qa.shot('grades-what-if')
    const w = await page.locator('main, body').first().innerText()
    expect.soft(w).not.toMatch(/undefined|NaN|\[object Object\]/)
    expect.soft(qa.consoleErrors.filter(e => !/401|Failed to load resource/.test(e)), 'console errors on grades/what-if').toEqual([])
  })

  test('planner: add a task via the sheet; double-clicking "Add task" creates one row', async ({ page, qa }) => {
    await uiLogin(page, s.email, env.qaPassword)
    await page.goto('/planner')
    await page.waitForLoadState('networkidle').catch(() => {})
    await qa.shot('planner-empty')
    const title = `QA web task ${qa.project} ${Date.now()}`
    await page.getByRole('button', { name: /Add task/ }).first().click()
    await page.getByPlaceholder('Math homework').fill(title)
    const cls = page.locator('#pl-add-form select').first()
    await cls.selectOption({ label: 'Other' })
    await page.getByPlaceholder('Enter the class name').fill('QA Class')
    const due = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)
    await page.locator('#pl-add-form input[type="date"]').last().fill(due)
    await qa.shot('planner-add-sheet')
    await page.locator('button[form="pl-add-form"]').dblclick()
    await page.waitForTimeout(2500)
    await qa.shot('planner-after-add')
    const rows = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "Assignment" WHERE "userId" = ${s.id} AND title = :'p0'`, [title])[0].n
    expect(rows, 'double-click on Add task must create exactly one assignment').toBe(1)
    await expect(page.getByText(title).first()).toBeVisible()
    const a = await qa.axe('planner')
    expect.soft(a.critical, `critical axe on planner: ${a.ids}`).toBe(0)
  })

  test('colleges: search shows results or a clean error (College Scorecard is unreachable here)', async ({ page, qa }) => {
    await uiLogin(page, s.email, env.qaPassword)
    await page.goto('/colleges')
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.getByRole('tab', { name: 'Colleges' }).or(page.getByRole('link', { name: /^Colleges$/ })).or(page.getByRole('button', { name: /^Colleges$/ })).first().click()
    await page.waitForLoadState('networkidle').catch(() => {})
    await qa.shot('colleges')
    const searchResp = page.waitForResponse(r => /\/api\/colleges\/search/.test(r.url()), { timeout: 30_000 }).catch(() => null)
    await page.getByLabel('Search colleges').fill('Rice')
    const resp = await searchResp
    await page.waitForTimeout(1500)
    await qa.shot('colleges-search-rice')
    const text = await page.locator('body').innerText()
    fs.writeFileSync(path.join(qa.dir, 'colleges-search.json'), JSON.stringify({ apiStatus: resp?.status() ?? null }, null, 2))
    expect(text).not.toMatch(/undefined|\[object Object\]|Internal server error/i)
    const a = await qa.axe('colleges')
    expect.soft(a.critical, `critical axe on colleges: ${a.ids}`).toBe(0)
    expect.soft(resp?.status(), 'college search API status').toBeLessThan(500)
  })

  test('AI chat: empty prompt cannot be sent; a forced 500 shows an error and the chat stays usable', async ({ page, qa }) => {
    qa.aiChatMock = { status: 500, body: RECORDED.aiChat.body }
    await uiLogin(page, s.email, env.qaPassword)
    await page.goto('/ai')
    await page.waitForLoadState('networkidle').catch(() => {})
    await qa.shot('ai-chat-empty')
    const input = page.getByLabel(/Message Futurely AI|Message the Agent/).first()
    const send = page.getByRole('button', { name: 'Send message' })
    await expect(send, 'send disabled for empty prompt').toBeDisabled()
    await input.fill('   ')
    await expect(send, 'send disabled for whitespace prompt').toBeDisabled()
    await input.fill('What should I study tonight?')
    await send.click()
    await page.waitForTimeout(2500)
    await qa.shot('ai-chat-forced-500')
    const body = await page.locator('body').innerText()
    expect(qa.intercepted.some(i => i.startsWith('AI-CHAT')), 'chat POST went to the mocked 500').toBe(true)
    expect(body).not.toMatch(/\[object Object\]|undefined/)
    expect.soft(body, 'UI tells the student something went wrong').toMatch(/wrong|error|try again|unavailable|couldn.t/i)
    await expect(input, 'input usable after the error').toBeEnabled()
    const a = await qa.axe('ai-chat')
    expect.soft(a.critical, `critical axe on AI chat: ${a.ids}`).toBe(0)
  })

  test('roadmap renders with the rule-based insights response', async ({ page, qa }) => {
    await uiLogin(page, s.email, env.qaPassword)
    await page.goto('/roadmap')
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForTimeout(1500)
    await qa.shot('roadmap')
    const body = await page.locator('body').innerText()
    expect(body).not.toMatch(/\[object Object\]|undefined|NaN/)
    const a = await qa.axe('roadmap')
    expect.soft(a.critical, `critical axe on roadmap: ${a.ids}`).toBe(0)
  })

  test('settings: Future plan persists across reload', async ({ page, qa }) => {
    await uiLogin(page, s.email, env.qaPassword)
    await page.goto('/settings')
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.locator('#st-plan').selectOption('Trade or technical school')
    await page.getByRole('button', { name: /^Save$/ }).first().click()
    await page.waitForTimeout(1500)
    await page.reload()
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.locator('#st-plan')).toHaveValue('Trade or technical school')
    await qa.shot('settings-persisted')
    const a = await qa.axe('settings')
    expect.soft(a.critical, `critical axe on settings: ${a.ids}`).toBe(0)
  })

  test('settings: unlink a connected school portal (fake HAC link, no Katy ISD traffic)', async ({ page, qa }) => {
    const u = await createStudent(`web-unlink-${qa.project}`, qa.project)
    const fake: ChildProcess = spawn('node', [path.join(QA_ROOT, 'harness/fake-hac-server.cjs')], { stdio: ['ignore', 'pipe', 'pipe'] })
    try {
      await new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error('fake HAC start')), 10_000); fake.stdout!.on('data', d => { if (String(d).includes('listening')) { clearTimeout(t); res() } }) })
      const link = await call('POST', '/integrations/grades/hac/login', { token: u.token, body: { baseUrl: 'http://fake-hac.qa.test/', username: `QAFAKE${qa.project.length}`, password: 'qa-fake-password-not-real' } })
      expect(link.status, 'fake link').toBe(200)
      await uiLogin(page, u.email, env.qaPassword)
      await page.goto('/settings')
      await page.waitForLoadState('networkidle').catch(() => {})
      await qa.shot('settings-portal-connected')
      page.once('dialog', d => d.accept())
      await page.getByRole('button', { name: /^Disconnect$/ }).first().click()
      await page.waitForTimeout(2000)
      await qa.shot('settings-portal-after-disconnect')
      const rows = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "SchoolConnection" WHERE "userId" = ${u.id}`)[0].n
      expect(rows, 'school connection row removed').toBe(0)
      await expect(page.getByRole('button', { name: 'Connect portal' })).toBeVisible()
    } finally { fake.kill('SIGTERM') }
  })

  test('smoke + axe: feed, sets, marketplace, play, classroom, AI activity', async ({ page, qa }) => {
    await uiLogin(page, s.email, env.qaPassword)
    const summary: Record<string, unknown> = {}
    for (const route of ['/feed', '/sets', '/marketplace', '/play', '/classroom', '/ai/activity']) {
      const before = qa.consoleErrors.length
      const r = await page.goto(route)
      await page.waitForLoadState('networkidle').catch(() => {})
      await dismissWhatsNew(page, 1_000)
      const name = route.replace(/\//g, '-').slice(1)
      await qa.shot(`smoke-${name}`)
      const a = await qa.axe(name)
      const text = await page.locator('body').innerText()
      summary[route] = { status: r?.status(), finalUrl: new URL(page.url()).pathname, axeSerious: a.serious, axeCritical: a.critical, axeIds: a.ids, brokenText: /\[object Object\]|undefined|NaN/.test(text), newConsoleErrors: qa.consoleErrors.slice(before) }
      expect.soft(a.critical, `critical axe on ${route}: ${a.ids}`).toBe(0)
      expect.soft(/\[object Object\]|\bundefined\b|\bNaN\b/.test(text), `broken text on ${route}`).toBe(false)
    }
    fs.writeFileSync(path.join(qa.dir, 'smoke-summary.json'), JSON.stringify(summary, null, 2))
  })
})
