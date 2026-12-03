/**
 * N5 live server, proven in the production layout with three local processes:
 *   - API (backend/src/index.ts) with LIVE_SERVICE_URL set, so route events are forwarded over HTTP,
 *   - the separate live service (backend/src/live.ts) that owns the browser WebSockets,
 *   - the web app with NEXT_PUBLIC_WS_URL pointing at the live service (ticket flow, no cookie).
 *
 * Env: QA_LIVE_WS_URL (e.g. ws://localhost:3002), QA_LIVE_HTTP_URL (e.g. http://localhost:3002),
 * QA_LIVE_INTERNAL_SECRET (the live service's LIVE_INTERNAL_SECRET, local QA value only).
 * Tickets and secrets are never written to evidence; only booleans, counts, codes and timings.
 */
import WebSocket from 'ws'
import { test, expect, uiLogin } from '../web/fixtures'
import { createStudent } from '../lib/accounts'
import { call, evidence, mintJwt } from '../lib/api'
import { env } from '../lib/env'

const LIVE_WS = process.env.QA_LIVE_WS_URL ?? ''
const LIVE_HTTP = process.env.QA_LIVE_HTTP_URL ?? ''
const INTERNAL = process.env.QA_LIVE_INTERNAL_SECRET ?? ''
const WEB_ORIGIN = new URL(process.env.WEB_BASE_URL ?? 'http://localhost:3000').origin

test.skip(!LIVE_WS || !LIVE_HTTP, 'set QA_LIVE_WS_URL and QA_LIVE_HTTP_URL to run the two-process live tests')

type Rec = { url: string; sent: string[]; received: string[] }

/** Open a raw socket to the live service and report how it ended. */
function probe(opts: { origin?: string | null; firstMessage?: string; waitMs?: number }): Promise<{ opened: boolean; authOk: boolean; closeCode: number | null; httpStatus: number | null }> {
  return new Promise(resolve => {
    const headers: Record<string, string> = {}
    if (opts.origin !== null) headers.Origin = opts.origin ?? WEB_ORIGIN
    const ws = new WebSocket(LIVE_WS, { headers })
    const out = { opened: false, authOk: false, closeCode: null as number | null, httpStatus: null as number | null }
    const done = () => { clearTimeout(timer); try { ws.terminate() } catch { /* closed */ } resolve(out) }
    const timer = setTimeout(done, opts.waitMs ?? 8_000)
    ws.on('unexpected-response', (_req, res) => { out.httpStatus = res.statusCode ?? null; done() })
    ws.on('error', () => { /* reported via close/unexpected-response */ })
    ws.on('open', () => { out.opened = true; if (opts.firstMessage) ws.send(opts.firstMessage) })
    ws.on('message', d => { if (String(d).includes('"AUTH_OK"')) { out.authOk = true; done() } })
    ws.on('close', code => { out.closeCode = code; done() })
  })
}

async function ticketFor(token: string) {
  const r = await call('POST', '/live/ticket', { token })
  return { status: r.status, ticket: r.body?.data?.ticket as string | undefined, cacheControl: r.headers.get('cache-control') }
}

test('a notification created through the API reaches the browser through the separate live service', async ({ page, qa }) => {
  test.setTimeout(180_000)
  const receiver = await createStudent('live-receiver', qa.project)
  const sender = await createStudent('live-sender', qa.project)

  const sockets: Rec[] = []
  page.on('websocket', ws => {
    const rec: Rec = { url: ws.url(), sent: [], received: [] }
    sockets.push(rec)
    ws.on('framesent', f => rec.sent.push(String(f.payload)))
    ws.on('framereceived', f => rec.received.push(String(f.payload)))
  })
  const liveSockets = () => sockets.filter(s => s.url.startsWith(LIVE_WS))

  await uiLogin(page, receiver.email, env.qaPassword)
  await expect.poll(() => liveSockets().filter(s => s.received.some(r => r.includes('"AUTH_OK"'))).length,
    { timeout: 30_000, message: 'browser authenticates to the live service' }).toBeGreaterThan(0)

  const t0 = Date.now()
  const follow = await call('POST', `/feed/users/${receiver.id}/follow`, { token: sender.token })
  expect(follow.status).toBe(200)
  await expect.poll(() => liveSockets().some(s => s.received.some(r => r.includes('"NOTIFICATION"') && r.includes('FOLLOW'))),
    { timeout: 10_000, message: 'NOTIFICATION frame arrives over the live socket' }).toBe(true)
  const latencyMs = Date.now() - t0
  await qa.shot('live-notification-received')

  const authFrames = liveSockets().flatMap(s => s.sent).filter(f => f.includes('"AUTH"'))
  const result = {
    liveSocketCount: liveSockets().length,
    otherSocketUrls: sockets.filter(s => !s.url.startsWith(LIVE_WS)).map(s => s.url),
    ticketInUrl: liveSockets().some(s => /[?&]ticket=/.test(s.url)),
    authFramesSent: authFrames.length,
    authFrameHasTicket: authFrames.every(f => /"ticket":"[^"]{20,}"/.test(f)),
    followStatus: follow.status,
    notificationLatencyMs: latencyMs,
    consoleErrors: qa.consoleErrors.filter(e => /websocket|ws:|wss:/i.test(e)),
  }
  evidence('live-two-process-browser', result)
  expect(result.ticketInUrl, 'ticket must not be in the WebSocket URL').toBe(false)
  expect(result.authFrameHasTicket, 'AUTH frames carry a ticket').toBe(true)
  expect(latencyMs, 'delivered live, well before the 30 s polling fallback').toBeLessThan(10_000)
  expect(result.consoleErrors).toEqual([])
})

