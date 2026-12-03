import fs from 'fs'
import path from 'path'
import dotenv from 'dotenv'

export const QA_ROOT = path.resolve(__dirname, '..')
dotenv.config({ path: path.join(QA_ROOT, '.env.test') })
const runEnvPath = path.join(QA_ROOT, '.env.qa-run.local')
if (fs.existsSync(runEnvPath)) dotenv.config({ path: runEnvPath })

function req(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`Missing ${name} in qa/.env.test`)
  return v
}

export const env = {
  get apiBase() { return process.env.API_BASE_URL || 'http://localhost:3001' },
  get webBase() { return process.env.WEB_BASE_URL || 'http://localhost:3000' },
  get mobileWebBase() { return process.env.MOBILE_WEB_BASE_URL || 'http://localhost:19006' },
  get prodWeb() { return process.env.PROD_WEB_BASE_URL || '' },
  get prodApi() { return process.env.PROD_API_BASE_URL || '' },
  get mfEmail() { return req('MF_TEST_EMAIL') },
  get mfPassword() { return req('MF_TEST_PASSWORD') },
  get hacUser() { return req('HAC_USERNAME') },
  get hacPassword() { return req('HAC_PASSWORD') },
  get qaPassword() { return req('QA_ACCOUNT_PASSWORD') },
  get backendLog() { return path.join(QA_ROOT, 'artifacts/logs/backend.log') },
}

/** Replace every secret value (and the HAC student ID) with *** before anything is written or printed. */
export function mask(input: unknown): string {
  let s = typeof input === 'string' ? input : JSON.stringify(input)
  const secrets = ['HAC_PASSWORD', 'MF_TEST_PASSWORD', 'QA_ACCOUNT_PASSWORD', 'HAC_USERNAME']
    .map(k => process.env[k]).filter((v): v is string => Boolean(v) && (v as string).length >= 4)
  for (const v of secrets) s = s.split(v).join('***')
  return s
}
