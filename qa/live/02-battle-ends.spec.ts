/**
 * A won battle is over for good. Played for real through the live service and the local database:
 * the host eliminates the only other player, the live service records the game as FINISHED, the
 * battle stops serving questions, and reloading the battle page shows "Game Over" instead of
 * reviving the battle.
 *
 * Env: QA_LIVE_WS_URL (e.g. ws://127.0.0.1:3002), with the three-process stack from
 * harness/start-live-stack.sh. Tickets are never written to evidence.
 */
import WebSocket from 'ws'
import { test, expect, uiLogin } from '../web/fixtures'
import { createStudent } from '../lib/accounts'
import { call, evidence, sql } from '../lib/api'
import { env } from '../lib/env'

const LIVE_WS = process.env.QA_LIVE_WS_URL ?? ''
const WEB_ORIGIN = new URL(process.env.WEB_BASE_URL ?? 'http://localhost:3000').origin

test.skip(!LIVE_WS, 'set QA_LIVE_WS_URL to run the live tests')

type Msg = { event?: string; data?: { userId?: number; message?: string } }

/** A socket to the live service, authenticated with a fresh ticket, collecting what it receives. */
async function liveSocket(token: string) {
  const t = await call('POST', '/live/ticket', { token })
  expect(t.status).toBe(200)
  const ws = new WebSocket(LIVE_WS, { headers: { Origin: WEB_ORIGIN } })
  const inbox: Msg[] = []
  ws.on('message', d => inbox.push(JSON.parse(String(d))))
  await new Promise<void>((resolve, reject) => { ws.once('open', () => resolve()); ws.once('error', reject) })
  ws.send(JSON.stringify({ type: 'AUTH', ticket: t.body.data.ticket }))
  await expect.poll(() => inbox.some(m => m.event === 'AUTH_OK'), { message: 'live socket authenticates' }).toBe(true)
  return { ws, inbox, send: (m: object) => ws.send(JSON.stringify(m)), count: (e: string) => inbox.filter(m => m.event === e).length }
}

const gameStatus = (code: string) =>
  sql<{ status: string }>(`SELECT status FROM "GameSession" WHERE "joinCode" = :'p0'`, [code])[0]?.status

test('a won battle is recorded as over: no more questions, and reloading shows Game Over', async ({ page, qa }) => {
  test.setTimeout(180_000)
  const host = await createStudent('battle-host', qa.project)
  const player = await createStudent('battle-player', qa.project)

  const set = await call('POST', '/sets', { token: host.token, body: { title: 'QA battle set', subject: 'Biology', visibility: 'PRIVATE', questions: [
    { questionText: 'Powerhouse of the cell?', options: ['Mitochondria', 'Nucleus'], correctAnswer: 'Mitochondria' } ] } })
  expect(set.status).toBe(201)
  const game = await call('POST', '/games', { token: host.token, body: { setId: set.body.data.id, type: 'BATTLE' } })
  expect([200, 201]).toContain(game.status)
  const code: string = game.body.data?.joinCode ?? game.body.data?.code
  expect((await call('POST', `/games/${code}/join`, { token: player.token })).status).toBeLessThan(400)
  expect((await call('POST', `/games/${code}/start`, { token: host.token })).status).toBeLessThan(400)
  expect(gameStatus(code)).toBe('ACTIVE')

  const h = await liveSocket(host.token)
  const p = await liveSocket(player.token)
  const r: Record<string, unknown> = {}
  try {
    h.send({ type: 'BATTLE_READY', code })
    p.send({ type: 'BATTLE_READY', code })
    await page.waitForTimeout(300)

    // Control: during the battle, asking for ammo serves a question.
    h.send({ type: 'BATTLE_NEED_AMMO' })
    await expect.poll(() => h.count('BATTLE_QUESTION'), { message: 'question served during the battle' }).toBe(1)

    // The host eliminates the only other player.
    h.send({ type: 'BATTLE_DAMAGE', targetUserId: player.id, damage: 50 })
    await page.waitForTimeout(200)
    h.send({ type: 'BATTLE_DAMAGE', targetUserId: player.id, damage: 50 })
    await expect.poll(() => h.inbox.find(m => m.event === 'BATTLE_WIN')?.data?.userId, { message: 'host wins' }).toBe(host.id)
    await expect.poll(() => gameStatus(code), { message: 'the live service records the end in the database' }).toBe('FINISHED')

    // After the win: no more questions, for either player.
    h.send({ type: 'BATTLE_NEED_AMMO' })
    p.send({ type: 'BATTLE_NEED_AMMO' })
    await expect.poll(() => h.count('BATTLE_ERROR') + p.count('BATTLE_ERROR'), { message: 'both refused' }).toBe(2)
    r.afterWin = { hostQuestions: h.count('BATTLE_QUESTION'), playerQuestions: p.count('BATTLE_QUESTION'), hostErrors: h.count('BATTLE_ERROR'), playerErrors: p.count('BATTLE_ERROR') }
    expect(h.count('BATTLE_QUESTION'), 'no question after the win').toBe(1)
    expect(p.count('BATTLE_QUESTION')).toBe(0)

    // Reload: the host opens the battle page again.
    const received: string[] = []
    page.on('websocket', ws => { if (ws.url().startsWith(LIVE_WS)) ws.on('framereceived', f => received.push(String(f.payload))) })
    await uiLogin(page, host.email, env.qaPassword)
    await page.goto(`/battle/${code}`)
    await expect(page.getByText('Game Over')).toBeVisible()
    await expect(page.getByText('This battle has ended')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start Battle' })).toHaveCount(0)
    await expect.poll(() => received.some(f => f.includes('"AUTH_OK"')), { message: 'the page connects to the live service' }).toBe(true)
    await page.waitForTimeout(1_000) // the page sends BATTLE_READY on AUTH_OK; give a revival time to show
    await qa.shot('battle-finished-reload')

    r.reload = {
      gameOverShown: true,
      battleFramesAfterReload: received.filter(f => f.includes('"BATTLE_')).length,
      statusAfterReload: gameStatus(code),
    }
    expect(r.reload).toMatchObject({ battleFramesAfterReload: 0, statusAfterReload: 'FINISHED' })
  } finally {
    evidence('battle-ends', r)
    h.ws.terminate(); p.ws.terminate()
  }
})
