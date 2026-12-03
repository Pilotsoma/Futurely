/**
 * Shared fixture for web E2E (also reused by qa/mobile/web).
 *  - Fresh X-Forwarded-For per test (Next forwards it, backend trusts it) so per-IP rate limits do not
 *    bleed between tests.
 *  - HARD GUARD: every HAC / PowerSchool / ClassLink login request from the browser is intercepted and
 *    answered with a response recorded from the real backend earlier in this run. The HAC login budget
 *    (3) was spent in the API phase, so no browser test may reach HAC.
 *  - AI generation endpoints are answered with the response the real backend gave in this environment
 *    (no provider key), so AI call counts stay within the 3-per-endpoint budget.
 *  - Console errors, page errors, failed requests and 5xx responses are recorded per test to
 *    artifacts/web/<project>/logs/<test>.json.
 */
import { test as base, expect, Page, Route } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import fs from 'fs'
import path from 'path'
import { testNetIp } from '../lib/accounts'
import { mask, QA_ROOT } from '../lib/env'

export type Mock = { status: number; body: unknown }
export const RECORDED = {
  hacInvalid: { status: 401, body: { data: null, error: { code: 'AUTH_ERROR', message: 'Invalid credentials. Please check your username and password.' } } },
  hacUpstream500: { status: 502, body: { data: null, error: { code: 'LOGIN_FAILED', message: 'Could not reach the school portal. Please try again later.' } } },
  aiChat: { status: 500, body: { data: null, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } } },
  collegeInsights: { status: 503, body: { data: null, error: { message: 'Insights temporarily unavailable' } } },
  roadmapInsights: { status: 200, body: { data: { milestones: [
    { grade: 9, label: 'Explore interests, build strong foundations', done: false },
    { grade: 10, label: 'Challenge yourself — consider AP or Honors courses', done: false },
    { grade: 11, label: 'SAT/ACT prep, start college research', done: false },
    { grade: 12, label: 'Apply to colleges, finalize your plans', done: false },
  ] } } },
  aiUnavailable: { status: 503, body: { data: null, error: { code: 'AI_UNAVAILABLE', message: 'AI features are temporarily unavailable.' } } },
} satisfies Record<string, Mock>

export interface QA {
  project: string
  ip: string
  dir: string
  hacMock: Mock
  aiChatMock: Mock
  intercepted: string[]
  consoleErrors: string[]
  failedRequests: string[]
  shot(name: string, opts?: { fullPage?: boolean }): Promise<string>
  axe(name: string): Promise<{ serious: number; critical: number; ids: string[] }>
  noHorizontalScroll(): Promise<boolean>
}

const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 80)

