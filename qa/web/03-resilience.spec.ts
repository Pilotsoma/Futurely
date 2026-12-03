/**
 * Web resilience: offline navigation, slow 3G load, double-submit on login.
 */
import fs from 'fs'
import path from 'path'
import { test, expect, uiLogin, dismissWhatsNew } from './fixtures'
import { createStudent } from '../lib/accounts'
import { env } from '../lib/env'

test.describe('resilience', () => {
  test('offline: navigating while offline does not white-screen; recovers when back online', async ({ page, context, qa }) => {
    const s = await createStudent(`web-offline-${qa.project}`, qa.project)
    await uiLogin(page, s.email, env.qaPassword)
    await page.waitForLoadState('networkidle').catch(() => {})
    // Offline navigations are answered by the service worker (public/sw.js), which AppShell registers in
    // production builds only. Run 1 tested `next dev`, where Next falls back to a browser navigation and
    // Chromium shows its own (blank, headless) error page. That was reported as BUG-015; it does not
    // happen in a production build. Skip on a dev server rather than report the dev-only behaviour again.
    const hasServiceWorker = await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15_000 }).then(() => true).catch(() => false)
    test.skip(!hasServiceWorker, 'no service worker on this server (next dev disables it by design); run against a production build')
    await context.setOffline(true)
    // client-side navigation to Plan while offline
    await page.getByRole('link', { name: /^Plan$/ }).first().click().catch(async () => { await page.evaluate(() => { location.href = '/planner' }).catch(() => {}) })
    await page.waitForTimeout(4000)
    await qa.shot('offline-navigate-plan')
    const text = await page.locator('body').innerText().catch(() => '')
    const blank = text.trim().length < 20
    await context.setOffline(false)
    await page.goto('/planner')
    await page.waitForLoadState('networkidle').catch(() => {})
    await dismissWhatsNew(page, 1_000)
    await qa.shot('offline-recovered')
    fs.writeFileSync(path.join(qa.dir, 'offline.json'), JSON.stringify({ blankWhileOffline: blank, offlineTextSample: text.slice(0, 300) }, null, 2))
    expect.soft(blank, 'page is not blank while offline').toBe(false)
    await expect(page.getByRole('button', { name: /Add task/ }).first()).toBeVisible()
  })

  test('slow 3G: dashboard becomes usable and shows loading states', async ({ page, context, qa, browserName }) => {
    test.skip(browserName !== 'chromium', 'CDP network throttling is Chromium-only')
    const s = await createStudent(`web-slow3g-${qa.project}`, qa.project)
    await uiLogin(page, s.email, env.qaPassword)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 })
    const t0 = Date.now()
    await page.goto('/dashboard', { timeout: 120_000 })
    await page.waitForTimeout(1500)
    await qa.shot('slow3g-dashboard-early')
    await expect(page.getByText(/Good (morning|afternoon|evening)/)).toBeVisible({ timeout: 90_000 })
    const usableMs = Date.now() - t0
    await qa.shot('slow3g-dashboard-loaded')
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    fs.writeFileSync(path.join(qa.dir, 'slow3g.json'), JSON.stringify({ dashboardUsableMs: usableMs }, null, 2))
    expect.soft(usableMs, 'dashboard usable within 30 s on slow 3G').toBeLessThan(30_000)
  })

  test('double-clicking "Log In" does not break the login', async ({ page, qa }) => {
    const s = await createStudent(`web-dblclick-${qa.project}`, qa.project)
    await page.goto('/login')
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.getByPlaceholder('you@example.com').first().fill(s.email)
    await page.locator('input[type="password"]').first().fill(env.qaPassword)
    const loginCalls: number[] = []
    page.on('request', r => { if (/\/api\/auth\/login/.test(r.url())) loginCalls.push(Date.now()) })
    await page.getByRole('button', { name: /^Log In$/ }).last().dblclick()
    await page.waitForURL(/\/dashboard/, { timeout: 60_000 })
    await dismissWhatsNew(page, 3_000)
    await qa.shot('double-click-login')
    fs.writeFileSync(path.join(qa.dir, 'double-click-login.json'), JSON.stringify({ loginRequests: loginCalls.length }, null, 2))
    expect.soft(loginCalls.length, 'one login request for a double click').toBe(1)
  })
})