test('live service refuses bad connections and bad publishes', async ({ qa }) => {
  test.setTimeout(120_000)
  const user = await createStudent('live-auth-probe', qa.project)
  const r: Record<string, unknown> = {}

  // Ticket endpoint
  const anon = await call('POST', '/live/ticket')
  r.ticketWithoutAuth = anon.status
  const t1 = await ticketFor(user.token)
  r.ticketIssued = { status: t1.status, cacheControl: t1.cacheControl, hasTicket: !!t1.ticket }
  expect(anon.status).toBe(401)
  expect(t1.status).toBe(200)
  expect(t1.cacheControl ?? '').toMatch(/no-store/)

  // Valid ticket works once, then is rejected on reuse
  const ok = await probe({ firstMessage: JSON.stringify({ type: 'AUTH', ticket: t1.ticket }) })
  const reuse = await probe({ firstMessage: JSON.stringify({ type: 'AUTH', ticket: t1.ticket }) })
  r.validTicket = ok; r.reusedTicket = reuse
  expect(ok.authOk).toBe(true)
  expect(reuse.authOk).toBe(false)
  expect(reuse.closeCode).toBe(4001)

  // Forged ticket (wrong secret), and an access token presented as a ticket
  const forged = await probe({ firstMessage: JSON.stringify({ type: 'AUTH', ticket: mintJwt({ sub: String(user.id), uid: user.id, pur: 'ws_ticket', jti: 'f'.repeat(32) }, { secret: 'not-the-ticket-secret-'.repeat(2) }) }) })
  const accessAsTicket = await probe({ firstMessage: JSON.stringify({ type: 'AUTH', ticket: user.token }) })
  r.forgedTicket = forged; r.accessTokenAsTicket = accessAsTicket
  expect(forged.closeCode).toBe(4001)
  expect(accessAsTicket.closeCode).toBe(4001)

  // A ticket must not work as an access token on the API
  const t2 = await ticketFor(user.token)
  const ticketAsAccess = await call('GET', '/auth/me', { token: t2.ticket })
  r.ticketAsAccessToken = ticketAsAccess.status
  expect(ticketAsAccess.status).toBe(401)

  // Silent socket is closed after ~5 s
  const silent = await probe({ waitMs: 9_000 })
  r.silentSocket = silent
  expect(silent.closeCode).toBe(4001)

  // Origin check at the upgrade
  const evil = await probe({ origin: 'https://evil.example', firstMessage: JSON.stringify({ type: 'AUTH', ticket: (await ticketFor(user.token)).ticket }) })
  r.foreignOrigin = evil
  expect(evil.opened).toBe(false)

  // Internal publish endpoint
  const pub = (secret: string, body: unknown) => fetch(`${LIVE_HTTP}/internal/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Internal-Secret': secret }, body: typeof body === 'string' ? body : JSON.stringify(body) }).then(x => x.status)
  r.publishNoSecret = await pub('', { type: 'user', event: 'X', data: {}, userId: user.id })
  r.publishWrongSecret = await pub('wrong-secret-'.repeat(4), { type: 'user', event: 'X', data: {}, userId: user.id })
  if (INTERNAL) {
    r.publishBadSchema = await pub(INTERNAL, { type: 'nope', event: 'X' })
    r.publishOversized = await pub(INTERNAL, { type: 'user', event: 'X', userId: user.id, data: 'x'.repeat(70 * 1024) })
    r.publishValid = await pub(INTERNAL, { type: 'user', event: 'QA_PING', data: { ok: true }, userId: user.id })
    expect(r.publishBadSchema).toBe(400)
    expect(r.publishOversized).toBe(413)
    expect(r.publishValid).toBe(200)
  }
  const health = await fetch(`${LIVE_HTTP}/health`)
  r.health = health.status
  // The live service exposes no REST API
  r.restRouteOnLiveService = (await fetch(`${LIVE_HTTP}/auth/me`)).status
  evidence('live-two-process-security', r)
  expect(r.publishNoSecret).toBe(401)
  expect(r.publishWrongSecret).toBe(401)
  expect(health.status).toBe(200)
  expect(r.restRouteOnLiveService).toBe(404)
})
