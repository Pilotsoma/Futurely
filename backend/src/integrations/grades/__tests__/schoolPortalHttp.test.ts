import { HttpsProxyAgent } from 'https-proxy-agent'
import { CookieJar } from 'tough-cookie'
import { schoolPortalAgents } from '../schoolPortalHttp'
import { publicOnlyLookup } from '../../../lib/ssrfGuard'

const PROXY_VARS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy', 'HAC_EXTRA_ALLOWED_ORIGINS']

describe('schoolPortalAgents', () => {
  const saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    for (const k of PROXY_VARS) {
      saved[k] = process.env[k]
      delete process.env[k]
    }
  })
  afterEach(() => {
    for (const k of PROXY_VARS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  type WithOptions = { options?: { lookup?: unknown } }

  it('connects directly with the public-address lookup when no proxy is set', () => {
    const { httpsAgent } = schoolPortalAgents(new CookieJar(), 'https://homeaccess.example.org/')
    expect(httpsAgent).not.toBeInstanceOf(HttpsProxyAgent)
    expect((httpsAgent as unknown as WithOptions).options?.lookup).toBe(publicOnlyLookup)
  })

  it('tunnels through HTTPS_PROXY with a cookie-aware agent (BUG-017)', () => {
    process.env.HTTPS_PROXY = 'http://proxy.example:3128'
    const { httpsAgent } = schoolPortalAgents(new CookieJar(), 'https://homeaccess.example.org/')
    expect(httpsAgent).toBeInstanceOf(HttpsProxyAgent)
    // The cookie mixin overrides addRequest; a bare HttpsProxyAgent would not.
    expect(httpsAgent.addRequest).not.toBe(HttpsProxyAgent.prototype.addRequest)
  })

  it('honours NO_PROXY', () => {
    process.env.HTTPS_PROXY = 'http://proxy.example:3128'
    process.env.NO_PROXY = 'homeaccess.example.org'
    const { httpsAgent } = schoolPortalAgents(new CookieJar(), 'https://homeaccess.example.org/')
    expect(httpsAgent).not.toBeInstanceOf(HttpsProxyAgent)
  })

  it('skips the public-address check only for an explicitly allowlisted test origin', () => {
    process.env.HAC_EXTRA_ALLOWED_ORIGINS = 'http://fake-hac.qa.test'
    const local = schoolPortalAgents(new CookieJar(), 'http://fake-hac.qa.test/')
    expect((local.httpAgent as unknown as WithOptions).options?.lookup).toBeUndefined()
    const other = schoolPortalAgents(new CookieJar(), 'https://homeaccess.example.org/')
    expect((other.httpAgent as unknown as WithOptions).options?.lookup).toBe(publicOnlyLookup)
  })
})