export const test = base.extend<{ qa: QA }>({
  qa: [async ({ page, context }, use, testInfo) => {
    const project = testInfo.project.name
    // QA_WEB_ARTIFACTS_DIR keeps a second run (e.g. against a production build) from overwriting the first.
    const webRoot = process.env.QA_WEB_ARTIFACTS_DIR || 'artifacts/web'
    const dir = path.join(QA_ROOT, project === 'mobile-web' ? 'artifacts/mobile' : `${webRoot}/${project}`)
    fs.mkdirSync(path.join(dir, 'logs'), { recursive: true })
    const ip = testNetIp()
    await context.setExtraHTTPHeaders({ 'X-Forwarded-For': ip })
    const qa: QA = {
      project, ip, dir,
      hacMock: RECORDED.hacInvalid,
      aiChatMock: RECORDED.aiChat,
      intercepted: [], consoleErrors: [], failedRequests: [],
      async shot(name, opts) {
        const file = path.join(dir, `${slug(name)}.png`)
        await page.screenshot({ path: file, fullPage: opts?.fullPage ?? true, animations: 'disabled' }).catch(() => page.screenshot({ path: file }))
        return path.relative(QA_ROOT, file)
      },
      async axe(name) {
        // @axe-core/playwright types Page from its own playwright-core copy; same runtime object.
        const axePage = page as unknown as ConstructorParameters<typeof AxeBuilder>[0]['page']
        // Before measuring:
        // 1. Cancel orphaned CSS animations. qa.shot() uses animations:'disabled', which cancels infinite
        //    animations and then replays them by script. A replayed animation is no longer tied to CSS, so when
        //    React reuses a skeleton's DOM node for real content, the skeleton's pulse stays on that content
        //    (seen on the Colleges GPA card). No user's browser does this. Real CSS animations are kept.
        // 2. Jump finite entrance animations (fades, pop-ins) to their end state, so contrast is measured on
        //    the colours the user settles on. Infinite ones throw; skip them.
        await page.evaluate(() => document.getAnimations().forEach(a => {
          const name = (a as CSSAnimation).animationName
          const target = (a.effect as KeyframeEffect | null)?.target as Element | null
          if (name && target && !getComputedStyle(target).animationName.split(/,\s*/).includes(name)) { a.cancel(); return }
          try { a.finish() } catch { /* infinite */ }
        })).catch(() => {})
        const r = await new AxeBuilder({ page: axePage }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
        const bad = r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
        const out = bad.map(v => ({
          id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length,
          sample: v.nodes.slice(0, 3).map(n => n.target.join(' ')),
          // Colour pairs, so contrast failures can be traced to a token or a hard-coded value.
          ...(v.id === 'color-contrast'
            ? { colors: v.nodes.slice(0, 8).map(n => ({ target: n.target.join(' '), data: n.any[0]?.data ?? null })) }
            : {}),
        }))
        fs.writeFileSync(path.join(dir, `axe-${slug(name)}.json`), JSON.stringify({ url: page.url(), violations: out }, null, 2))
        return { serious: bad.filter(v => v.impact === 'serious').length, critical: bad.filter(v => v.impact === 'critical').length, ids: bad.map(v => v.id) }
      },
      async noHorizontalScroll() {
        return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
      },
    }
    const fulfill = (route: Route, m: Mock, tag: string) => {
      qa.intercepted.push(`${tag} ${route.request().method()} ${new URL(route.request().url()).pathname}`)
      return route.fulfill({ status: m.status, contentType: 'application/json', body: JSON.stringify(m.body) })
    }
    // HAC / school-portal guard (never reaches the backend)
    await context.route(/\/(api\/)?integrations\/grades\/(hac|powerschool)\/login/, r => fulfill(r, qa.hacMock, 'HAC-GUARD'))
    await context.route(/\/(api\/)?integrations\/classlink\/connect/, r => fulfill(r, RECORDED.hacInvalid, 'CLASSLINK-GUARD'))
    // AI generation endpoints
    await context.route(/\/(api\/)?ai\/chat(\?|$)/, r => r.request().method() === 'POST' ? fulfill(r, qa.aiChatMock, 'AI-CHAT') : r.continue())
    await context.route(/\/(api\/)?ai\/study-plan/, r => fulfill(r, RECORDED.aiUnavailable, 'AI-STUDY-PLAN'))
    await context.route(/\/(api\/)?roadmap\/insights/, r => fulfill(r, RECORDED.roadmapInsights, 'AI-ROADMAP'))
    await context.route(/\/(api\/)?colleges\/\d+\/insights/, r => fulfill(r, RECORDED.collegeInsights, 'AI-COLLEGE-INSIGHTS'))
    await context.route(/\/(api\/)?(parent|counselor)\/students\/\d+\/chat$/, r => r.request().method() === 'POST' ? fulfill(r, RECORDED.aiUnavailable, 'AI-ROLE-CHAT') : r.continue())

    page.on('console', m => { if (m.type() === 'error') qa.consoleErrors.push(m.text().slice(0, 400)) })
    page.on('pageerror', e => qa.consoleErrors.push(`pageerror: ${e.message.slice(0, 400)}`))
    page.on('requestfailed', r => { const f = r.failure()?.errorText ?? ''; if (!/ERR_ABORTED/.test(f)) qa.failedRequests.push(`FAILED ${r.method()} ${r.url()} ${f}`) })
    page.on('response', r => { if (r.status() >= 500) qa.failedRequests.push(`${r.status()} ${r.request().method()} ${r.url()}`) })

    await use(qa)

    fs.writeFileSync(path.join(dir, 'logs', `${slug(testInfo.titlePath.slice(1).join(' '))}.json`), mask(JSON.stringify({
      test: testInfo.title, status: testInfo.status, intercepted: qa.intercepted,
      consoleErrors: qa.consoleErrors, failedRequests: qa.failedRequests,
    }, null, 2)))
  }, { auto: true }],
})
export { expect }

/** Log in through the real login form. */
export async function uiLogin(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.waitForLoadState('networkidle').catch(() => {})
  const emailIn = page.getByPlaceholder('you@example.com').first()
  const pwIn = page.locator('input[type="password"]').first()
  // fill can race React hydration (controlled inputs get reset); retry until the values stick
  for (let i = 0; i < 5; i++) {
    await emailIn.fill(email); await pwIn.fill(password)
    await page.waitForTimeout(200)
    if ((await emailIn.inputValue()) === email && (await pwIn.inputValue()) === password) break
  }
  await page.getByRole('button', { name: /^Log In$/ }).last().click()
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 })
  await dismissWhatsNew(page)
}

/** New accounts get a "What's New" modal that blocks the page until dismissed (stored client-side). */
export async function dismissWhatsNew(page: Page, timeout = 6_000) {
  const got = page.getByRole('button', { name: 'Got it' })
  await got.waitFor({ state: 'visible', timeout }).then(() => got.click()).catch(() => {})
}

/** Sign out through the account menu (falls back to the shell's Log out button). */
export async function uiLogout(page: Page) {
  const menu = page.getByRole('button', { name: 'Account menu' })
  if (await menu.isVisible().catch(() => false)) {
    await menu.click()
    await page.getByRole('menuitem', { name: /Sign out/ }).click()
  } else {
    await page.getByRole('button', { name: /Log out|Sign out/ }).first().click()
  }
  await page.waitForURL(/\/login/, { timeout: 30_000 })
}
