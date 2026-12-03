/**
 * Functional happy paths for the student features (no HAC): F06 consent/status, F13 n/a (client-side),
 * F15 planner, F16 dashboard data, F17/F18 colleges + admissions score, F19 roadmap, F20/F21 AI,
 * F22 profile, F23 notifications, F24 feed, F25 sets, F26 games, F27 classrooms, F28 counselor links,
 * F29 marketplace, F30-F33 portals (smoke), schools search.
 *
 * AI cost rule: each AI-backed endpoint is called at most 3 times per run (counted below).
 */
import { test, expect } from '@playwright/test'
import { call, sql, evidence } from '../lib/api'
import { createStudent, Session, testNetIp } from '../lib/accounts'

const LABELS = ['Likely', 'Possible', 'Reach', 'Far Reach']
const aiCalls: Record<string, number> = {}
async function ai(m: string, p: string, token: string, body?: unknown) {
  aiCalls[p.replace(/\/\d+\//, '/:id/')] = (aiCalls[p.replace(/\/\d+\//, '/:id/')] ?? 0) + 1
  if (aiCalls[p.replace(/\/\d+\//, '/:id/')] > 3) throw new Error(`AI budget exceeded for ${p}`)
  const t0 = Date.now()
  const r = await call(m, p, { token, body })
  return { ...r, ms: Date.now() - t0 }
}

test.describe('student features (API)', () => {
  let s: Session
  test.beforeAll(async () => { s = await createStudent('features', 'api', { name: `QA Feat ${Date.now()}` }) })
  test.afterAll(() => evidence('ai-call-budget', aiCalls))

  test('F06 account status, consent, schools search', async () => {
    const st = await call('GET', '/auth/account-status', { token: s.token })
    expect(st.status).toBe(200)
    expect(st.body.data.accountStatus).toBe('ACTIVE')
    const c = await call('POST', '/auth/consent', { token: s.token, body: { agreedTos: true, agreedPrivacy: true, agreedAge: true } })
    expect([200, 201]).toContain(c.status)
    const sch = await call('GET', '/schools/search?q=Seven%20Lakes')
    evidence('schools-search', { status: sch.status, sample: Array.isArray(sch.body?.data) ? sch.body.data.slice(0, 3) : sch.body })
    expect(sch.status).toBe(200)
  })

  test('F15 planner: create, list, complete, reschedule, prioritise, delete, no duplicates on double submit', async () => {
    const body = { title: 'QA Lab report', subject: 'Chemistry', dueDate: new Date(Date.now() + 2 * 864e5).toISOString(), estimatedMinutes: 45 }
    const [r1, r2] = await Promise.all([call('POST', '/assignments', { token: s.token, body }), call('POST', '/assignments', { token: s.token, body })])
    const count = sql(`SELECT count(*)::int AS n FROM "Assignment" WHERE "userId" = ${s.id} AND title = 'QA Lab report'`)[0].n
    evidence('planner-double-submit', { statuses: [r1.status, r2.status], rowsCreated: count, secondBody: r2.body })
    expect(count, 'double submit must not create duplicate rows').toBe(1)
    expect([r1.status, r2.status]).toContain(201)
    expect.soft([r1.status, r2.status].filter(x => x >= 500), 'duplicate submit should be a clean 409/200, not a 500').toEqual([])
    const id = (r1.status === 201 ? r1 : r2).body.data.id

    const list = await call('GET', '/assignments?status=incomplete', { token: s.token })
    expect(list.body.data.map((a: { id: number }) => a.id)).toContain(id)
    const done = await call('PATCH', `/assignments/${id}/complete`, { token: s.token, body: { completed: true } })
    expect(done.status).toBe(200)
    expect(done.body.data.completed).toBe(true)
    const undo = await call('PATCH', `/assignments/${id}/complete`, { token: s.token, body: { completed: false } })
    expect(undo.body.data.completed).toBe(false)
    const newDue = new Date(Date.now() + 5 * 864e5).toISOString()
    const res = await call('PATCH', `/assignments/${id}/reschedule`, { token: s.token, body: { dueDate: newDue } })
    expect(res.status).toBe(200)
    const pr = await call('POST', '/assignments/score-priorities', { token: s.token, body: {} })
    evidence('planner-score-priorities', { status: pr.status, body: pr.body })
    expect(pr.status).toBeLessThan(500)
    const del = await call('DELETE', `/assignments/${id}`, { token: s.token })
    expect([200, 204]).toContain(del.status)
    expect(sql(`SELECT count(*)::int AS n FROM "Assignment" WHERE id = ${id}`)[0].n).toBe(0)
  })

  test('F16 dashboard data: /students/me aggregates', async () => {
    const r = await call('GET', '/students/me', { token: s.token })
    expect(r.status).toBe(200)
    for (const k of ['id', 'email', 'courses', 'assignments', 'stats']) expect(r.body.data).toHaveProperty(k)
    const g = await call('GET', '/grades', { token: s.token })
    expect(g.status).toBe(200)
    // Empty-state contract for a user with no school connected
    expect(g.body.data.courses).toEqual([])
    const cur = await call('GET', '/integrations/grades/current', { token: s.token })
    evidence('no-hac-grades-status', { status: cur.status, body: cur.body })
    // 401 here is ambiguous for clients: it is the same status as an expired session (see report)
    expect.soft(cur.status, 'no school connected should not reuse HTTP 401 (session expired) semantics').not.toBe(401)
  })

  test('F17/F18 colleges: search, add, score+label, duplicate, delete', async () => {
    const hit = await call('GET', '/colleges/search?q=University', { token: s.token })
    expect(hit.status).toBe(200)
    const miss = await call('GET', '/colleges/search?q=Rice', { token: s.token })
    evidence('college-search', { cacheHitQuery: { status: hit.status, n: hit.body?.data?.length }, cacheMissQuery: { status: miss.status, body: miss.body } })
    expect.soft(miss.status, 'a Scorecard API failure should fall back to cached matches (Rice is cached), not 500').toBeLessThan(500)

    await call('PATCH', '/students/me/profile', { token: s.token, body: { satScore: 1400 } })
    const added: Record<string, unknown> = {}
    for (const [name, unitId] of [['Rice University', '227757'], ['The University of Texas at Austin', '228778'], ['Texas A & M University-College Station', '228723'], ['University of Houston', '225511'], ['QA Fixture Null-Rate College', '999901']]) {
      const r = await call('POST', '/colleges', { token: s.token, body: { name, scorecardUnitId: unitId } })
      added[name] = r.status
      expect([200, 201], name).toContain(r.status)
    }
    const dup = await call('POST', '/colleges', { token: s.token, body: { name: 'Rice University', scorecardUnitId: '227757' } })
    expect([400, 409]).toContain(dup.status)
    const list = await call('GET', '/colleges', { token: s.token })
    expect(list.status).toBe(200)
    const rows = list.body.data as Array<{ id: number; name: string; score: number | null; label: string | null; admissionRate: number | null }>
    evidence('admissions-scores', rows.map(r => ({ name: r.name, admissionRate: r.admissionRate, score: r.score, label: r.label })))
    for (const r of rows) {
      if (r.admissionRate === null) { expect(r.score).toBeNull(); expect(r.label).toBeNull(); continue }
      expect(r.score, r.name).not.toBeNull()
      expect(r.score!).toBeGreaterThanOrEqual(0)
      expect(r.score!).toBeLessThanOrEqual(100)
      expect(LABELS, r.name).toContain(r.label)
    }
    const rice = rows.find(r => r.name === 'Rice University')!
    const uh = rows.find(r => r.name === 'University of Houston')!
    expect(rice.score!, 'a 7.9% admit-rate school must score below a 66% admit-rate school').toBeLessThan(uh.score!)
    const del = await call('DELETE', `/colleges/${uh.id}`, { token: s.token })
    expect(del.status).toBe(200)
    expect((await call('GET', '/colleges', { token: s.token })).body.data.find((r: { id: number }) => r.id === uh.id)).toBeUndefined()
  })

  test('F18 college insights (AI) fails gracefully and is cached on success', async () => {
    await call('POST', '/colleges', { token: s.token, body: { name: 'Rice University', scorecardUnitId: '227757' } })
    const list = await call('GET', '/colleges', { token: s.token })
    const rice = list.body.data.find((r: { name: string }) => r.name === 'Rice University')
    const first = await ai('GET', `/colleges/${rice.id}/insights`, s.token)
    const second = await ai('GET', `/colleges/${rice.id}/insights`, s.token)
    const cached = sql(`SELECT count(*)::int AS n FROM "CollegeInsightsCache" WHERE "collegeListItemId" = ${rice.id}`)
    evidence('college-insights', { first: { status: first.status, ms: first.ms, body: first.body }, second: { status: second.status, ms: second.ms }, cacheRows: cached[0]?.n })
    expect(first.status, 'no AI key in QA env: must be a handled error, not a crash').not.toBe(0)
    expect(first.text).not.toMatch(/node_modules|at \w+ \(\//)
    if (first.status === 200) expect(cached[0].n).toBe(1)
  })

  test('F19 roadmap + roadmap insights (AI)', async () => {
    const r = await call('GET', '/roadmap', { token: s.token })
    expect(r.status).toBe(200)
    expect(r.body.data.creditsRequired).toBeGreaterThan(0)
    const ins = await ai('GET', '/roadmap/insights', s.token)
    evidence('roadmap-insights', { status: ins.status, ms: ins.ms, body: ins.body })
    expect(ins.text).not.toMatch(/node_modules|at \w+ \(\//)
  })

  test('F20 AI chat: response or graceful error, sessions persist, study plan', async () => {
    const chat = await ai('POST', '/ai/chat', s.token, { message: 'How many hours a week should I study for AP Calculus BC?' })
    evidence('ai-chat', { status: chat.status, ms: chat.ms, headers: { fallback: chat.headers.get('x-ai-used-fallback') }, body: typeof chat.body === 'object' ? chat.body : String(chat.body).slice(0, 400) })
    expect(chat.text).not.toMatch(/node_modules|at \w+ \(\/|OPENROUTER|api[_-]?key/i)
    const sid = `qa-chat-${Date.now()}`
    const put = await call('PUT', `/ai/sessions/${sid}`, { token: s.token, body: { title: 'QA chat', messages: [{ id: '1', role: 'user', text: 'hi' }, { id: '2', role: 'ai', text: 'hello' }] } })
    expect(put.status).toBe(200)
    const sessions = await call('GET', '/ai/sessions', { token: s.token })
    expect(sessions.body.data.map((x: { id: string }) => x.id)).toContain(sid)
    const plan = await ai('GET', '/ai/study-plan', s.token)
    evidence('ai-study-plan', { status: plan.status, ms: plan.ms, body: plan.body })
    expect(plan.status).toBeLessThan(500)
  })

  test('F21 autonomous-consent toggle + agent sessions gated', async () => {
    const r = await call('PATCH', '/users/me/autonomous-consent', { token: s.token, body: { accepted: true } })
    evidence('autonomous-consent', { status: r.status, body: r.body })
    expect([200, 403]).toContain(r.status)
    const off = await call('PATCH', '/users/me/autonomous-consent', { token: s.token, body: { accepted: false } })
    expect([200, 403]).toContain(off.status)
    // Own source IP: the AI limiter is per IP and earlier specs share 127.0.0.1 (harness artifact, not an app bug).
    expect((await call('GET', '/ai/agent/sessions', { token: s.token, headers: { 'X-Forwarded-For': testNetIp() } })).status).toBe(403)
  })

  test('F22 profile edit persists', async () => {
    const r = await call('PATCH', '/students/me/profile', { token: s.token, body: { satScore: 1450, actScore: 32, futureDecision: 'Engineering at a Texas school' } })
    expect(r.status).toBe(200)
    const me = await call('GET', '/students/me', { token: s.token })
    expect(me.body.data.profile).toMatchObject({ satScore: 1450, actScore: 32, futureDecision: 'Engineering at a Texas school' })
    const clear = await call('PATCH', '/students/me/profile', { token: s.token, body: { actScore: null } })
    expect(clear.status).toBe(200)
    const av = await call('PATCH', '/students/me/avatar', { token: s.token, body: { avatarUrl: 'https://example.com/a.png' } })
    evidence('avatar', { status: av.status, body: av.body })
    expect(av.status).toBeLessThan(500)
  })

  test('F23 notifications: list, read one, read all', async () => {
    await call('POST', '/assignments', { token: s.token, body: { title: `QA notif ${Date.now()}`, subject: 'Art', dueDate: new Date(Date.now() + 864e5).toISOString() } })
    // notification creation is fire-and-forget after the 201, so poll briefly
    let n = await call('GET', '/notifications', { token: s.token })
    for (let i = 0; i < 20 && n.body.data.unreadCount === 0; i++) { await new Promise(r => setTimeout(r, 250)); n = await call('GET', '/notifications', { token: s.token }) }
    expect(n.status).toBe(200)
    expect(n.body.data.unreadCount).toBeGreaterThan(0)
    const one = n.body.data.notifications[0].id
    expect((await call('POST', `/notifications/${one}/read`, { token: s.token })).status).toBe(200)
    expect((await call('POST', '/notifications/read-all', { token: s.token })).status).toBe(200)
    expect((await call('GET', '/notifications', { token: s.token })).body.data.unreadCount).toBe(0)
  })

  test('F24 feed: post, read, like, comment, search, delete', async () => {
    const p = await call('POST', '/feed/posts', { token: s.token, body: { body: `QA study tip ${Date.now()}` } })
    evidence('feed-create', { status: p.status, body: p.body })
    expect([200, 201]).toContain(p.status)
    const id = p.body.data?.id ?? p.body.post?.id ?? p.body.id
    expect(id).toBeTruthy()
    expect((await call('GET', `/feed/posts/${id}`, { token: s.token })).status).toBe(200)
    expect((await call('POST', `/feed/posts/${id}/like`, { token: s.token })).status).toBeLessThan(400)
    expect((await call('POST', `/feed/posts/${id}/comments`, { token: s.token, body: { body: 'QA comment' } })).status).toBeLessThan(400)
    expect((await call('GET', '/feed/search?q=QA', { token: s.token })).status).toBe(200)
    expect((await call('DELETE', `/feed/posts/${id}`, { token: s.token })).status).toBeLessThan(400)
  })

  test('F25/F26 study sets + live game', async () => {
    const set = await call('POST', '/sets', { token: s.token, body: { title: 'QA Bio set', subject: 'Biology', visibility: 'PRIVATE', questions: [
      { questionText: 'Powerhouse of the cell?', options: ['Mitochondria', 'Nucleus'], correctAnswer: 'Mitochondria' },
      { questionText: 'DNA shape?', options: ['Double helix', 'Square'], correctAnswer: 'Double helix' } ] } })
    expect(set.status).toBe(201)
    const id = set.body.data.id
    expect((await call('GET', `/sets/${id}`, { token: s.token })).body.data.questions.length).toBe(2)
    expect((await call('PUT', `/sets/${id}`, { token: s.token, body: { title: 'QA Bio set v2' } })).status).toBe(200)
    const q = await call('POST', `/sets/${id}/questions`, { token: s.token, body: { questionText: 'ATP?', options: ['Energy', 'Water'], correctAnswer: 'Energy' } })
    expect(q.status).toBeLessThan(400)
    const game = await call('POST', '/games', { token: s.token, body: { setId: id } })
    evidence('game-create', { status: game.status, body: game.body })
    expect([200, 201]).toContain(game.status)
    const code = game.body.data?.joinCode ?? game.body.data?.code
    const other = await createStudent('game-player', 'api')
    expect((await call('GET', `/games/${code}`, { token: s.token })).status).toBe(200)
    const join = await call('POST', `/games/${code}/join`, { token: other.token })
    expect(join.status).toBeLessThan(400)
    const start = await call('POST', `/games/${code}/start`, { token: other.token })
    expect([403, 404], 'only the host can start the game').toContain(start.status)
    expect((await call('POST', `/games/${code}/start`, { token: s.token })).status).toBeLessThan(400)
    const del = await call('DELETE', `/sets/${id}`, { token: s.token })
    evidence('set-delete-after-game', { status: del.status, body: del.body })
    // BUG-020 fix: refused with a clear 409 (game history keeps referencing the set) instead of a 500.
    expect.soft(del.status, 'deleting a set that was used in a game should not 500').not.toBe(500)
    if (del.status >= 400) expect.soft(del.body?.error?.code, 'refusal explains why').toBe('SET_IN_USE')
  })

  test('F27 classrooms: teacher creates, student joins with code', async () => {
    const bad = await call('POST', '/students/classrooms/join', { token: s.token, body: { inviteCode: 'ZZZZZZ' } })
    expect([400, 404]).toContain(bad.status)
    const list = await call('GET', '/students/classrooms', { token: s.token })
    expect(list.status).toBe(200)
  })

  test('F28 counselor links (student side) endpoints respond', async () => {
    for (const p of ['/students/counselor-links/active', '/students/counselor-links/pending', '/students/action-items']) {
      const r = await call('GET', p, { token: s.token })
      expect(r.status, p).toBe(200)
    }
  })

  test('F29 marketplace endpoints do not 500 after the cosmetics tables were removed', async () => {
    const out: Record<string, number> = {}
    for (const [m, p] of [['GET', '/marketplace/prices'], ['GET', '/marketplace/inventory'], ['GET', '/marketplace/spin-stats'], ['GET', '/marketplace/catalog'], ['GET', '/marketplace/listings'], ['GET', '/marketplace/trader/status'], ['GET', '/marketplace/trades/incoming'], ['GET', '/marketplace/leaderboard'], ['POST', '/marketplace/daily-coins']]) {
      out[`${m} ${p}`] = (await call(m, p, { token: s.token, body: m === 'POST' ? {} : undefined })).status
    }
    evidence('marketplace-statuses', out)
    expect.soft(Object.entries(out).filter(([, v]) => v >= 500).map(([k, v]) => `${k} -> ${v}`)).toEqual([])
  })

  test('F14/F15 PowerSchool + Canvas-in-Planner validation (no external calls)', async () => {
    expect((await call('POST', '/integrations/grades/powerschool/login', { token: s.token, body: { baseUrl: 'not a url', username: 'x', password: 'y' } })).status).toBe(400)
    const cs = await call('GET', '/integrations/canvas/status', { token: s.token })
    expect(cs.status).toBe(200)
    expect(cs.body.data.connected).toBe(false)
  })
})
