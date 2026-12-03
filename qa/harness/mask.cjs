// QA-only stdout filter: replaces every credential value from qa/.env* files with *** before printing.
const fs = require('fs'), path = require('path')
const root = path.join(__dirname, '..')
const KEYS = /^(HAC_USERNAME|HAC_PASSWORD|MF_TEST_PASSWORD|QA_ACCOUNT_PASSWORD|JWT_SECRET|CREDENTIAL_ENCRYPTION_KEY|CRON_SECRET)$/
const secrets = []
for (const f of fs.readdirSync(root).filter(f => f.startsWith('.env'))) {
  for (const line of fs.readFileSync(path.join(root, f), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (!m || !KEYS.test(m[1])) continue
    const v = m[2].replace(/^["']|["']$/g, ''); if (v.length >= 4) secrets.push(v)
  }
}
secrets.sort((a, b) => b.length - a.length)
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const re = secrets.length ? new RegExp(secrets.map(esc).join('|'), 'gi') : null
let buf = ''
process.stdin.on('data', d => { buf += d; const i = buf.lastIndexOf('\n'); if (i >= 0) { const out = buf.slice(0, i + 1); buf = buf.slice(i + 1); process.stdout.write(re ? out.replace(re, '***') : out) } })
process.stdin.on('end', () => process.stdout.write(re ? buf.replace(re, '***') : buf))
