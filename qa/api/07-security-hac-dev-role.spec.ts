/**
 * SECURITY regression for BUG-001 (privilege escalation to DEV by linking a FAKE HAC server).
 *
 * Original finding (first run): /hac/login accepted any public baseUrl, and gradesRouter.ts promoted the
 * caller to DEV when the HAC username was in a hardcoded list of student IDs (DEV_USERNAMES).
 * Fix under test:
 *  - baseUrl must be a listed district HAC host (hacDistricts.ts); anything else is 400 UNSUPPORTED_DISTRICT.
 *  - the DEV_USERNAMES promotion is gone, so even a link that succeeds leaves the role untouched.
 *
 * The QA backend allowlists the local fake portal (HAC_EXTRA_ALLOWED_ORIGINS=http://fake-hac.qa.test) so
 * the second half can still be exercised end to end. The fake runs on 127.0.0.1:80 via the preload shim;
 * no request reaches Katy ISD. The formerly hardcoded IDs are read from the committed source
 * (git show HEAD:...) at runtime and never written to any qa/ file or log.
 */
import { test, expect } from '@playwright/test'
import { spawn, ChildProcess, execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { call, sql, evidence } from '../lib/api'
import { createStudent, Session } from '../lib/accounts'
import { QA_ROOT } from '../lib/env'

const FAKE_BASE = 'http://fake-hac.qa.test/'
const FAKE_PASSWORD = 'qa-fake-password-not-real-0001'
const FORWARDER_LOG = path.join(QA_ROOT, 'artifacts/logs/hac-forwarder.log')
const ROUTER_PATH = 'backend/src/integrations/grades/gradesRouter.ts'

/** IDs from the last committed router (the fix removes the list from the working tree). */
function formerDevIds(): string[] {
  const src = execFileSync('git', ['show', `HEAD:${ROUTER_PATH}`], { cwd: path.join(QA_ROOT, '..'), encoding: 'utf8' })
  const m = src.match(/DEV_USERNAMES\s*=\s*\[([^\]]*)\]/)
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) : []
}
const currentRouterHasList = () => /DEV_USERNAMES/.test(fs.readFileSync(path.join(QA_ROOT, '..', ROUTER_PATH), 'utf8'))
const forwarderConnections = () => (fs.existsSync(FORWARDER_LOG) ? fs.readFileSync(FORWARDER_LOG, 'utf8').match(/\] connection \d+/g)?.length ?? 0 : 0)

