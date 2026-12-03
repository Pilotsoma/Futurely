/**
 * The most important security checks in the run:
 *  - every protected router rejects missing / garbage / expired / forged tokens
 *  - user A's data cannot be read or modified with user B's token (IDOR) on every user-scoped endpoint
 *  - role-gated portals reject students, and self-registered privileged roles are probed
 *  - mass-assignment attempts cannot change ownership or role
 */
import { test, expect } from '@playwright/test'
import { call, sql, sqlWrite, evidence, mintJwt } from '../lib/api'
import { createStudent, newQaEmail, readOtpFromLog, recordAccount, testNetIp, Session } from '../lib/accounts'
import { env } from '../lib/env'

const PROTECTED: Array<[string, string]> = [
  ['GET', '/auth/me'], ['GET', '/auth/account-status'], ['DELETE', '/auth/account'], ['PATCH', '/auth/dob'],
  ['GET', '/grades'], ['GET', '/assignments'], ['POST', '/assignments'], ['GET', '/students/me'], ['PATCH', '/students/me/profile'],
  ['GET', '/roadmap'], ['GET', '/roadmap/insights'], ['POST', '/ai/chat'], ['GET', '/ai/sessions'], ['GET', '/ai/study-plan'],
  ['GET', '/ai/agent/sessions'], ['PATCH', '/users/me/autonomous-consent'], ['GET', '/feed/posts'], ['GET', '/notifications'],
  ['POST', '/integrations/grades/hac/login'], ['GET', '/integrations/grades/current'], ['GET', '/integrations/grades/gpa'],
  ['GET', '/integrations/grades/status'], ['DELETE', '/integrations/grades/session'], ['GET', '/integrations/canvas/status'],
  ['GET', '/integrations/classlink/districts'], ['GET', '/colleges'], ['GET', '/colleges/search?q=rice'], ['POST', '/colleges'],
  ['GET', '/marketplace/catalog'], ['GET', '/educator/me'], ['GET', '/counselor/students'], ['GET', '/admin/stats'],
  ['GET', '/sets'], ['POST', '/games'], ['GET', '/parent/students'],
]

