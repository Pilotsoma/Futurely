import type http from 'http'
import { HttpCookieAgent, HttpsCookieAgent, createCookieAgent, type CookieAgentOptions } from 'http-cookie-agent/http'
import { HttpsProxyAgent, type HttpsProxyAgentOptions } from 'https-proxy-agent'
import { getProxyForUrl } from 'proxy-from-env'
import type { CookieJar } from 'tough-cookie'
import { publicOnlyLookup } from '../../lib/ssrfGuard'
import { extraAllowedOrigins } from './hacDistricts'

// createCookieAgent's typings assume options come first; HttpsProxyAgent takes
// (proxy, options). At runtime the mixin finds `cookies` in either position.
const HttpsProxyCookieAgent = createCookieAgent(HttpsProxyAgent) as unknown as new (
  proxy: string,
  options: HttpsProxyAgentOptions<string> & CookieAgentOptions,
) => HttpsProxyAgent<string>

export interface SchoolPortalAgents {
  httpAgent: http.Agent
  httpsAgent: http.Agent
}

function originOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin
  } catch {
    return null
  }
}

/**
 * Agents for talking to a school portal that keep the session's cookie jar on
 * every hop, redirects included.
 *
 * Callers must also pass `proxy: false` to axios. Left to itself, axios swaps
 * in its own CONNECT agent whenever HTTPS_PROXY is set, which silently drops
 * the cookie agent: HAC's anti-forgery cookie from GET LogOn never reached
 * POST LogOn (BUG-017). Proxying is done here instead, with the cookie agent
 * wrapped around the tunnel.
 *
 * Direct connections resolve through publicOnlyLookup so the address actually
 * dialled is re-checked against private ranges (BUG-026). Behind a proxy the
 * proxy resolves the name; the district host allowlist is the guard there.
 */
export function schoolPortalAgents(jar: CookieJar, baseUrl: string): SchoolPortalAgents {
  const cookies = { jar }
  // Origins an operator allowlisted explicitly (a local test portal) may sit on
  // a private address, so the public-address check does not apply to them.
  const origin = originOf(baseUrl)?.toLowerCase() ?? null
  const trustedLocal = origin !== null && extraAllowedOrigins().has(origin)
  const lookup = trustedLocal ? undefined : publicOnlyLookup

  const httpAgent = new HttpCookieAgent({ cookies, lookup })
  const proxyUrl = getProxyForUrl(baseUrl)
  const httpsAgent = proxyUrl
    ? new HttpsProxyCookieAgent(proxyUrl, { cookies })
    : new HttpsCookieAgent({ cookies, lookup })
  return { httpAgent, httpsAgent }
}
