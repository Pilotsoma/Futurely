/**
 * Phase 7 — delete every account in artifacts/created-accounts.json, ONE AT A TIME, by EXACT email.
 *  1. Print the full list first.
 *  2. Primary path: the app's own delete flow (POST /auth/login -> DELETE /auth/account {password}),
 *     which is a Prisma hard delete with cascades (backend/src/routes/auth.ts).
 *  3. Fallback (account locked / password changed by a test / login refused): a single-row delete
 *     WHERE email = <exact email> on the LOCAL QA database only (sqlWrite refuses any non-local URL).
 *     No wildcard / LIKE is ever used for a delete.
 *  4. Verify: query each email (case-insensitive) and expect 0 rows.
 * Local-only: prod was never written to (no prod accounts were created in this run).
 */
import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { readLedger, recordAccount, testNetIp } from '../lib/accounts'
import { call, sql, sqlWrite } from '../lib/api'
import { env, mask, QA_ROOT } from '../lib/env'

test('cleanup: delete every qa+ account from the ledger and verify', async () => {
  test.setTimeout(900_000)
  const ledger = readLedger()
  console.log(`Accounts to delete (${ledger.length}):`)
  ledger.forEach((a, i) => console.log(`  ${String(i + 1).padStart(3)}. ${a.email}  [${a.purpose}]`))

  // read-only cross-check: qa+ users in the local DB that the ledger does not know about
  const known = new Set(ledger.map(a => a.email.toLowerCase()))
  const strays = sql<{ email: string }>(`SELECT email FROM "User" WHERE email ILIKE 'qa+%@myfuturely.ai'`).filter(r => !known.has(r.email.toLowerCase()))
  console.log(`qa+ users in DB but not in ledger: ${strays.length}`)
  strays.forEach(s => console.log(`  stray: ${s.email}`))

  const targets = [...ledger.map(a => a.email), ...strays.map(s => s.email)]
  const results: { email: string; before: number; method: string; detail: string; after: number }[] = []
  for (const email of targets) {
    const before = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "User" WHERE email = :'p0'`, [email])[0].n
    let method = 'already-absent', detail = ''
    if (before > 0) {
      const h = { 'X-Forwarded-For': testNetIp(), 'X-Client-Platform': 'mobile' }
      const login = await call('POST', '/auth/login', { body: { email, password: env.qaPassword }, headers: h })
      const token = login.body?.data?.token
      if (login.status === 200 && token) {
        const del = await call('DELETE', '/auth/account', { token, body: { password: env.qaPassword }, headers: h })
        method = del.status === 200 ? 'app-delete-flow' : 'app-delete-failed'
        detail = `DELETE /auth/account -> ${del.status}`
      } else {
        method = 'app-login-refused'
        detail = `login -> ${login.status} ${login.body?.error?.code ?? ''}`
      }
      const still = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "User" WHERE email = :'p0'`, [email])[0].n
      if (still > 0) {
        const gone = sqlWrite<{ id: number }>(`DELETE FROM "User" WHERE email = :'p0' RETURNING id`, [email])
        method = 'scoped-exact-email-delete'
        detail += ` | fallback deleted ${gone.length} row(s)`
      }
    }
    const after = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "User" WHERE lower(email) = lower(:'p0')`, [email])[0].n
    results.push({ email, before, method, detail, after })
    console.log(`  ${email}: ${method} ${detail} -> remaining ${after}`)
    if (after === 0 && known.has(email.toLowerCase())) recordAccount({ ...(ledger.find(a => a.email === email)!), deleted: true })
  }
  // final verification pass, after every delete (case-variant duplicates are separate rows)
  for (const r of results) r.after = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "User" WHERE lower(email) = lower(:'p0')`, [r.email])[0].n
  const remainingQa = sql<{ n: number }>(`SELECT count(*)::int AS n FROM "User" WHERE email ILIKE 'qa+%@myfuturely.ai'`)[0].n
  const summary = {
    total: results.length,
    byMethod: results.reduce((m, r) => ({ ...m, [r.method]: (m[r.method] ?? 0) + 1 }), {} as Record<string, number>),
    remainingForListedEmails: results.filter(r => r.after > 0).map(r => r.email),
    remainingQaUsersInDb: remainingQa,
  }
  fs.writeFileSync(path.join(QA_ROOT, 'artifacts/cleanup.json'), mask(JSON.stringify({ summary, results }, null, 2)))
  console.log(JSON.stringify(summary, null, 2))
  expect(summary.remainingForListedEmails).toEqual([])
  expect(remainingQa).toBe(0)
})