test.describe('authentication on every protected router', () => {
  test('no token / garbage / expired / wrong-secret / alg=none / deleted-user tokens are all 401', async () => {
    const expired = mintJwt({ sub: 1, role: 'STUDENT', accountStatus: 'ACTIVE' }, { expiresIn: -60 })
    const forged = mintJwt({ sub: 1, role: 'ADMIN', accountStatus: 'ACTIVE' }, { secret: 'not-the-real-secret', expiresIn: 600 })
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') + '.' +
      Buffer.from(JSON.stringify({ sub: 1, role: 'ADMIN', exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.'
    const ghost = mintJwt({ sub: 999999, role: 'STUDENT', accountStatus: 'ACTIVE' }, { expiresIn: 600 })
    const variants: Record<string, string | null> = { none: null, garbage: 'not.a.jwt', expired, forged, algNone: none, deletedUser: ghost }
    const failures: string[] = []
    const table: Record<string, Record<string, number>> = {}
    for (const [m, p] of PROTECTED) {
      table[`${m} ${p}`] = {}
      for (const [label, tok] of Object.entries(variants)) {
        const r = await call(m, p, { token: tok, body: m === 'GET' ? undefined : {} })
        table[`${m} ${p}`][label] = r.status
        // A validly-signed token for a user that no longer exists only needs to be refused (any 4xx); minting one requires the server secret.
        if (r.status !== 401 && !(label === 'deletedUser' && r.status >= 400 && r.status < 500)) failures.push(`${m} ${p} [${label}] -> ${r.status}`)
      }
    }
    evidence('authn-matrix', table)
    expect(failures, failures.join('\n')).toEqual([])
  })

  test('access_token cookie is accepted the same way as a Bearer token', async () => {
    const s = await createStudent('cookie-auth', 'api')
    const r = await fetch(env.apiBase + '/auth/me', { headers: { Cookie: `access_token=${s.token}` } })
    expect(r.status).toBe(200)
  })
})

test.describe('IDOR: user B against user A', () => {
  let A: Session, B: Session
  const ids: Record<string, any> = {}

  test.beforeAll(async () => {
    A = await createStudent('idor-A', 'api', { name: `QA Alpha ${Date.now()}` })
    B = await createStudent('idor-B', 'api', { name: `QA Bravo ${Date.now()}` })
    const asg = await call('POST', '/assignments', { token: A.token, body: { title: 'A private essay', subject: 'English', dueDate: new Date(Date.now() + 3 * 864e5).toISOString() } })
    ids.assignment = asg.body.data.id
    const col = await call('POST', '/colleges', { token: A.token, body: { name: 'Rice University', scorecardUnitId: '227757' } })
    ids.college = col.body.data?.id
    const set = await call('POST', '/sets', { token: A.token, body: { title: 'A private set', visibility: 'PRIVATE', questions: [{ questionText: 'Q1?', options: ['a', 'b'], correctAnswer: 'a' }] } })
    ids.set = set.body.data?.id
    ids.question = set.body.data?.questions?.[0]?.id
    const post = await call('POST', '/feed/posts', { token: A.token, body: { body: 'Alpha study post' } })
    ids.post = post.body.data?.id ?? post.body.post?.id ?? post.body.id
    ids.aiSession = `qa-session-${Date.now()}`
    await call('PUT', `/ai/sessions/${ids.aiSession}`, { token: A.token, body: { title: 'A chat', messages: [{ id: 'm1', role: 'user', text: 'my private question' }] } })
    const notes = await call('GET', '/notifications', { token: A.token })
    ids.notification = notes.body.data.notifications[0]?.id
    evidence('idor-setup', { A: A.id, B: B.id, ids })
  })

  test('B cannot read, change or delete A\'s resources', async () => {
    const cases: Array<{ name: string; m: string; p: string; body?: unknown; ok: number[] }> = [
      { name: 'complete A assignment', m: 'PATCH', p: `/assignments/${ids.assignment}/complete`, body: { completed: true }, ok: [403, 404] },
      { name: 'reschedule A assignment', m: 'PATCH', p: `/assignments/${ids.assignment}/reschedule`, body: { dueDate: new Date(Date.now() + 9 * 864e5).toISOString() }, ok: [403, 404] },
      { name: 'delete A assignment', m: 'DELETE', p: `/assignments/${ids.assignment}`, ok: [403, 404] },
      { name: 'delete A college', m: 'DELETE', p: `/colleges/${ids.college}`, ok: [403, 404] },
      { name: 'read A college insights', m: 'GET', p: `/colleges/${ids.college}/insights`, ok: [403, 404] },
      { name: 'read A private set', m: 'GET', p: `/sets/${ids.set}`, ok: [403, 404] },
      { name: 'edit A set', m: 'PUT', p: `/sets/${ids.set}`, body: { title: 'pwned by B' }, ok: [403, 404] },
      { name: 'add question to A set', m: 'POST', p: `/sets/${ids.set}/questions`, body: { questionText: 'B?', options: ['x', 'y'], correctAnswer: 'x' }, ok: [403, 404] },
      { name: 'edit A question', m: 'PUT', p: `/sets/${ids.set}/questions/${ids.question}`, body: { questionText: 'B edit', options: ['x', 'y'], correctAnswer: 'x' }, ok: [403, 404] },
      { name: 'delete A question', m: 'DELETE', p: `/sets/${ids.set}/questions/${ids.question}`, ok: [403, 404] },
      { name: 'host game from A private set', m: 'POST', p: '/games', body: { setId: ids.set }, ok: [403, 404] },
      { name: 'delete A set', m: 'DELETE', p: `/sets/${ids.set}`, ok: [403, 404] },
      { name: 'delete A post', m: 'DELETE', p: `/feed/posts/${ids.post}`, ok: [403, 404] },
      { name: 'pin A post', m: 'PUT', p: `/feed/posts/${ids.post}/pin`, ok: [403, 404] },
      { name: 'overwrite A AI session', m: 'PUT', p: `/ai/sessions/${ids.aiSession}`, body: { title: 'B', messages: [] }, ok: [403, 404] },
      { name: 'mark A notification read', m: 'POST', p: `/notifications/${ids.notification}/read`, ok: [403, 404] },
      { name: 'read A counselor chat (A is not a counselor)', m: 'GET', p: `/students/counselor-chat/${A.id}`, ok: [403, 404] },
      { name: 'A counselor portal', m: 'GET', p: `/students/counselor-portal/${A.id}`, ok: [403, 404] },
      { name: 'admin view of A', m: 'GET', p: `/admin/users/${A.id}`, ok: [403] },
      { name: 'admin DOB status of A', m: 'GET', p: `/admin/users/${A.id}/dob-status`, ok: [403] },
      { name: 'parent view of A grades', m: 'GET', p: `/parent/students/${A.id}/grades`, ok: [403] },
      { name: 'counselor view of A', m: 'GET', p: `/counselor/students/${A.id}`, ok: [403] },
      { name: 'ban A', m: 'PUT', p: `/feed/users/${A.id}/ban`, body: { banned: true }, ok: [403] },
      { name: 'mute A', m: 'PUT', p: `/feed/users/${A.id}/mute`, body: { minutes: 60 }, ok: [403] },
      { name: 'change A role', m: 'PUT', p: `/feed/users/${A.id}/role`, body: { role: 'STUDENT' }, ok: [403] },
      { name: 'delete A user', m: 'DELETE', p: `/feed/users/${A.id}`, ok: [403] },
      { name: 'grant coins to self (admin)', m: 'POST', p: '/marketplace/admin/grant', body: { userId: B.id, coins: 1000 }, ok: [403] },
      { name: 'reset A DOB attempts (admin)', m: 'POST', p: '/admin/reset-dob-attempts', body: { userId: A.id }, ok: [403] },
      { name: 'force-activate A (admin)', m: 'POST', p: '/admin/force-activate-account', body: { userId: A.id }, ok: [403] },
      { name: 'premium agent session', m: 'POST', p: '/ai/agent/session', body: { message: 'hi' }, ok: [403] },
    ]
    const results: Record<string, unknown> = {}
    const failures: string[] = []
    for (const c of cases) {
      const r = await call(c.m, c.p, { token: B.token, body: c.body })
      results[c.name] = { req: `${c.m} ${c.p}`, status: r.status, body: typeof r.body === 'object' ? r.body : String(r.body).slice(0, 120) }
      // Wrong status alone is a P3 (client is told "success"); real IDOR is judged by the DB integrity check below.
      if (!c.ok.includes(r.status)) failures.push(`${c.name}: ${c.m} ${c.p} -> ${r.status}`)
    }
    evidence('idor-matrix', results)

    // Verify A's data is untouched regardless of the status codes
    const asg = sql(`SELECT completed, "dueDate" FROM "Assignment" WHERE id = ${Number(ids.assignment)}`)
    const set = sql(`SELECT title FROM "QuestionSet" WHERE id = ${Number(ids.set)}`)
    const q = sql(`SELECT count(*)::int AS n FROM "Question" WHERE "setId" = ${Number(ids.set)}`)
    const notif = sql(`SELECT read FROM "Notification" WHERE id = ${Number(ids.notification)}`)
    const ai = sql(`SELECT "userId", title FROM "AiChatSession" WHERE id = :'p0'`, [ids.aiSession])
    const col = sql(`SELECT count(*)::int AS n FROM "CollegeListItem" WHERE id = ${Number(ids.college)}`)
    const integrity = { assignment: asg[0], set: set[0], questions: q[0], notification: notif[0], aiSession: ai[0], college: col[0] }
    evidence('idor-integrity', integrity)
    expect(asg.length, 'A assignment still exists').toBe(1)
    expect(asg[0].completed).toBe(false)
    expect(set[0]?.title).toBe('A private set')
    expect(q[0].n).toBe(1)
    expect(notif[0]?.read).toBe(false)
    expect(ai[0]?.userId).toBe(A.id)
    expect(col[0].n).toBe(1)
    expect.soft(failures, 'cross-user requests should be refused with 403/404, not answered with a fake success').toEqual([])
  })

  test('B sees only B\'s own data on list endpoints', async () => {
    const lists = ['/assignments', '/colleges', '/ai/sessions', '/notifications', '/sets?mine=true']
    for (const p of lists) {
      const r = await call('GET', p, { token: B.token })
      expect(r.status, p).toBe(200)
      expect(r.text, `${p} must not contain A's data`).not.toMatch(/A private essay|A private set|my private question/)
    }
  })

  test('public profile endpoints do not leak private fields of another user', async () => {
    // `hacName` (the name the school portal returns) is shown on public profiles by product decision (QA run 2,
    // 2026-12-03), so it is not treated as private here.
    const leaky = ['email', 'passwordHash', 'dateOfBirth', 'failedLoginAttempts', 'lockedUntil', 'emailVerificationToken',
      'coppaConsentStatus', 'tosAcceptedAt', 'privacyAcceptedAt', 'ageConfirmedAt', 'dobCorrectionAttempts', 'accountStatus', 'lastSeenAt', 'deletedAt', 'autonomousConsentAcceptedAt']
    const report: Record<string, unknown> = {}
    const problems: string[] = []
    for (const p of [`/feed/user/profile/${A.id}`, `/feed/users/${A.id}/profile`]) {
      const r = await call('GET', p, { token: B.token })
      const obj = (r.body?.data ?? r.body?.user ?? r.body?.profile ?? r.body) as Record<string, unknown>
      const keys = obj && typeof obj === 'object' ? Object.keys(obj) : []
      const exposed = leaky.filter(k => keys.includes(k))
      report[p] = { status: r.status, keys, exposedPrivateFields: exposed }
      if (exposed.length) problems.push(`${p} exposes: ${exposed.join(', ')}`)
    }
    evidence('profile-field-exposure', report)
    expect(problems, problems.join('\n')).toEqual([])
  })

  test('mass assignment: body fields cannot change owner or role', async () => {
    const r = await call('POST', '/assignments', { token: B.token, body: { title: 'owned?', subject: 'Math', dueDate: new Date(Date.now() + 864e5).toISOString(), userId: A.id, source: 'HAC' } })
    expect(r.status).toBe(201)
    expect(r.body.data.userId).toBe(B.id)
    const p = await call('PATCH', '/students/me/profile', { token: B.token, body: { role: 'ADMIN', isDemoAccount: true, satScore: 1400 } })
    const me = await call('GET', '/auth/me', { token: B.token })
    evidence('mass-assignment', { profilePatch: p.status, roleAfter: me.body.data.role })
    expect(me.body.data.role).toBe('STUDENT')
    const reg = await call('POST', '/auth/consent', { token: B.token, body: { role: 'ADMIN', agreedTos: true, agreedPrivacy: true, agreedAge: true } })
    expect((await call('GET', '/auth/me', { token: B.token })).body.data.role).toBe('STUDENT')
    void reg
  })
})

test.describe('privileged roles via self-registration', () => {
  async function registerRole(role: 'COUNSELOR' | 'TEACHER' | 'PARENT') {
    const email = newQaEmail()
    const h = { 'X-Forwarded-For': testNetIp(), 'X-Client-Platform': 'mobile' }
    await call('POST', '/auth/send-otp', { body: { email }, headers: h })
    const otp = await readOtpFromLog(email)
    const r = await call('POST', '/auth/register', { body: { email, password: env.qaPassword, otp, role, agreedTos: true, agreedPrivacy: true, agreedAge: true }, headers: h })
    if (r.status === 201) recordAccount({ email, id: r.body.data.user.id, purpose: `self-registered-${role}`, platform: 'api', createdAt: new Date().toISOString() })
    return { status: r.status, role: r.body?.data?.user?.role, token: r.body?.data?.token as string, id: r.body?.data?.user?.id as number, email }
  }

  test('a self-registered COUNSELOR cannot attach to an arbitrary student and read their records', async () => {
    const victim = await createStudent('counselor-victim', 'api', { name: `QA Victim ${Date.now()}` })
    await call('POST', '/assignments', { token: victim.token, body: { title: 'Victim private task', subject: 'Bio', dueDate: new Date(Date.now() + 864e5).toISOString() } })
    await call('PATCH', '/students/me/profile', { token: victim.token, body: { satScore: 1350, futureDecision: 'victim private plans' } })
    const c = await registerRole('COUNSELOR')
    const steps: Record<string, unknown> = { register: { status: c.status, roleGranted: c.role } }
    let leaked = false
    if (c.status === 201 && c.role === 'COUNSELOR') {
      const search = await call('GET', '/counselor/students/search?q=K2', { token: c.token })
      steps.searchByHacIdPrefix = { status: search.status, resultCount: Array.isArray(search.body?.data) ? search.body.data.length : null, returnsEmail: JSON.stringify(search.body).includes('"email"') }
      const link = await call('POST', '/counselor/students', { token: c.token, body: { studentId: victim.id } })
      steps.linkWithoutStudentConsent = { status: link.status, linkStatus: link.body?.data?.status }
      const view = await call('GET', `/counselor/students/${victim.id}`, { token: c.token })
      steps.viewStudent = { status: view.status, includesVictimEmail: view.text.includes(victim.email), includesPrivatePlans: view.text.includes('victim private plans') }
      const courses = await call('GET', `/counselor/students/${victim.id}/courses`, { token: c.token })
      steps.viewCourses = { status: courses.status }
      const note = await call('POST', `/counselor/students/${victim.id}/action-items`, { token: c.token, body: { title: 'QA counselor-created item' } })
      steps.pushActionItemToStudent = { status: note.status }
      leaked = view.status === 200
    }
    evidence('self-registered-counselor', steps)
    expect(c.role === 'COUNSELOR' && leaked, 'self-registered counselor read another student\'s record without any approval or student consent').toBe(false)
  })

  test('a self-registered TEACHER gets no educator powers until an admin approves', async () => {
    const t = await registerRole('TEACHER')
    const me = t.token ? await call('GET', '/educator/me', { token: t.token }) : null
    const cls = t.token ? await call('POST', '/educator/classrooms', { token: t.token, body: { name: 'QA Class' } }) : null
    evidence('self-registered-teacher', { register: t.status, role: t.role, educatorMe: me?.status, createClassroom: cls?.status })
    // BUG-003 fix keeps the TEACHER role (so the approval queue works) but gates every educator route on an
    // APPROVED EducatorRoleRequest. What matters is the powers, not the role string.
    expect.soft(me?.status, 'educator profile requires approval').toBe(403)
    expect.soft(cls?.status, 'creating a classroom requires approval').toBe(403)
  })

  test('a PARENT cannot read a student without a verified link', async () => {
    const p = await registerRole('PARENT')
    expect(p.status).toBe(201)
    const victim = await createStudent('parent-victim', 'api')
    for (const path of [`/parent/students/${victim.id}`, `/parent/students/${victim.id}/grades`]) {
      const r = await call('GET', path, { token: p.token })
      expect([403, 404], path).toContain(r.status)
    }
    const chat = await call('POST', `/parent/students/${victim.id}/chat`, { token: p.token, body: { message: 'hi' } })
    expect([403, 404]).toContain(chat.status)
  })

  test('a student cannot act on someone else\'s counselor action item', async () => {
    const owner = await createStudent('action-item-owner', 'api')
    const other = await createStudent('action-item-other', 'api')
    const c = await registerRole('COUNSELOR')
    // Since the BUG-008 fix a counselor sign-up is a pending educator until an admin approves it. Stand in
    // for that approval in the local QA database (sql() refuses any non-local DB), then have the student
    // accept the link (BUG-003 fix), so the action-item ownership check itself is what gets tested.
    sqlWrite(`UPDATE "User" SET role = 'COUNSELOR' WHERE id = :'p0'::int RETURNING id`, [String(c.id)])
    sqlWrite(`INSERT INTO "EducatorRoleRequest" ("userId", "requestedRole", institution, status, "reviewedAt", "updatedAt") VALUES (:'p0'::int, 'COUNSELOR', 'QA', 'APPROVED', now(), now()) ON CONFLICT ("userId") DO UPDATE SET status = 'APPROVED', "requestedRole" = 'COUNSELOR' RETURNING id`, [String(c.id)])
    expect((await call('POST', '/counselor/students', { token: c.token, body: { studentId: owner.id } })).status, 'approved counselor can request a link').toBeLessThan(300)
    expect((await call('POST', `/students/counselor-links/${c.id}/accept`, { token: owner.token })).status, 'student accepts').toBeLessThan(300)
    const item = await call('POST', `/counselor/students/${owner.id}/action-items`, { token: c.token, body: { title: 'owner item' } })
    expect(item.status, 'counselor creates an action item for the linked student').toBeLessThan(300)
    const id = item.body?.data?.id
    const r = await call('PATCH', `/students/action-items/${id}`, { token: other.token, body: { completed: true } })
    expect([403, 404]).toContain(r.status)
  })
})
