// QA-only fake "HAC" used to prove that loginHAC() trusts any public baseUrl.
// Listens on 127.0.0.1:80. Serves a login form, "accepts" any password, and sets
// an auth cookie. It holds no real data and never talks to Katy ISD.
const http = require('http')
const page = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`
let hits = 0
http.createServer((req, res) => {
  hits++
  const url = req.url || '/'
  if (req.method === 'GET' && /\/HomeAccess\/Account\/LogOn/i.test(url)) {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return res.end(page('LogOn', '<form method="post" action="/HomeAccess/Account/LogOn"><input name="__RequestVerificationToken" value="qa-fake"></form>'))
  }
  if (req.method === 'POST' && /\/HomeAccess\/Account\/LogOn/i.test(url)) {
    req.resume()
    res.writeHead(302, { Location: '/HomeAccess/Home/WeekView', 'Set-Cookie': '.ASPXAUTH=qa-fake-auth; Path=/' })
    return res.end()
  }
  res.writeHead(200, { 'Content-Type': 'text/html' })
  res.end(page('Home', '<div>QA fake HAC page</div>'))
}).listen(80, '127.0.0.1', () => console.log('[qa-fake-hac] listening on 127.0.0.1:80'))
process.on('SIGTERM', () => { console.log('[qa-fake-hac] hits', hits); process.exit(0) })
