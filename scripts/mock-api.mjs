/**
 * Local stand-in for the backend, so the web app can be clicked through without a database.
 * Answers every request from scripts/ui-fixtures/*.json (same fixtures as ui-shots.mjs).
 *
 *   node scripts/mock-api.mjs            # listens on 3001, where `next dev` already proxies /api
 *   npx next dev -p 3005
 *
 * Next rewrites /api/:path* to BACKEND_URL/:path*, so "/api" is put back before matching.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui-fixtures')
const table = []
for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
  for (const [key, data] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))) {
    const [method, pattern] = key.split(' ')
    const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+') + '$')
    table.push({ method, re, data })
  }
}

// Same {{d+1}} / {{h-2}} / {{ms:m-30}} date placeholders as ui-shots.mjs.
function stamp(v) {
  if (Array.isArray(v)) return v.map(stamp)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stamp(x)]))
  if (typeof v !== 'string' || !v.includes('{{')) return v
  const ms = /^\{\{ms:(h|m|d)([+-]\d+)\}\}$/.exec(v)
  if (ms) return Date.now() + Number(ms[2]) * { h: 3600e3, m: 60e3, d: 86400e3 }[ms[1]]
  return v.replace(/\{\{(d|us|h|m)([+-]\d+)\}\}/g, (_, kind, n) => {
    const now = new Date()
    if (kind === 'h') return new Date(now.getTime() + n * 3600e3).toISOString()
    if (kind === 'm') return new Date(now.getTime() + n * 60e3).toISOString()
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + Number(n), 23, 59, 0)
    return kind === 'us' ? `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}` : d.toISOString()
  })
}

const port = Number(process.env.PORT ?? 3001)
http.createServer((req, res) => {
  const p = '/api' + new URL(req.url, 'http://x').pathname.replace(/^\/api/, '')
  // ponytail: writes (add task, chat) just get an empty success, nothing is stored
  const hit = table.find(t => t.method === req.method && t.re.test(p))
  const status = hit || req.method !== 'GET' ? 200 : 404
  if (!hit) console.log(`no fixture: ${req.method} ${p}`)
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(hit ? { data: stamp(hit.data) } : status === 200 ? { data: {} } : { error: { message: 'no fixture', code: 'NO_FIXTURE' } }))
}).listen(port, () => console.log(`mock api on http://localhost:${port}`))
