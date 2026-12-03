/*
 * QA-only preload for running the backend against a disposable local Postgres
 * inside the QA container. Loaded with `node -r qa/harness/preload.cjs`.
 * It changes NO application source. Two shims:
 *
 *  1. The container has no DNS resolver. `/auth/send-otp` and `/auth/register`
 *     call dns.promises.resolveMx(), which then fails with ENOTFOUND and every
 *     signup is rejected. We answer MX lookups for the QA mail domain only, and
 *     every other domain fails exactly as it would on a host with no DNS.
 *  2. The app's Prisma client uses the Neon serverless driver (WebSocket). We
 *     point it at qa/harness/ws-pg-proxy.cjs, a tiny WS-to-TCP bridge to local
 *     Postgres. These are the same knobs Neon documents for local development.
 */
const dns = require('dns')
const path = require('path')

const QA_MX_DOMAINS = new Set(['myfuturely.ai'])
const realResolveMx = dns.promises.resolveMx.bind(dns.promises)
dns.promises.resolveMx = async (domain) => {
  if (QA_MX_DOMAINS.has(String(domain).toLowerCase())) {
    return [{ exchange: 'mx.qa.invalid', priority: 10 }]
  }
  return realResolveMx(domain)
}

const neonPath = require.resolve('@neondatabase/serverless', { paths: [process.cwd()] })
const { neonConfig } = require(neonPath)
const wsPort = process.env.QA_WS_PROXY_PORT || '5480'
neonConfig.wsProxy = () => `127.0.0.1:${wsPort}/v1`
neonConfig.useSecureWebSocket = false
neonConfig.pipelineTLS = false
neonConfig.pipelineConnect = false
console.log('[qa-preload] DNS MX shim for', [...QA_MX_DOMAINS].join(','), '| neon -> ws proxy :' + wsPort, '| neon module', path.relative(process.cwd(), neonPath))

/*
 * 3. SSRF guard DNS. backend/src/lib/ssrfGuard.ts calls dns.promises.lookup()
 *    before every HAC request. The container has no resolver, so we answer for
 *    two hostnames only:
 *      - homeaccess.katyisd.org -> a public placeholder (the real TCP connection
 *        goes through the container's HTTPS proxy by hostname; the guard only
 *        needs to see a non-private address).
 *      - fake-hac.qa.test -> a public TEST-NET address for the guard, and
 *        127.0.0.1 for the actual socket (callback dns.lookup). Used ONLY by the
 *        PoC in qa/api/security-hac-dev-role.spec.ts, which points the backend
 *        at qa/harness/fake-hac-server.cjs. In production an attacker needs no
 *        tricks: any real public domain they control passes the guard.
 */
const GUARD_ANSWERS = { 'homeaccess.katyisd.org': '198.51.100.20', 'fake-hac.qa.test': '203.0.113.7' }
const SOCKET_ANSWERS = { 'fake-hac.qa.test': '127.0.0.1' }
// 4. QA_HAC_DIRECT=1: send real HAC sockets to qa/harness/hac-connect-forwarder.cjs
//    (see that file for why). The SSRF guard still sees the public placeholder above.
if (process.env.QA_HAC_DIRECT === '1') SOCKET_ANSWERS['homeaccess.katyisd.org'] = '127.0.0.1'
const realPLookup = dns.promises.lookup.bind(dns.promises)
dns.promises.lookup = async (host, opts) => {
  const a = GUARD_ANSWERS[String(host).toLowerCase()]
  if (a) return (opts && typeof opts === 'object' && opts.all) ? [{ address: a, family: 4 }] : { address: a, family: 4 }
  return realPLookup(host, opts)
}
const realLookup = dns.lookup
dns.lookup = function (host, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {} }
  const a = SOCKET_ANSWERS[String(host).toLowerCase()]
  if (a) {
    if (opts && typeof opts === 'object' && opts.all) return process.nextTick(cb, null, [{ address: a, family: 4 }])
    return process.nextTick(cb, null, a, 4)
  }
  return realLookup.call(dns, host, opts, cb)
}
