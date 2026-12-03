/**
 * F35 health/version, platform hardening (headers, CORS, body limits, error shape), F34 cron auth.
 */
import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { call, evidence } from '../lib/api'
import { env, QA_ROOT } from '../lib/env'

test.describe('platform', () => {
  test('F35 GET /health returns ok and does not leak infrastructure details', async () => {
    const r = await call('GET', '/health')
    expect(r.status).toBe(200)
    expect(r.body.status).toBe('ok')
    evidence('health', r.body)
    // Finding API-HEALTH-LEAK: the unauthenticated health check returns the DB host, and on failure the raw driver error message.
    expect.soft(r.body.dbHost, 'unauthenticated /health should not expose the database host').toBeUndefined()
  })

  test('F35 GET /version', async () => {
    const r = await call('GET', '/version')
    expect(r.status).toBe(200)
    expect(typeof r.body.sha).toBe('string')
  })

  test('API sets core security headers (helmet)', async () => {
    const r = await call('GET', '/version')
    const h = Object.fromEntries(r.headers.entries())
    evidence('api-security-headers-local', h)
    expect(h['x-content-type-options']).toBe('nosniff')
    expect(h['x-frame-options']).toBeTruthy()
    expect(h['content-security-policy']).toBeTruthy()
    expect(h['x-powered-by']).toBeUndefined()
  })

  test('CORS: disallowed origin gets a clean 403, allowed origin is echoed with credentials', async () => {
    const bad = await call('GET', '/version', { headers: { Origin: 'https://evil.example' } })
    expect(bad.status).toBe(403)
    expect(bad.body.error.code).toBe('CORS_REJECTED')
    expect(bad.headers.get('access-control-allow-origin')).toBeNull()
    const ok = await call('GET', '/version', { headers: { Origin: 'http://localhost:3000' } })
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:3000')
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true')
  })

  test('malformed JSON -> 400, oversized body -> 413, neither leaks a stack trace', async () => {
    const bad = await call('POST', '/auth/login', { raw: '{"email": "x@y.z", ' })
    expect(bad.status).toBe(400)
    expect(bad.text).not.toMatch(/at \w+ \(|node_modules|SyntaxError/)
    const big = await call('POST', '/auth/login', { raw: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(60_000) }) })
    expect(big.status).toBe(413)
    expect(big.text).not.toMatch(/node_modules|stack/i)
  })

  test('unknown route returns 404 without a stack trace', async () => {
    const r = await call('GET', '/definitely-not-a-route')
    expect(r.status).toBe(404)
    expect(r.text).not.toMatch(/node_modules|at Layer|Error:/)
  })

  test('F34 cron endpoints require the shared secret', async () => {
    const secret = fs.readFileSync(path.join(QA_ROOT, '.env.backend.local'), 'utf8').match(/^CRON_SECRET=(.*)$/m)![1]
    for (const p of ['/cron/assignment-reminders', '/cron/gpa-checkins']) {
      const none = await call('GET', p)
      expect(none.status, `${p} without secret`).toBe(401)
      const wrong = await call('GET', p, { headers: { Authorization: 'Bearer wrong-secret' } })
      expect(wrong.status, `${p} wrong secret`).toBe(401)
      const ok = await call('GET', p, { headers: { Authorization: `Bearer ${secret}` } })
      expect([200, 202], `${p} with secret`).toContain(ok.status)
    }
  })

  test('F07 OAuth endpoints fail cleanly when the provider is not configured', async () => {
    for (const p of ['/auth/oauth/google', '/auth/oauth/microsoft']) {
      const r = await fetch(env.apiBase + p, { redirect: 'manual' })
      const text = await r.text()
      evidence(`oauth-${p.split('/').pop()}`, { status: r.status, body: text.slice(0, 200) })
      // Not configured in the QA container, so a non-redirect is expected. It must not crash or leak a stack.
      expect([302, 500, 503]).toContain(r.status)
      expect(text).not.toMatch(/node_modules|at \w+ \(/)
    }
  })
})
