// QA-only: stands in for Vercel's routing (vercel.json) in front of a local
// production build, because next.config.ts turns its /api rewrite off when
// NODE_ENV=production. /api/* goes to the backend (prefix stripped, like the dev
// rewrite); everything else goes to `next start`.
// Usage: node qa/harness/prod-web-proxy.cjs <listenPort> <nextPort> <backendPort>
const http = require('http')
const [listenPort = 3100, nextPort = 3101, backendPort = 3001] = process.argv.slice(2).map(Number)

http.createServer((req, res) => {
  const toApi = req.url === '/api' || req.url.startsWith('/api/') || req.url.startsWith('/api?')
  const port = toApi ? backendPort : nextPort
  const path = toApi ? req.url.replace(/^\/api/, '') || '/' : req.url
  const upstream = http.request({ host: '127.0.0.1', port, path, method: req.method, headers: req.headers }, (up) => {
    res.writeHead(up.statusCode || 502, up.rawHeaders.length ? rawToObject(up.rawHeaders) : up.headers)
    up.pipe(res)
  })
  upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('proxy error') })
  req.pipe(upstream)
}).listen(listenPort, '127.0.0.1', () => console.log(`[qa-prod-proxy] :${listenPort} -> next :${nextPort}, /api -> :${backendPort}`))

// Keep repeated headers (Set-Cookie) intact.
function rawToObject(raw) {
  const out = {}
  for (let i = 0; i < raw.length; i += 2) {
    const k = raw[i]
    const v = raw[i + 1]
    if (out[k] === undefined) out[k] = v
    else out[k] = [].concat(out[k], v)
  }
  return out
}
