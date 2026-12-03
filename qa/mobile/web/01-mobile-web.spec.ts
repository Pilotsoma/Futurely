/**
 * Mobile (Android stand-in): the Expo app (nextstep-mobile) exported for web and driven at Pixel 7 size.
 * No Android emulator is possible in this container (no KVM / Android SDK), so this exercises the same
 * React Native screens, navigation and API client through react-native-web. Native-only behaviour
 * (back button, backgrounding, keyboard insets, adb logcat, native crashes) is listed as NOT TESTED.
 * Maestro flows for a real emulator are in qa/mobile/maestro/.
 * The same fixture as web applies: HAC/ClassLink logins are intercepted, AI endpoints are mocked.
 */
import { Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { test, expect, RECORDED } from '../../web/fixtures'
import { createStudent, newQaEmail, readOtpFromLog, recordAccount, Session } from '../../lib/accounts'
import { call, sql, sqlWrite } from '../../lib/api'
import { env } from '../../lib/env'

const TABS = ['Today', 'Grades', 'Planner', 'Study', 'Future']
const redBox = (t: string) => /Uncaught|Unhandled|TypeError|ReferenceError|Something went wrong|Render Error/i.test(t)

async function settle(page: Page, ms = 1500) { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(ms) }
async function stickyFill(page: Page, pairs: Array<[ReturnType<Page['locator']>, string]>) {
  // react-native-web re-renders after fonts/hydration and can drop early input; retry until values stick
  for (let i = 0; i < 6; i++) {
    for (const [l, v] of pairs) await l.fill(v)
    await page.waitForTimeout(300)
    let ok = true
    for (const [l, v] of pairs) if ((await l.inputValue()) !== v) ok = false
    if (ok) return
  }
}
async function mobileLogin(page: Page, email: string, password: string) {
  await page.goto('/')
  await settle(page)
  await stickyFill(page, [[page.getByPlaceholder('you@example.com').first(), email], [page.getByPlaceholder('Enter your password'), password]])
  await page.getByRole('button', { name: /^Sign in$/ }).click()
  await expect(page.getByPlaceholder('Enter your password')).toBeHidden({ timeout: 30_000 })
  await settle(page)
}
async function skipConnect(page: Page) {
  const skip = page.getByText('Skip for now')
  await skip.waitFor({ timeout: 15_000 }).then(() => skip.click()).catch(() => {})
  await settle(page)
}
async function tab(page: Page, name: string) {
  await page.getByRole('tab', { name: new RegExp(name, 'i') }).or(page.getByRole('link', { name: new RegExp(`^${name}`, 'i') })).or(page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') })).first().click({ timeout: 15_000 })
  await settle(page)
}

test.describe('mobile app (react-native-web, Pixel 7 size)', () => {
  // Run 1 rewrote X-Client-Platform to "mobile" here to work around BUG-040 (the web build sent "web",
  // got cookie mode and could not stay signed in). The fix makes the client always send "mobile", so the
  // rewrite is gone: these tests now exercise the header the app really sends, and assert it.
  let platformHeaders: string[] = []
  test.beforeEach(async ({ page }) => {
    platformHeaders = []
    page.on('request', r => { if (r.url().startsWith('http://localhost:3001/')) platformHeaders.push(r.headers()['x-client-platform'] ?? '(none)') })
  })
  test.afterEach(() => {
    expect.soft([...new Set(platformHeaders)].filter(h => h !== 'mobile'), 'BUG-040: every API request from the mobile build says X-Client-Platform: mobile').toEqual([])
  })
  test('M1 cold launch: first screen renders, no red box', async ({ page, qa }) => {
    const t0 = Date.now()
    await page.goto('/')
    await expect(page.getByPlaceholder('you@example.com').first()).toBeVisible({ timeout: 30_000 })
    const ms = Date.now() - t0
    await qa.shot('m1-cold-launch')
    const text = await page.locator('body').innerText()
    expect(redBox(text), 'no error screen on launch').toBe(false)
    expect.soft(qa.consoleErrors.filter(e => !/favicon/.test(e)), 'console errors on launch').toEqual([])
    fs.writeFileSync(path.join(qa.dir, 'm1-launch.json'), JSON.stringify({ firstScreenMs: ms }, null, 2))
  })

  test('M2 signup (new qa+ account) -> logout -> login', async ({ page, qa }) => {
    test.setTimeout(180_000)
    const email = newQaEmail()
    recordAccount({ email, purpose: 'mobile-web-signup', platform: 'mobile-web', createdAt: new Date().toISOString() })
    await page.goto('/')
    await settle(page)
    await page.getByText('Create account').first().click()
    await stickyFill(page, [[page.getByPlaceholder('YYYY-MM-DD'), '2008-05-14']])
    await qa.shot('m2-signup-dob')
    await page.getByRole('button', { name: /^Continue$/ }).click()
    await page.getByPlaceholder('What should we call you?').fill(`QA Mobile ${Date.now()}`)
    await page.getByPlaceholder('you@example.com').last().fill(email)
    await page.getByPlaceholder('At least 8 characters').fill(env.qaPassword)
    await page.getByRole('button', { name: /Send verification code/ }).click()
    const otp = await readOtpFromLog(email, 20_000)
    await page.getByPlaceholder('6-digit code').fill(otp)
    await qa.shot('m2-signup-account')
    await page.getByRole('button', { name: /^Continue$/ }).click()
    for (const l of ['Terms of Service', 'Privacy Policy']) await page.getByRole('checkbox', { name: new RegExp(l) }).or(page.getByText(l, { exact: false })).first().click()
    await qa.shot('m2-signup-terms')
    await page.getByRole('button', { name: /Create my account/ }).click()
    await settle(page, 3000)
    await qa.shot('m2-after-signup')
    const id = sql<{ id: number }>(`SELECT id FROM "User" WHERE email = :'p0'`, [email])[0]?.id
    recordAccount({ email, id, purpose: 'mobile-web-signup', platform: 'mobile-web', createdAt: new Date().toISOString() })
    expect(id, 'account created').toBeTruthy()
    const status = sql<{ s: string; dob: boolean }>(`SELECT "accountStatus"::text AS s, ("dateOfBirth" IS NOT NULL) AS dob FROM "User" WHERE id = ${id}`)[0]
    const dobGate = await page.getByText('Confirm your date of birth').isVisible().catch(() => false)
    fs.writeFileSync(path.join(qa.dir, 'm2-signup-gate.json'), JSON.stringify({ dbAccountStatus: status.s, dbHasDob: status.dob, shownConfirmDobScreen: dobGate }, null, 2))
    expect.soft(dobGate, 'new ACTIVE account (DOB already given) should not see "Confirm your date of birth"').toBe(false)
    if (dobGate) {
      await page.getByPlaceholder('YYYY-MM-DD').fill('2008-05-14')
      await page.getByRole('button', { name: /Confirm date of birth/ }).click()
      await settle(page, 2500)
      await qa.shot('m2-after-dob-confirm')
    }
    // new account lands on Connect School (forced) -> skip
    await expect(page.getByText('Skip for now')).toBeVisible({ timeout: 20_000 })
    await qa.shot('m2-connect-school-gate')
    await skipConnect(page)
    await qa.shot('m2-home-after-skip')
    // logout: Settings is reached from the header on Today
    await page.getByRole('button', { name: /settings|account|profile/i }).first().click().catch(() => {})
    await settle(page)
    const signOut = page.getByRole('button', { name: /Sign out|Log out/i }).first()
    await signOut.scrollIntoViewIfNeeded().catch(() => {})
    await signOut.click()
    page.once('dialog', d => d.accept())
    await page.getByRole('button', { name: /^(Sign out|Log out)$/i }).last().click({ timeout: 3000 }).catch(() => {})
    await expect(page.getByPlaceholder('Enter your password')).toBeVisible({ timeout: 20_000 })
    await qa.shot('m2-after-logout')
    await mobileLogin(page, email, env.qaPassword)
    await settle(page, 2500)
    await qa.shot('m2-relogin')
    expect(redBox(await page.locator('body').innerText())).toBe(false)
  })

  test('M4 login errors: wrong password, empty fields, no network', async ({ page, context, qa }) => {
    const s = await createStudent('mobile-web-login-errors', 'mobile-web')
    await page.goto('/')
    await settle(page)
    await page.getByRole('button', { name: /^Sign in$/ }).click()
    await page.waitForTimeout(800)
    await qa.shot('m4-empty-fields')
    const emptyText = await page.locator('body').innerText()
    await stickyFill(page, [[page.getByPlaceholder('you@example.com').first(), s.email], [page.getByPlaceholder('Enter your password'), 'wrong-password-123']])
    await page.getByRole('button', { name: /^Sign in$/ }).click()
    await page.waitForTimeout(2000)
    await qa.shot('m4-wrong-password')
    const wrongText = await page.locator('body').innerText()
    await context.setOffline(true)
    await page.getByPlaceholder('Enter your password').fill(env.qaPassword)
    await page.getByRole('button', { name: /^Sign in$/ }).click()
    await page.waitForTimeout(4000)
    await qa.shot('m4-no-network')
    const offText = await page.locator('body').innerText()
    await context.setOffline(false)
    fs.writeFileSync(path.join(qa.dir, 'm4-login-errors.json'), JSON.stringify({ empty: emptyText.match(/[^\n]*(required|enter|email|password)[^\n]*/i)?.[0], wrong: wrongText.match(/[^\n]*(invalid|incorrect|attempt)[^\n]*/i)?.[0], offline: offText.match(/[^\n]*(network|offline|connect|reach|internet|failed)[^\n]*/i)?.[0] }, null, 2))
    expect.soft(wrongText, 'wrong password shows an error').toMatch(/invalid|incorrect/i)
    expect.soft(wrongText, 'mobile login error reveals the account exists').not.toMatch(/attempts? remaining/i)
    expect.soft(offText, 'offline login shows a network message').toMatch(/network|offline|connect|reach|internet/i)
  })

  test('M5/M10 five tabs render, scroll to bottom, rotate to landscape', async ({ page, qa }) => {
    const s = await createStudent('mobile-web-tabs', 'mobile-web')
    await mobileLogin(page, s.email, env.qaPassword)
    await skipConnect(page)
    const summary: Record<string, unknown> = {}
    for (const t of TABS) {
      await tab(page, t)
      await qa.shot(`m5-tab-${t}`)
      await page.mouse.wheel(0, 20000); await page.waitForTimeout(600)
      await qa.shot(`m5-tab-${t}-bottom`, { fullPage: false })
      await page.setViewportSize({ width: 915, height: 412 }); await page.waitForTimeout(800)
      await qa.shot(`m10-tab-${t}-landscape`, { fullPage: false })
      await page.setViewportSize({ width: 412, height: 915 }); await page.waitForTimeout(400)
      const text = await page.locator('body').innerText()
      summary[t] = { redBox: redBox(text), brokenText: /\[object Object\]|\bundefined\b|\bNaN\b/.test(text), chars: text.length }
      expect.soft(redBox(text), `${t}: no error screen`).toBe(false)
      expect.soft(/\[object Object\]|\bundefined\b|\bNaN\b/.test(text), `${t}: no broken text`).toBe(false)
    }
    fs.writeFileSync(path.join(qa.dir, 'm5-tabs.json'), JSON.stringify(summary, null, 2))
  })

  test('M6 HAC connect via mobile UI: errors are clean (guarded; HAC budget spent in API phase)', async ({ page, qa }) => {
    const s = await createStudent('mobile-web-hac-ui', 'mobile-web')
    await mobileLogin(page, s.email, env.qaPassword)
    await expect(page.getByText('Skip for now')).toBeVisible({ timeout: 20_000 })
    const out: Record<string, string> = {}
    for (const [label, mock] of [['invalid', RECORDED.hacInvalid], ['upstream-500', RECORDED.hacUpstream500]] as const) {
      qa.hacMock = mock
      await page.getByPlaceholder('e.g. Katy ISD').fill('Katy')
      await page.getByText(/^Katy ISD/).first().click().catch(() => {})
      await page.getByLabel('Username').fill('QAFAKE00').catch(async () => { await page.locator('input').nth(1).fill('QAFAKE00') })
      await page.locator('input[type="password"]').last().fill('qa-not-a-real-password')
      await page.getByRole('button', { name: /Connect securely/ }).click()
      await page.waitForTimeout(2500)
      await qa.shot(`m6-hac-${label}`)
      const bodyText = await page.locator('body').innerText()
      out[label] = bodyText.match(/[^\n]*(Invalid credentials|Could not reach|try again)[^\n]*/i)?.[0] ?? '(none)'
      out[`${label}-hacPosts`] = String(qa.intercepted.filter(i => i.startsWith('HAC-GUARD')).length)
    }
    fs.writeFileSync(path.join(qa.dir, 'm6-hac-ui.json'), JSON.stringify({ ...out, intercepted: qa.intercepted }, null, 2))
    expect(qa.intercepted.filter(i => i.startsWith('HAC-GUARD')).length).toBeGreaterThanOrEqual(2)
    expect.soft(Number(out['invalid-hacPosts']), 'one tap with wrong HAC credentials must send ONE HAC login (client retries 401 after a token refresh)').toBe(1)
    expect.soft(out.invalid).toMatch(/Invalid credentials/i)
    expect.soft(out['upstream-500']).toMatch(/Could not reach|school portal|try again/i)
  })

  test('M7 GPA, planner, colleges, AI chat on mobile', async ({ page, qa }) => {
    const s = await createStudent('mobile-web-features', 'mobile-web')
    await mobileLogin(page, s.email, env.qaPassword)
    await skipConnect(page)
    // Planner: add a task (UI if possible), and a task created on "web" (API) must show up here
    const webTitle = `QA parity from web ${Date.now()}`
    await call('POST', '/assignments', { token: s.token, body: { title: webTitle, subject: 'QA', dueDate: new Date(Date.now() + 2 * 864e5).toISOString() } })
    await tab(page, 'Planner')
    await page.reload(); await settle(page, 2500)
    await skipConnect(page)
    await tab(page, 'Planner')
    await qa.shot('m7-planner')
    const plannerText = await page.locator('body').innerText()
    // Colleges via Future tab
    await tab(page, 'Future')
    await page.getByText(/Colleges/).first().click({ timeout: 10_000 }).catch(() => {})
    await settle(page)
    await qa.shot('m7-colleges')
    // AI chat with forced 500
    qa.aiChatMock = RECORDED.aiChat
    await page.goto('/')
    await settle(page)
    await skipConnect(page)
    const aiEntry = page.getByRole('button', { name: /AI|Ask|Futurely AI|chat/i }).first()
    await aiEntry.click({ timeout: 10_000 }).catch(() => {})
    await settle(page)
    const input = page.getByPlaceholder(/ask|message/i).first()
    let chatText = ''
    if (await input.isVisible().catch(() => false)) {
      await input.fill('What should I study tonight?')
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: /send/i }).first().click({ timeout: 5_000 }).catch(() => {})
      await page.waitForTimeout(2500)
      chatText = await page.locator('body').innerText()
    }
    await qa.shot('m7-ai-chat-forced-500')
    fs.writeFileSync(path.join(qa.dir, 'm7-features.json'), JSON.stringify({ webTaskVisibleOnMobile: plannerText.includes(webTitle), aiChatReached: Boolean(chatText), aiErrorShown: /wrong|error|try again|try sending|trouble connecting|unavailable/i.test(chatText), headerSaysConnectionIssue: /Connection issue/.test(chatText), intercepted: qa.intercepted }, null, 2))
    expect.soft(plannerText.includes(webTitle), 'planner item created on web (API) appears on mobile').toBe(true)
  })

  test('M8/M11 relaunch keeps the session; offline mid-session shows an offline state', async ({ page, context, qa }) => {
    const s = await createStudent('mobile-web-relaunch', 'mobile-web')
    await mobileLogin(page, s.email, env.qaPassword)
    await skipConnect(page)
    await page.reload(); await settle(page, 2500)
    await qa.shot('m8-after-relaunch')
    const stillIn = !(await page.getByPlaceholder('Enter your password').isVisible().catch(() => false))
    expect.soft(stillIn, 'user stays logged in after relaunch').toBe(true)
    await context.setOffline(true)
    await tab(page, 'Planner').catch(() => {})
    await page.waitForTimeout(5000)
    await qa.shot('m11-offline-mid-session')
    const text = await page.locator('body').innerText()
    await context.setOffline(false)
    fs.writeFileSync(path.join(qa.dir, 'm11-offline.json'), JSON.stringify({ stillLoggedInAfterRelaunch: stillIn, offlineText: text.slice(0, 400) }, null, 2))
    expect.soft(text.trim().length, 'not a blank screen offline').toBeGreaterThan(20)
  })
})
