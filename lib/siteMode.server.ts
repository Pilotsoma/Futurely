import { headers } from 'next/headers'
import { siteModeFromHosts, siteOriginFromHosts, type SiteMode } from './siteMode'

// Reading the request headers makes the calling route render per request.
// That is required here: the same page must differ between myfuturely.ai and
// myfuturely.app, so it can't be prerendered once for both.

export async function getSiteMode(): Promise<SiteMode> {
  const h = await headers()
  return siteModeFromHosts(h.get('host'), h.get('x-forwarded-host'))
}

/** https://myfuturely.ai or https://myfuturely.app (etc.) for this request. */
export async function getSiteOrigin(): Promise<string> {
  const h = await headers()
  return siteOriginFromHosts(h.get('host'), h.get('x-forwarded-host'))
}
