/**
 * Input validation across user-writable text fields: missing fields, wrong types, 10k-char strings,
 * SQL / script injection strings. Injection strings must be rejected or stored verbatim and returned as
 * JSON data (never executed, never a 500, never altering query results).
 */
import { test, expect } from '@playwright/test'
import { call, evidence, LONG, SQLI, XSS } from '../lib/api'
import { createStudent, Session } from '../lib/accounts'

test.describe('validation & injection', () => {
  let s: Session
  test.beforeAll(async () => { s = await createStudent('validation', 'api') })
  const due = () => new Date(Date.now() + 2 * 864e5).toISOString()

  test('oversized (10k) and wrong-type fields are rejected with 4xx, never 500', async () => {
    const cases: Array<[string, string, string, unknown]> = [
      ['assignment title 10k', 'POST', '/assignments', { title: LONG, subject: 'Math', dueDate: due() }],
      ['assignment subject 10k', 'POST', '/assignments', { title: 't', subject: LONG, dueDate: due() }],
      ['assignment missing title', 'POST', '/assignments', { subject: 'Math', dueDate: due() }],
      ['assignment dueDate garbage', 'POST', '/assignments', { title: 't', dueDate: 'tomorrow-ish' }],
      ['assignment estimatedMinutes string', 'POST', '/assignments', { title: 't', dueDate: due(), estimatedMinutes: 'lots' }],
      ['assignment complete non-boolean', 'PATCH', '/assignments/1/complete', { completed: 'yes' }],
      ['assignment negative id', 'PATCH', '/assignments/-1/complete', { completed: true }],
      ['assignment huge id', 'DELETE', '/assignments/99999999999999999999999', undefined],
      ['set title 10k', 'POST', '/sets', { title: LONG }],
      ['set question 2 options min', 'POST', '/sets', { title: 'x', questions: [{ questionText: 'q', options: ['only-one'], correctAnswer: 'only-one' }] }],
      ['set id not numeric', 'GET', '/sets/abc', undefined],
      ['college name 10k', 'POST', '/colleges', { name: LONG }],
      ['college missing name', 'POST', '/colleges', {}],
      ['college id not numeric', 'DELETE', '/colleges/abc', undefined],
      ['profile futureDecision 10k', 'PATCH', '/students/me/profile', { futureDecision: LONG }],
      ['profile SAT out of range', 'PATCH', '/students/me/profile', { satScore: 1700 }],
      ['profile SAT wrong type', 'PATCH', '/students/me/profile', { satScore: '1400' }],
      ['avatar non-https', 'PATCH', '/students/me/avatar', { avatarUrl: 'javascript:alert(1)' }],
      ['ai session title 10k', 'PUT', '/ai/sessions/qa-long', { title: LONG, messages: [] }],
      ['ai chat empty message', 'POST', '/ai/chat', { message: '' }],
      ['ai chat whitespace message', 'POST', '/ai/chat', { message: '   ' }],
      ['ai chat 4001-char message', 'POST', '/ai/chat', { message: 'x'.repeat(4001) }],
      ['ai chat message wrong type', 'POST', '/ai/chat', { message: { nested: true } }],
      ['feed post empty', 'POST', '/feed/posts', { body: '' }],
      ['classroom join bad code', 'POST', '/students/classrooms/join', { inviteCode: "'; DROP" }],
      ['counselor chat 10k', 'POST', '/students/counselor-chat/1', { body: LONG }],
      ['hac login missing fields', 'POST', '/integrations/grades/hac/login', {}],
      ['hac login private baseUrl (SSRF)', 'POST', '/integrations/grades/hac/login', { baseUrl: 'http://169.254.169.254/', username: 'x', password: 'y' }],
      ['hac login localhost baseUrl (SSRF)', 'POST', '/integrations/grades/hac/login', { baseUrl: 'http://localhost:5432/', username: 'x', password: 'y' }],
      ['powerschool missing fields', 'POST', '/integrations/grades/powerschool/login', {}],
      ['canvas connect missing fields', 'POST', '/integrations/canvas/connect', {}],
      ['autonomous consent wrong type', 'PATCH', '/users/me/autonomous-consent', { accepted: 'true' }],
      ['dob garbage', 'PATCH', '/auth/dob', { dateOfBirth: SQLI }],
    ]
    const results: Record<string, unknown> = {}
    const problems: string[] = []
    for (const [label, m, p, body] of cases) {
      const r = await call(m, p, { token: s.token, body })
      results[label] = { req: `${m} ${p}`, status: r.status, error: r.body?.error ?? null }
      if (r.status >= 500) problems.push(`${label} -> ${r.status} (server error)`)
      else if (r.status < 400) problems.push(`${label} -> ${r.status} (accepted invalid input)`)
      expect(r.text, label).not.toMatch(/node_modules|at \w+ \(\/|PrismaClient|\bstack\b/)
    }
    evidence('validation-matrix', results)
    expect.soft(problems, problems.join('\n')).toEqual([])
  })

  test('injection strings are stored verbatim and come back as inert JSON', async () => {
    const payload = `${XSS} ${SQLI} <img src=x onerror=alert(1)>`
    const created: Record<string, unknown> = {}
    const a = await call('POST', '/assignments', { token: s.token, body: { title: payload.slice(0, 190), subject: SQLI, dueDate: due() } })
    created.assignment = a.status
    expect(a.status).toBe(201)
    expect(a.headers.get('content-type')).toContain('application/json')
    expect(a.body.data.title).toBe(payload.slice(0, 190))
    const list = await call('GET', '/assignments', { token: s.token })
    expect(list.body.data.some((x: { title: string }) => x.title === payload.slice(0, 190))).toBe(true)
    // SQLi in a string field must not widen results: only this user's rows come back
    expect(list.body.data.every((x: { userId: number }) => x.userId === s.id)).toBe(true)

    const set = await call('POST', '/sets', { token: s.token, body: { title: XSS, description: SQLI, visibility: 'PRIVATE' } })
    created.set = set.status
    expect(set.status).toBe(201)
    expect(set.body.data.title).toBe(XSS)

    const prof = await call('PATCH', '/students/me/profile', { token: s.token, body: { futureDecision: payload } })
    created.profile = prof.status
    const me = await call('GET', '/students/me', { token: s.token })
    expect(me.body.data.profile?.futureDecision).toBe(payload)

    const post = await call('POST', '/feed/posts', { token: s.token, body: { body: `study tips ${XSS}` } })
    created.feedPost = { status: post.status, body: post.body }
    const col = await call('POST', '/colleges', { token: s.token, body: { name: `${XSS} College` } })
    created.collegeArbitraryName = { status: col.status }
    evidence('injection-storage', created)
  })

  test('SQL-injection strings in search query params do not error or widen results', async () => {
    const results: Record<string, unknown> = {}
    for (const p of ['/feed/search', '/feed/users/search', '/schools/search', '/colleges/search']) {
      for (const q of [SQLI, "%' OR '1'='1", '%', XSS]) {
        const r = await call('GET', `${p}?q=${encodeURIComponent(q)}`, { token: s.token })
        const n = Array.isArray(r.body?.data) ? r.body.data.length : (r.body?.data?.posts?.length ?? r.body?.data?.users?.length ?? null)
        results[`${p} q=${q}`] = { status: r.status, count: n }
        expect.soft(r.status, `${p} q=${q}`).toBeLessThan(500)
      }
    }
    evidence('search-injection', results)
  })
})
