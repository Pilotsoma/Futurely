/**
 * Regression for BUG-025: the public demo login (the MF_TEST_EMAIL account, local DB only) was a full
 * student account that could post, comment, follow, trade and start multiplayer games, so anyone using
 * the shared password could reach real students.
 * Fix under test: denyDemoAccount answers every social write with 403 DEMO_ACCOUNT; reads stay open, and
 * single-player features keep working so the product stays explorable.
 * Runs against the local backend only. Nothing here touches production.
 */
import { test, expect } from '@playwright/test'
import { call, evidence } from '../lib/api'
import { createStudent, testNetIp } from '../lib/accounts'
import { env } from '../lib/env'

test.describe('demo account (BUG-025)', () => {
  test('the shared demo login cannot post, follow, trade, send coins or start games; reads still work', async () => {
    const h = { 'X-Forwarded-For': testNetIp(), 'X-Client-Platform': 'mobile' }
    const login = await call('POST', '/auth/login', { body: { email: env.mfEmail, password: env.mfPassword }, headers: h })
    expect(login.status, 'demo login (local)').toBe(200)
    const token = login.body.data.token as string
    const other = await createStudent('demo-target', 'api')

    const writes: Record<string, { status: number; code?: string }> = {}
    const attempt = async (name: string, method: string, p: string, body: unknown) => {
      const r = await call(method, p, { token, body })
      writes[name] = { status: r.status, code: r.body?.error?.code }
    }
    await attempt('create post', 'POST', '/feed/posts', { body: 'qa demo-account post attempt' })
    await attempt('follow', 'POST', '/feed/user/follow', { userId: other.id })
    await attempt('create listing', 'POST', '/marketplace/listings', { itemId: 1, price: 1 })
    await attempt('send coins', 'POST', '/marketplace/coins/send', { receiverId: other.id, amount: 1 })
    await attempt('propose trade', 'POST', '/marketplace/trades', { receiverId: other.id })
    await attempt('start game', 'POST', '/games', { setId: 1 })

    const reads = {
      feed: (await call('GET', '/feed/posts', { token })).status,
      planner: (await call('GET', '/assignments', { token })).status,
      grades: (await call('GET', '/grades', { token })).status,
    }
    evidence('bug025-demo-account', { writes, reads })

    for (const [name, r] of Object.entries(writes)) {
      expect.soft(r, `${name}: refused with 403 DEMO_ACCOUNT`).toEqual({ status: 403, code: 'DEMO_ACCOUNT' })
    }
    for (const [name, s] of Object.entries(reads)) expect.soft(s, `${name}: still readable`).toBe(200)
  })

  test('a normal student is not affected by the demo guard', async () => {
    const s = await createStudent('demo-guard-control', 'api')
    const r = await call('POST', '/feed/posts', { token: s.token, body: { body: 'qa control post (local only)' } })
    expect(r.body?.error?.code ?? null, 'a regular account is not treated as the demo account').not.toBe('DEMO_ACCOUNT')
    expect([200, 201], 'a regular student can still post').toContain(r.status)
  })
})
