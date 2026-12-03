// QA-only: WebSocket -> TCP bridge so the Neon serverless driver can reach a
// plain local Postgres (same role as Neon's wsproxy in local dev).
const net = require('net')
const path = require('path')
const { WebSocketServer } = require(require.resolve('ws', { paths: [path.join(__dirname, '../../backend')] }))
const port = Number(process.env.QA_WS_PROXY_PORT || 5480)
const pgPort = Number(process.env.QA_PG_PORT || 5432)
const wss = new WebSocketServer({ port })
wss.on('connection', (ws) => {
  const sock = net.connect(pgPort, '127.0.0.1')
  const pending = []
  let open = false
  sock.on('connect', () => { open = true; for (const b of pending) sock.write(b); pending.length = 0 })
  ws.on('message', (data) => { const b = Buffer.from(data); open ? sock.write(b) : pending.push(b) })
  sock.on('data', (d) => { if (ws.readyState === 1) ws.send(d) })
  const close = () => { try { ws.close() } catch {} ; try { sock.destroy() } catch {} }
  ws.on('close', close); ws.on('error', close); sock.on('close', close); sock.on('error', close)
})
console.log(`[qa-ws-pg-proxy] ws://127.0.0.1:${port}/v1 -> 127.0.0.1:${pgPort}`)
