/**
 * Web E2E: landing, signup (UI), login/logout, protected routes, password reset modal.
 * Runs on web-desktop (1440x900), web-pixel7, web-iphone14 (iPhone viewport/UA on Chromium).
 */
import { test, expect, uiLogin, uiLogout, dismissWhatsNew, RECORDED } from './fixtures'
import { createStudent, newQaEmail, readOtpFromLog, recordAccount } from '../lib/accounts'
import { env } from '../lib/env'
import { call, sql } from '../lib/api'

test.describe('public + auth', () => {
  test('landing page renders, links to login, fits the viewport', async ({ page, qa }) => {
    const r = await page.goto('/')
    expect(r?.status()).toBe(200)
    await expect(page.locator('h1').first()).toBeVisible()
    await qa.shot('landing')
    const toLogin = page.locator('a[href*="/login"]').first()
    await expect(toLogin).toBeVisible()
    expect.soft(await qa.noHorizontalScroll(), 'landing has no horizontal scroll').toBe(true)
    const a = await qa.axe('landing')
    expect.soft(a.critical, `critical axe violations on landing: ${a.ids.join(',')}`).toBe(0)
    expect.soft(qa.consoleErrors, 'console errors on landing').toEqual([])
  })

  test('login page renders and is accessible', async ({ page, qa }) => {
    await page.goto('/login')
    await expect(page.getByPlaceholder('you@example.com').first()).toBeVisible()
    await qa.shot('login')
    expect.soft(await qa.noHorizontalScroll(), 'login has no horizontal scroll').toBe(true)
    const a = await qa.axe('login')
    expect.soft(a.critical, `critical axe violations on login: ${a.ids.join(',')}`).toBe(0)
  })

  test('protected routes redirect to /login when signed out', async ({ page, qa }) => {
    const leaked: string[] = []
    for (const route of ['/dashboard', '/grades', '/planner', '/settings', '/colleges', '/ai', '/roadmap', '/feed']) {
      await page.goto(route)
      await page.waitForURL(/\/login/, { timeout: 30_000 }).catch(() => leaked.push(`${route} -> ${page.url()}`))
    }
    await qa.shot('protected-route-redirect')
    expect(leaked, leaked.join('\n')).toEqual([])
  })

  test('student signup through the UI (HAC step answered by the guard: invalid credentials)', async ({ page, qa }) => {
    test.setTimeout(180_000)
    const email = newQaEmail()
    recordAccount({ email, purpose: `web-signup-${qa.project}`, platform: qa.project, createdAt: new Date().toISOString() })
    await page.goto('/login')
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.getByRole('button', { name: /^Sign up$/ }).first().click()
    await page.getByPlaceholder('Jane Doe').fill(`QA Web ${Date.now()}`)
    await page.getByPlaceholder('you@example.com').first().fill(email)
    await page.getByPlaceholder(/At least \d+ characters/).fill(env.qaPassword)
    await page.getByPlaceholder('Re-enter your password').fill(env.qaPassword)
    await page.locator('input[type="date"]').fill('2008-05-14')
    // district dropdown -> Katy ISD
    await page.getByRole('button', { name: /Search for your school district/ }).click()
    await page.getByPlaceholder('Type to search...').fill('Katy')
    await page.getByRole('button', { name: /^Katy ISD/ }).first().click()
    await page.getByPlaceholder('Your HAC username').fill('QAFAKE00')
    await page.getByPlaceholder('Your HAC password').fill('qa-not-a-real-password')
    await qa.shot('signup-form-filled')
    await page.getByRole('button', { name: 'Send verification code' }).click()
    const otp = await readOtpFromLog(email, 20_000)
    await page.getByPlaceholder('000000').fill(otp)
    await qa.shot('signup-otp')
    await page.getByRole('button', { name: 'Verify code' }).click()
    await expect(page.getByText('I have read and agree to the Terms of Service')).toBeVisible()
    const cta = page.getByRole('button', { name: 'Continue & Create Account' })
    await expect(cta, 'create button disabled until all three boxes are ticked').toBeDisabled()
    for (const t of ['Terms of Service', 'Privacy Policy', 'at least 13']) await page.locator('label', { hasText: t }).locator('input[type="checkbox"]').check()
    await qa.shot('signup-consent')
    await cta.click()
    // HAC guard returns the recorded "invalid credentials" response; the UI should show it, then continue.
    const hacErr = page.getByText(/Invalid credentials|school portal/i).first()
    const sawHacError = await hacErr.isVisible({ timeout: 10_000 }).catch(() => false)
    if (sawHacError) await qa.shot('signup-hac-error')
    await page.waitForURL(/\/dashboard|\/onboarding|\/grades/, { timeout: 60_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await qa.shot('signup-landed-whats-new-modal')
    await dismissWhatsNew(page)
    await qa.shot('signup-landed')
    const id = sql<{ id: number }>(`SELECT id FROM "User" WHERE email = :'p0'`, [email])[0]?.id
    recordAccount({ email, id, purpose: `web-signup-${qa.project}`, platform: qa.project, createdAt: new Date().toISOString() })
    expect(id, 'account row exists').toBeTruthy()
    expect(qa.intercepted.some(i => i.startsWith('HAC-GUARD')), 'signup called HAC login (answered by guard)').toBe(true)
    expect.soft(sawHacError, 'UI shows the school-portal error during signup').toBe(true)
  })

  test('signup checks password length and display name before sending a code (BUG-031, BUG-032)', async ({ page, qa }) => {
    const takenName = `QA Taken ${Date.now()}`
    await createStudent(`web-name-taken-${qa.project}`, qa.project, { name: takenName })
    await page.goto('/login')
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.getByRole('button', { name: /^Sign up$/ }).first().click()
    const pw = page.getByPlaceholder(/At least \d+ characters/)
    await expect(pw, 'placeholder states the real API minimum').toHaveAttribute('placeholder', 'At least 8 characters')
    await page.getByPlaceholder('Jane Doe').fill(takenName)
    await page.getByPlaceholder('you@example.com').first().fill(newQaEmail())
    await pw.fill('Short7!')
    await page.getByPlaceholder('Re-enter your password').fill('Short7!')
    await page.locator('input[type="date"]').fill('2008-05-14')
    await page.getByRole('button', { name: /Search for your school district/ }).click()
    await page.getByPlaceholder('Type to search...').fill('Katy')
    await page.getByRole('button', { name: /^Katy ISD/ }).first().click()
    await page.getByPlaceholder('Your HAC username').fill('QAFAKE00')
    await page.getByPlaceholder('Your HAC password').fill('qa-not-a-real-password')
    await page.getByRole('button', { name: 'Send verification code' }).click()
    await page.waitForTimeout(1500)
    const pwValid = await pw.evaluate(el => (el as HTMLInputElement).checkValidity())
    const otpShownShort = await page.getByPlaceholder('000000').isVisible()
    await qa.shot('signup-short-password-blocked')
    expect(pwValid, 'a 7-character password is invalid on the client').toBe(false)
    expect(otpShownShort, 'no code is sent for a 7-character password').toBe(false)

    await pw.fill(env.qaPassword)
    await page.getByPlaceholder('Re-enter your password').fill(env.qaPassword)
    await page.getByRole('button', { name: 'Send verification code' }).click()
    await expect(page.getByText(/display name is already taken/i)).toBeVisible()
    await qa.shot('signup-name-taken-first-step')
    expect(await page.getByPlaceholder('000000').isVisible(), 'stays on the first step').toBe(false)
  })

  test('login: wrong password shows an error; correct login lands on dashboard; logout ends the session', async ({ page, qa }) => {
    const s = await createStudent(`web-login-${qa.project}`, qa.project)
    await page.goto('/login')
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.getByPlaceholder('you@example.com').first().fill(s.email)
    await page.locator('input[type="password"]').first().fill('definitely-wrong-pw')
    await page.getByRole('button', { name: /^Log In$/ }).last().click()
    const err = page.locator('p').filter({ hasText: /invalid|incorrect|wrong|attempt/i }).first()
    await expect(err).toBeVisible()
    const errText = (await err.textContent()) ?? ''
    await qa.shot('login-wrong-password')
    expect.soft(errText, 'login error should not reveal that the account exists').not.toMatch(/attempts? remaining/i)

    await uiLogin(page, s.email, env.qaPassword)
    await page.waitForLoadState('networkidle').catch(() => {})
    await qa.shot('dashboard-after-login')
    const cookies = await page.context().cookies()
    const access = cookies.find(c => c.name === 'access_token')
    expect(access?.httpOnly, 'access_token cookie is httpOnly').toBe(true)
    expect(await page.evaluate(() => document.cookie.includes('access_token')), 'token not readable from JS').toBe(false)

    await uiLogout(page)
    await qa.shot('after-logout')
    await page.goto('/dashboard')
    await page.waitForURL(/\/login/, { timeout: 30_000 })
    const me = await page.request.get('/api/students/me')
    expect(me.status(), 'API rejects the browser after logout').toBe(401)
  })

  test('forgot-password modal: known and unknown email', async ({ page, qa }) => {
    const s = await createStudent(`web-forgot-${qa.project}`, qa.project)
    await page.goto('/login')
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.getByRole('button', { name: /forgot/i }).first().click()
    const modalInput = page.getByPlaceholder('you@example.com').last()
    await modalInput.fill(s.email)
    await page.getByRole('button', { name: /send|reset/i }).last().click()
    await page.waitForTimeout(1500)
    await qa.shot('forgot-known-email')
    const knownText = await page.locator('body').innerText()
    await page.goto('/login')
    await page.getByRole('button', { name: /forgot/i }).first().click()
    await page.getByPlaceholder('you@example.com').last().fill(`qa+nobody${Date.now()}@myfuturely.ai`)
    await page.getByRole('button', { name: /send|reset/i }).last().click()
    await page.waitForTimeout(1500)
    await qa.shot('forgot-unknown-email')
    const unknownText = await page.locator('body').innerText()
    const differs = /no account|not found|doesn.t exist/i.test(unknownText) && !/no account|not found|doesn.t exist/i.test(knownText)
    expect.soft(differs, 'forgot-password UI reveals whether an email is registered').toBe(false)
  })

  test('HAC connect from Settings: invalid creds and upstream failure show clean errors (guarded, no real HAC call)', async ({ page, qa }) => {
    const s = await createStudent(`web-hac-ui-${qa.project}`, qa.project)
    await uiLogin(page, s.email, env.qaPassword)
    await page.goto('/settings')
    await page.waitForLoadState('networkidle').catch(() => {})
    await qa.shot('settings-not-connected')
    const results: Record<string, string> = {}
    for (const [label, mock] of [['invalid', RECORDED.hacInvalid], ['upstream-500', RECORDED.hacUpstream500]] as const) {
      qa.hacMock = mock
      await page.goto('/settings')
      await dismissWhatsNew(page, 2_000)
      await page.getByRole('button', { name: /^School portal$/ }).or(page.getByRole('link', { name: /^School portal$/ })).first().click().catch(() => {})
      await page.getByRole('button', { name: 'School district' }).click()
      await page.getByLabel('Search school districts').fill('Katy')
      await page.getByRole('option', { name: /Katy ISD/ }).first().click()
      await page.getByPlaceholder('Your school username').fill('QAFAKE00')
      await page.getByPlaceholder('Your school password').fill('qa-not-a-real-password')
      await page.getByRole('button', { name: 'Connect portal' }).click()
      await expect(page.getByRole('alert').filter({ hasText: /./ }).first()).toBeVisible({ timeout: 15_000 }).catch(() => {})
      await page.waitForTimeout(2000)
      await qa.shot(`settings-hac-${label}`)
      results[label] = (await page.getByRole('alert').allInnerTexts()).join(' | ') || '(no error text found)'
    }
    const st = await call('GET', '/integrations/grades/status', { token: s.token })
    expect(st.body?.data?.connected).toBe(false)
    expect(qa.intercepted.filter(i => i.startsWith('HAC-GUARD')).length, 'both attempts hit the guard').toBeGreaterThanOrEqual(2)
    test.info().annotations.push({ type: 'hac-ui-errors', description: JSON.stringify(results) })
    expect.soft(results.invalid).toMatch(/Invalid credentials/i)
    expect.soft(results['upstream-500']).toMatch(/Could not reach|school portal|try again/i)
  })
})
