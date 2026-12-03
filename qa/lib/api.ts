import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { env, mask, QA_ROOT } from './env'

export interface Res<T = any> { status: number; body: T; text: string; headers: Headers }

export async function call<T = any>(method: string, p: string, opts: { token?: string | null; body?: unknown; headers?: Record<string, string>; raw?: string; base?: string } = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(opts.headers ?? {}) }
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`
  const r = await fetch((opts.base ?? env.apiBase) + p, { method, headers, body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) })
  const text = await r.text()
  let body: any = null
  try { body = JSON.parse(text) } catch { body = text }
  return { status: r.status, body, text, headers: r.headers }
}

/** Run SQL against the LOCAL QA database only (refuses anything not on localhost). Returns rows as JSON. */
export function sql<T = any>(query: string, params: string[] = []): T[] {
  const url = fs.readFileSync(path.join(QA_ROOT, '.env.backend.local'), 'utf8').match(/^DATABASE_URL=(.*)$/m)?.[1] ?? ''
  if (!/@localhost:5432\/futurely_qa/.test(url)) throw new Error('sql() refuses to run against a non-local database')
  const vars = params.flatMap((v, i) => ['-v', `p${i}=${v}`])
  const out = execFileSync('psql', ['-h', '127.0.0.1', '-U', 'postgres', '-d', 'futurely_qa', '-tA', ...vars], {
    input: `SELECT coalesce(json_agg(t), '[]') FROM (${query}) t;`, encoding: 'utf8',
  })
  return JSON.parse(out.trim() || '[]')
}

/** Local-QA-DB write helper: `query` must be INSERT/UPDATE/DELETE ... RETURNING (wrapped in a CTE). */
export function sqlWrite<T = any>(query: string, params: string[] = []): T[] {
  const url = fs.readFileSync(path.join(QA_ROOT, '.env.backend.local'), 'utf8').match(/^DATABASE_URL=(.*)$/m)?.[1] ?? ''
  if (!/@localhost:5432\/futurely_qa/.test(url)) throw new Error('sqlWrite() refuses to run against a non-local database')
  const vars = params.flatMap((v, i) => ['-v', `p${i}=${v}`])
  const out = execFileSync('psql', ['-h', '127.0.0.1', '-U', 'postgres', '-d', 'futurely_qa', '-tA', ...vars], {
    input: `WITH w AS (${query}) SELECT coalesce(json_agg(w), '[]') FROM w;`, encoding: 'utf8',
  })
  return JSON.parse(out.trim() || '[]')
}

/** Count how many times the backend started a real HAC login (used to enforce the 3-login budget). */
export function hacLoginCount(): number {
  const log = fs.readFileSync(env.backendLog, 'utf8')
  return (log.match(/\[HAC CLIENT\] loginHAC started/g) ?? []).length
}

const evidenceDir = path.join(QA_ROOT, 'artifacts/api')
export function evidence(name: string, data: unknown) {
  fs.mkdirSync(evidenceDir, { recursive: true })
  fs.writeFileSync(path.join(evidenceDir, `${name}.json`), mask(JSON.stringify(data, null, 2)) + '\n')
}

/** Mint a JWT with the LOCAL QA secret (for expired / tampered-token tests). */
export function mintJwt(payload: object, opts: { expiresIn?: string | number; secret?: string; algorithm?: string } = {}): string {
  const jwt = require(require.resolve('jsonwebtoken', { paths: [path.join(QA_ROOT, '../backend')] }))
  const secret = opts.secret ?? fs.readFileSync(path.join(QA_ROOT, '.env.backend.local'), 'utf8').match(/^JWT_SECRET=(.*)$/m)![1]
  return jwt.sign(payload, secret, { algorithm: opts.algorithm ?? 'HS256', ...(opts.expiresIn !== undefined ? { expiresIn: opts.expiresIn } : {}) })
}

export const LONG = 'A'.repeat(10_000)
export const SQLI = "' OR 1=1 --"
export const XSS = '<script>alert(1)</script>'
