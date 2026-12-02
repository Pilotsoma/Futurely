#!/usr/bin/env node
/**
 * Visual check harness for the Throughline v7 build.
 *
 * Starts nothing. Point it at a running dev server (npx next dev -p 3005), it
 * answers every /api/** request from scripts/ui-fixtures/*.json, marks the user
 * as a logged-in student, and screenshots routes full page in both themes into
 * plan/shots-build/{route}-{light|navy}{suffix}.png.
 *
 * Usage:
 *   node scripts/ui-shots.mjs                                  # default routes, both themes
 *   node scripts/ui-shots.mjs --routes dashboard,grades/schedule   (leading slash optional)
 *   node scripts/ui-shots.mjs --themes light --routes /planner
 *   node scripts/ui-shots.mjs --scenario fail                  # fail | down | nc | demo banner states, dev = DEV account menu
 *   node scripts/ui-shots.mjs --click "button[aria-label^='Notifications']" --suffix -bell
 *   node scripts/ui-shots.mjs --width 390 --height 844 --suffix -m
 *
 * Flags: --base URL (default http://localhost:3005)  --routes a,b  --themes light,dark
 *        --out DIR  --width N --height N  --click SEL (repeatable)  --suffix TEXT
 *        --scenario NAME  --wait MS (extra settle time)  --motion (keep animations)
 *        --viewport-only (skip full page)  --debug (log every /api request)  --toasts (keep toast stack)
 *
 * Fixtures: each scripts/ui-fixtures/*.json maps "METHOD /api/path" to the `data`
 * payload. `*` matches one path segment. String values may use date tokens:
 *   {{d+N}} ISO at 23:59 local, N days from today   {{us+N}} M/D/YYYY   {{h-N}} / {{m-N}} hours or minutes ago
 *   {{ms:h-N}} / {{ms:m-N}} / {{ms:d-N}} as the whole value: epoch milliseconds (a number), e.g. chat session times
 * Unmocked /api requests get a 404 and are listed at the end, add a fixture when a page needs one.
 * Never reads .env files or token files.
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'

// ── args ───────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
const opts = { base: 'http://localhost:3005', routes: '/dashboard,/grades,/planner,/colleges,/ai,/settings', themes: 'light,dark', out: path.join(root, 'plan', 'shots-build'), width: 1440, height: 1000, click: [], suffix: '', scenario: '', debug: false, toasts: false, wait: 0, motion: false, viewportOnly: false }
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  const next = () => argv[++i]
  if (a === '--base') opts.base = next()
  else if (a === '--routes') opts.routes = next()
  else if (a === '--themes') opts.themes = next()
  else if (a === '--out') opts.out = path.resolve(next())
  else if (a === '--width') opts.width = Number(next())
  else if (a === '--height') opts.height = Number(next())
  else if (a === '--click') opts.click.push(next())
  else if (a === '--suffix') opts.suffix = next()
  else if (a === '--scenario') opts.scenario = next()
  else if (a === '--wait') opts.wait = Number(next())
  else if (a === '--motion') opts.motion = true
  else if (a === '--debug') opts.debug = true
  else if (a === '--toasts') opts.toasts = true
  else if (a === '--viewport-only') opts.viewportOnly = true
  else { console.error(`Unknown flag ${a}`); process.exit(2) }
}

// ── fixtures ───────────────────────────────────────────────────────────────
const fixtureDir = path.join(here, 'ui-fixtures')
const table = []
for (const f of fs.readdirSync(fixtureDir).filter(n => n.endsWith('.json')).sort()) {
  const map = JSON.parse(fs.readFileSync(path.join(fixtureDir, f), 'utf8'))
  for (const [key, data] of Object.entries(map)) {
    const [method, pattern] = key.split(' ')
    const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+') + '$')
    table.push({ method, re, data, key })
  }
}

// Scenario patches, so banner states can be captured without new files.
function patch(key, data) {
  if (opts.scenario === 'fail' && key === 'GET /api/integrations/grades/sync-status') return { ...data, status: 'error', errorMessage: 'SYNC_FAILED', consecutiveSyncFailures: 1 }
  if (opts.scenario === 'down' && key === 'GET /api/integrations/grades/sync-status') return { ...data, status: 'error', errorMessage: 'UNREACHABLE', consecutiveSyncFailures: 3, portalDown: true }
  if (opts.scenario === 'nc' && key === 'GET /api/auth/me') return { ...data, hasSchoolConnection: false }
  if (opts.scenario === 'nc' && key === 'GET /api/integrations/grades/status') return { ...data, connected: false, lastSynced: null }
  if (opts.scenario === 'demo' && key === 'GET /api/auth/me') return { ...data, isDemoAccount: true }
  if (opts.scenario === 'dev' && key === 'GET /api/auth/me') return { ...data, role: 'DEV' }
  return data
}

function stamp(value) {
  if (Array.isArray(value)) return value.map(stamp)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stamp(v)]))
  if (typeof value !== 'string' || !value.includes('{{')) return value
  // A string that is exactly {{ms:h-5}} / {{ms:m-30}} / {{ms:d-1}} becomes a number (epoch ms), for fields typed as numbers.
  const ms = /^\{\{ms:(h|m|d)([+-]\d+)\}\}$/.exec(value)
  if (ms) return Date.now() + Number(ms[2]) * { h: 3600e3, m: 60e3, d: 86400e3 }[ms[1]]
  return value.replace(/\{\{(d|us|h|m)([+-]\d+)\}\}/g, (_, kind, n) => {
    const num = Number(n)
    const now = new Date()
    if (kind === 'h') return new Date(now.getTime() + num * 3600e3).toISOString()
    if (kind === 'm') return new Date(now.getTime() + num * 60e3).toISOString()
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + num, 23, 59, 0)
    if (kind === 'us') return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`
    return d.toISOString()
  })
}

const unmocked = new Set()
function answer(method, url) {
  const p = new URL(url).pathname
  const hit = table.find(t => t.method === method && t.re.test(p))
  if (!hit) { unmocked.add(`${method} ${p}`); return { status: 404, body: { error: { message: 'no fixture', code: 'NO_FIXTURE' } } } }
  return { status: 200, body: { data: stamp(patch(hit.key, hit.data)) } }
}

// ── session seed ───────────────────────────────────────────────────────────
// The app reads these from localStorage. Version comes from lib/changelog.ts so the "what's new" popup stays closed.
const changelog = fs.readFileSync(path.join(root, 'lib', 'changelog.ts'), 'utf8')
const version = /CURRENT_VERSION\s*=\s*(?:CHANGELOG\[0\]\.version|['"]([^'"]+)['"])/.exec(changelog)?.[1]
  ?? /version:\s*'([^']+)'/.exec(changelog)?.[1] ?? '1.01'
const seed = {
  ns_user: JSON.stringify({ id: 1, name: 'Lee, Jordan Avery', role: opts.scenario === 'dev' ? 'DEV' : 'STUDENT' }),
  ns_seen_version: version,
  ns_hide_connect_modal: '1',
  ns_hide_resync_popup: '1',
  ns_hide_portal_down_notice: '1',
  ns_idle_logout_enabled: '0',
  ...(opts.motion ? {} : { rm: '1' }),
}

// Git Bash rewrites a bare "/dashboard" argument into "C:/Program Files/Git/dashboard". Undo that, and
// accept routes written without the leading slash ("grades/schedule") so no one has to think about it.
const normalizeRoute = r => {
  const m = /^[A-Za-z]:[\/].*?[\/]Git[\/](.*)$/.exec(r)
  const bare = m ? m[1] : r
  return bare.startsWith('/') ? bare : '/' + bare
}
const routes = opts.routes.split(',').map(s => s.trim()).filter(Boolean).map(normalizeRoute)
const themes = opts.themes.split(',').map(s => s.trim()).filter(Boolean)
fs.mkdirSync(opts.out, { recursive: true })

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const problems = []
let shots = 0

for (const theme of themes) {
  const label = theme === 'dark' || theme === 'navy' ? 'navy' : 'light'
  const ns_theme = label === 'navy' ? 'dark' : 'light'
  const context = await browser.newContext({ viewport: { width: opts.width, height: opts.height }, deviceScaleFactor: 1, reducedMotion: opts.motion ? 'no-preference' : 'reduce' })
  await context.addInitScript(({ seed, ns_theme }) => {
    try {
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v)
      localStorage.setItem('ns_theme', ns_theme)
      sessionStorage.setItem('rm_warned', '1')
    } catch { /* storage blocked */ }
  }, { seed, ns_theme })

  // Every /api request, on any origin (NEXT_PUBLIC_API_URL may point elsewhere), is answered here.
  await context.route('**/api/**', async route => {
    const req = route.request()
    const origin = req.headers()['origin']
    // Credentialed CORS cannot use "*", so echo what the preflight asked for.
    const cors = origin ? {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? 'content-type',
      'access-control-allow-methods': req.headers()['access-control-request-method'] ?? 'GET',
    } : {}
    if (opts.debug) console.log(`api  ${req.method()} ${req.url()}`)
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const { status, body } = answer(req.method(), req.url())
    return route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) })
  })
  // Notifications open a WebSocket; keep it silent instead of letting it retry against a dead port.
  // Next's own HMR socket must stay real or dev hydration stalls.
  await context.routeWebSocket(url => !url.pathname.startsWith('/_next'), () => {})

  for (const route of routes) {
    const page = await context.newPage()
    page.on('pageerror', e => problems.push(`[${label} ${route}] page error: ${e.message}`))
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|WebSocket/.test(m.text())) problems.push(`[${label} ${route}] console: ${m.text().slice(0, 900)}`) })
    try {
      await page.goto(opts.base + route, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      await page.waitForSelector('.t7-app', { timeout: 60_000 })
      await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {})
      await page.evaluate(() => document.fonts && document.fonts.ready)
      // Dev badge and the "new notification" toasts (fed by the polling fixture) would sit on top of every shot.
      await page.addStyleTag({ content: `nextjs-portal{display:none!important}${opts.toasts ? '' : '.t7-toasts{display:none!important}'}` })
      for (const sel of opts.click) { await page.click(sel); await page.waitForTimeout(300) }
      await page.waitForTimeout(500 + opts.wait)
      const name = route.replace(/^\/+/, '').replace(/[/?#=&]+/g, '-') || 'home'
      const file = path.join(opts.out, `${name}-${label}${opts.suffix}.png`)
      await page.screenshot({ path: file, fullPage: !opts.viewportOnly })
      shots++
      console.log(`ok   ${path.relative(root, file)}`)
    } catch (e) {
      problems.push(`[${label} ${route}] ${e.message.split('\n')[0]} (url ${page.url()})`)
      console.log(`FAIL ${label} ${route}`)
      // Leave a picture of what the page showed, it usually explains the failure.
      await page.screenshot({ path: path.join(opts.out, `_failed-${label}.png`) }).catch(() => {})
      const text = await page.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => '')
      if (text) problems.push(`  page text: ${text.replace(/\s+/g, ' ')}`)
    }
    await page.close()
  }
  await context.close()
}
await browser.close()

console.log(`\n${shots} screenshot(s) in ${path.relative(root, opts.out)}`)
if (unmocked.size) console.log(`Unmocked API calls (add a fixture if a page needs one):\n  ${[...unmocked].sort().join('\n  ')}`)
if (problems.length) { console.log(`\nProblems:\n  ${problems.join('\n  ')}`); process.exitCode = 1 }
