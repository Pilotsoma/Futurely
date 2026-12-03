import fs from 'fs'
import path from 'path'
import { env, QA_ROOT } from './env'

const LEDGER = path.join(QA_ROOT, 'artifacts/created-accounts.json')

export interface CreatedAccount { email: string; id?: number; purpose: string; platform: string; createdAt: string; deleted?: boolean }

export function readLedger(): CreatedAccount[] {
  try { return JSON.parse(fs.readFileSync(LEDGER, 'utf8')) } catch { return [] }
}
export function recordAccount(a: CreatedAccount) {
  const all = readLedger()
  const i = all.findIndex(x => x.email === a.email)
  if (i >= 0) all[i] = { ...all[i], ...a }; else all.push(a)
  fs.writeFileSync(LEDGER, JSON.stringify(all, null, 2) + '\n')
}

let seq = 0
/** qa+<unix_timestamp>@myfuturely.ai — the sequence suffix keeps parallel creations unique within one second. */
export function newQaEmail(): string {
  const ts = Math.floor(Date.now() / 1000)
  seq += 1
  return `qa+${ts}${String(process.pid % 1000).padStart(3, '0')}${seq}@myfuturely.ai`
}

/** A random benchmark-range (198.18.0.0/16) address. Lets the harness create more than 5 accounts/hour locally (see REPORT: XFF finding). */
export function testNetIp(): string {
  return `198.18.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`
}

/** Reads the OTP the local backend printed (no email provider is configured in the QA container). */
export async function readOtpFromLog(email: string, timeoutMs = 10_000): Promise<string> {
  const start = Date.now()
  const marker = `[EMAIL] Not configured. To=${email} Subject="Your myFuturely verification code"`
  while (Date.now() - start < timeoutMs) {
    const log = fs.readFileSync(env.backendLog, 'utf8')
    const idx = log.lastIndexOf(marker)
    if (idx >= 0) {
      const m = log.slice(idx, idx + 4000).match(/>(\d{6})<\/div>/)
      if (m) return m[1]
    }
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error(`OTP for ${email} not found in backend log`)
}

export function readResetTokenFromLog(email: string): string | null {
  const log = fs.readFileSync(env.backendLog, 'utf8')
  const idx = log.lastIndexOf(`[EMAIL] Not configured. To=${email} Subject="Reset your myFuturely password"`)
  if (idx < 0) return null
  const m = log.slice(idx, idx + 6000).match(/reset-password\?token=([A-Za-z0-9_-]+)/)
  return m ? m[1] : null
}

export interface Session { email: string; id: number; token: string; refreshToken: string; ip: string }

/** Full signup through the real API: send-otp -> read OTP -> register. Records the account in the ledger. */
export async function createStudent(purpose: string, platform = 'api', opts: { dob?: string; name?: string } = {}): Promise<Session> {
  const email = newQaEmail()
  const ip = testNetIp()
  const h = { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, 'X-Client-Platform': 'mobile' }
  const s = await fetch(`${env.apiBase}/auth/send-otp`, { method: 'POST', headers: h, body: JSON.stringify({ email }) })
  if (s.status !== 200) throw new Error(`send-otp ${s.status}: ${await s.text()}`)
  const otp = await readOtpFromLog(email)
  const r = await fetch(`${env.apiBase}/auth/register`, {
    method: 'POST', headers: h,
    body: JSON.stringify({ email, password: env.qaPassword, otp, dateOfBirth: opts.dob ?? '2008-05-14', name: opts.name, agreedTos: true, agreedPrivacy: true, agreedAge: true }),
  })
  const body = await r.json() as { data?: { token: string; refreshToken: string; user: { id: number } }; error?: unknown }
  if (r.status !== 201 || !body.data) throw new Error(`register ${r.status}: ${JSON.stringify(body)}`)
  recordAccount({ email, id: body.data.user.id, purpose, platform, createdAt: new Date().toISOString() })
  return { email, id: body.data.user.id, token: body.data.token, refreshToken: body.data.refreshToken, ip }
}
