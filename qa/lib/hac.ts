import fs from 'fs'
import path from 'path'
import { QA_ROOT } from './env'
import { hacLoginCount } from './api'

/** Run-wide HAC login budget shared by API, web and mobile phases. */
const FILE = path.join(QA_ROOT, 'artifacts/hac-budget.json')
export const HAC_MAX_LOGINS = 3
export const HAC_MIN_GAP_MS = 60_000

interface Budget { attempts: Array<{ at: string; phase: string; kind: string; outcome?: string }>; stopped: boolean; reason?: string }
export function readBudget(): Budget {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { return { attempts: [], stopped: false } }
}
function write(b: Budget) { fs.writeFileSync(FILE, JSON.stringify(b, null, 2) + '\n') }

/** Throws (so the caller skips) if the budget is exhausted or HAC tests were stopped; waits out the 60 s gap. */
export async function reserveHacLogin(phase: string, kind: string): Promise<number> {
  const b = readBudget()
  if (b.stopped) throw new Error(`HAC tests stopped earlier: ${b.reason}`)
  if (b.attempts.length >= HAC_MAX_LOGINS) throw new Error(`HAC login budget (${HAC_MAX_LOGINS}) exhausted`)
  const last = b.attempts.at(-1)
  if (last) {
    const wait = HAC_MIN_GAP_MS - (Date.now() - Date.parse(last.at))
    if (wait > 0) await new Promise(r => setTimeout(r, wait + 1000))
  }
  b.attempts.push({ at: new Date().toISOString(), phase, kind })
  write(b)
  return b.attempts.length
}
export function recordOutcome(outcome: string) {
  const b = readBudget()
  const last = b.attempts.at(-1)
  if (last) last.outcome = outcome
  write(b)
}
/** Call on lockout / captcha / 429: all later HAC tests skip. */
export function stopHac(reason: string) { const b = readBudget(); b.stopped = true; b.reason = reason; write(b) }
export function looksLikeLockout(text: string): boolean {
  return /locked|lockout|captcha|too many|429|temporarily disabled|recaptcha/i.test(text)
}
export { hacLoginCount }