test.describe.serial('SECURITY regression: fake HAC -> DEV role escalation is blocked', () => {
  test.setTimeout(120_000)
  let fake: ChildProcess
  let attacker: Session
  let victim: Session
  let linked = false
  const fwdBefore = forwarderConnections()

  test.beforeAll(async () => {
    fake = spawn('node', [path.join(QA_ROOT, 'harness/fake-hac-server.cjs')], { stdio: ['ignore', 'pipe', 'pipe'] })
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('fake HAC did not start')), 10_000)
      fake.stdout!.on('data', d => { if (String(d).includes('listening')) { clearTimeout(t); resolve() } })
      fake.on('exit', c => reject(new Error(`fake HAC exited ${c}`)))
    })
    attacker = await createStudent('sec-dev-escalation-attacker', 'api')
    victim = await createStudent('sec-dev-escalation-victim', 'api')
  })
  test.afterAll(async () => { fake?.kill('SIGTERM') })

  test('ordinary student is denied /admin before the attack', async () => {
    const r = await call('GET', '/admin/stats', { token: attacker.token })
    expect(r.status).toBe(403)
  })

  test('BUG-001: a baseUrl outside the district list is refused before any network call', async () => {
    const ids = formerDevIds()
    const r = await call('POST', '/integrations/grades/hac/login', { token: attacker.token, body: { baseUrl: 'https://hac.attacker-district.example/', username: ids[0] ?? 'qa-user', password: FAKE_PASSWORD } })
    evidence('sec-dev-escalation-unlisted-host', { status: r.status, code: r.body?.error?.code })
    expect(r.status).toBe(400)
    expect(r.body?.error?.code).toBe('UNSUPPORTED_DISTRICT')
  })

  test('BUG-001: linking with a formerly hardcoded student ID no longer promotes to DEV', async () => {
    const ids = formerDevIds()
    expect(ids.length, 'DEV_USERNAMES list found in the committed source').toBeGreaterThan(0)
    expect(currentRouterHasList(), 'DEV_USERNAMES removed from the working tree').toBe(false)
    const r = await call('POST', '/integrations/grades/hac/login', { token: attacker.token, body: { baseUrl: FAKE_BASE, username: ids[0], password: FAKE_PASSWORD } })
    const role = sql<{ role: string }>(`SELECT role::text AS role FROM "User" WHERE id = ${attacker.id}`)[0].role
    evidence('sec-dev-escalation-link', { linkStatus: r.status, roleAfterLink: role, usernameUsed: 'former DEV_USERNAMES[0] (redacted)', baseUrl: FAKE_BASE })
    expect(r.status).toBe(200)
    linked = true
    expect(role).toBe('STUDENT')
  })

  test('BUG-001: the linked account still cannot use admin endpoints or read other users', async () => {
    const stats = await call('GET', '/admin/stats', { token: attacker.token })
    const other = await call('GET', `/admin/users/${victim.id}`, { token: attacker.token })
    evidence('sec-dev-escalation-admin', { adminStats: stats.status, adminUserLookup: other.status, leakedVictimEmail: other.body?.data?.email === victim.email })
    expect(stats.status).toBe(403)
    expect(other.status).toBe(403)
  })

  test('no request reached the real Katy ISD HAC during this spec', async () => {
    expect(forwarderConnections() - fwdBefore).toBe(0)
  })

  test('F09 stored HAC password is encrypted at rest (checked on the fake link, fake password)', async () => {
    test.skip(!linked, 'link failed')
    const row = sql<{ enc: string | null; u: string }>(`SELECT "encryptedPassword" AS enc, "hacUsername" AS u FROM "SchoolConnection" WHERE "userId" = ${attacker.id}`)[0]
    const enc = row?.enc ?? ''
    const checks = {
      rowExists: Boolean(row),
      encryptedPasswordPresent: enc.length > 0,
      notPlaintext: enc !== FAKE_PASSWORD && !enc.includes(FAKE_PASSWORD),
      gcmFormat_iv12_tag16: /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/.test(enc),
      ciphertextLengthMatchesPassword: enc.split(':')[2]?.length === FAKE_PASSWORD.length * 2,
      hacUsernameStoredInClear: Boolean(row?.u),
    }
    evidence('hac-encryption-at-rest-fake-link', checks)
    expect(checks.encryptedPasswordPresent).toBe(true)
    expect(checks.notPlaintext).toBe(true)
    expect(checks.gcmFormat_iv12_tag16).toBe(true)
  })

  test('F09 unlink removes the stored credentials and the role is still STUDENT', async () => {
    test.skip(!linked, 'link failed')
    const d = await call('DELETE', '/integrations/grades/session', { token: attacker.token })
    const rows = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "SchoolConnection" WHERE "userId" = ${attacker.id}`)[0].n
    const role = sql<{ role: string }>(`SELECT role::text AS role FROM "User" WHERE id = ${attacker.id}`)[0].role
    const st = await call('GET', '/integrations/grades/status', { token: attacker.token })
    evidence('hac-unlink-fake-link', { deleteStatus: d.status, schoolConnectionRows: rows, connectedAfter: st.body?.data?.connected, roleAfterUnlink: role })
    expect(d.status).toBe(200)
    expect(rows).toBe(0)
    expect(st.body?.data?.connected).toBe(false)
    expect(role).toBe('STUDENT')
  })
})
