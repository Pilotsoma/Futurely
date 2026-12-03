/*
 * QA-only network shim. Changes NO application source.
 *
 * Why: in this QA container all egress goes through an HTTPS proxy (HTTPS_PROXY).
 * axios 1.16.x then installs its own CONNECT-tunnel agent, which replaces the
 * cookie agent from axios-cookiejar-support. The HAC client's cookie jar stays
 * empty, the login POST goes out without ASP.NET_SessionId or the anti-forgery
 * cookie, and HAC answers 500. Production has no HTTPS_PROXY, so the app talks to
 * HAC directly and the cookie agent works.
 *
 * This forwarder makes the backend behave like production: with
 * QA_HAC_DIRECT=1, preload.cjs resolves homeaccess.katyisd.org to 127.0.0.1 for
 * sockets, and start-backend.sh adds the host to NO_PROXY. The backend then opens
 * a normal TLS connection (SNI and cert check for homeaccess.katyisd.org) to
 * 127.0.0.1:443. We pipe those bytes through a CONNECT tunnel opened on the same
 * container egress proxy, so the traffic still passes the proxy's policy and TLS
 * checks. Nothing is decrypted or logged here; only byte counts are kept.
 */
const net = require('net')
const TARGET = 'homeaccess.katyisd.org:443'
const proxy = new URL(process.env.HTTPS_PROXY || process.env.https_proxy)
let conns = 0
const server = net.createServer((client) => {
  console.log('[hac-forwarder] connection', ++conns, new Date().toISOString())
  const up = net.connect(Number(proxy.port), proxy.hostname)
  let head = Buffer.alloc(0)
  const onData = (chunk) => {
    head = Buffer.concat([head, chunk])
    const end = head.indexOf('\r\n\r\n')
    if (end === -1) return
    up.off('data', onData)
    const status = head.slice(0, head.indexOf('\r\n')).toString()
    if (!/^HTTP\/1\.[01] 200/.test(status)) {
      console.error('[hac-forwarder] CONNECT refused:', status)
      client.destroy(); up.destroy(); return
    }
    const rest = head.slice(end + 4)
    if (rest.length) client.write(rest)
    client.pipe(up); up.pipe(client)
  }
  up.on('data', onData)
  up.on('connect', () => up.write(`CONNECT ${TARGET} HTTP/1.1\r\nHost: ${TARGET}\r\n\r\n`))
  const close = () => { client.destroy(); up.destroy() }
  up.on('error', (e) => { console.error('[hac-forwarder] upstream error', e.code || e.message); close() })
  client.on('error', close)
})
server.listen(443, '127.0.0.1', () => console.log('[hac-forwarder] 127.0.0.1:443 ->', TARGET, 'via egress proxy'))
