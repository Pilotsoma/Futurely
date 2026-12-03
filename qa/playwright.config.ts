import { defineConfig, devices } from '@playwright/test'
import './lib/env'

/*
 * QA config for myFuturely. Projects:
 *  - api            : HTTP-level tests against the local backend (qa/api)
 *  - web-desktop    : Desktop Chromium 1440x900 (qa/web)
 *  - web-pixel7     : Pixel 7 emulation on Chromium (qa/web)
 *  - web-iphone14   : iPhone 14 viewport/UA. NOTE: runs on Chromium; WebKit is not
 *                     installed in the QA container (see REPORT "Not tested").
 *  - mobile-web     : Expo web export of nextstep-mobile at Pixel 7 size (qa/mobile/web)
 *                     as a stand-in for Android, since no emulator is available here.
 *  - prod-smoke     : read-only checks against production (qa/prod)
 *  - cleanup        : Phase 7, deletes the ledger's qa+ accounts one by one (qa/cleanup)
 */
// The QA container has no DNS; public hosts are reached only through the egress proxy.
const egress = process.env.HTTPS_PROXY || process.env.https_proxy
const iphone14 = devices['iPhone 14']
const iphone14OnChromium = {
  viewport: iphone14.viewport, userAgent: iphone14.userAgent, deviceScaleFactor: iphone14.deviceScaleFactor,
  isMobile: true, hasTouch: true, browserName: 'chromium' as const,
}

export default defineConfig({
  timeout: 120_000,
  expect: { timeout: 15_000 },
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'artifacts/results.json' }]],
  use: { trace: 'off', screenshot: 'only-on-failure', video: 'off', ignoreHTTPSErrors: false },
  projects: [
    { name: 'api', testDir: './api' },
    { name: 'web-desktop', testDir: './web', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, baseURL: process.env.WEB_BASE_URL } },
    { name: 'web-pixel7', testDir: './web', use: { ...devices['Pixel 7'], baseURL: process.env.WEB_BASE_URL } },
    { name: 'web-iphone14', testDir: './web', use: { ...iphone14OnChromium, baseURL: process.env.WEB_BASE_URL } },
    { name: 'mobile-web', testDir: './mobile/web', use: { ...devices['Pixel 7'], baseURL: process.env.MOBILE_WEB_BASE_URL || 'http://localhost:19006' } },
    // N5 live server: API + separate live service + web with NEXT_PUBLIC_WS_URL (see qa/live/*.spec.ts header)
    { name: 'live', testDir: './live', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, baseURL: process.env.WEB_BASE_URL } },
    { name: 'cleanup', testDir: './cleanup' },
    { name: 'prod-smoke', testDir: './prod', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, baseURL: process.env.PROD_WEB_BASE_URL, ...(egress ? { proxy: { server: egress } } : {}) } },
  ],
})
