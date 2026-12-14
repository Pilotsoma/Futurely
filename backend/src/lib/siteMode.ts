// One deployment serves two sites, told apart by the request's host:
//
//   myfuturely.ai  → 'full'   — every feature, including the AI ones.
//   myfuturely.app → 'school' — the school-network version. School content
//                               filters block AI tools, so this site has no AI
//                               features and its AI endpoints refuse requests.
//
// Keep this list in step with lib/siteMode.ts in the Next.js app.

export type SiteMode = 'full' | 'school'

const BUILT_IN_SCHOOL_HOSTS = ['myfuturely.app', 'www.myfuturely.app', 'school.localhost']

/** Production origins of both sites, always allowed by CORS. */
export const SITE_ORIGINS = [
  'https://myfuturely.ai',
  'https://www.myfuturely.ai',
  'https://myfuturely.app',
  'https://www.myfuturely.app',
]

type HostHeaders = { host?: string | string[]; 'x-forwarded-host'?: string | string[] }

/** Lower-cased hostname without port, or '' for a missing value. */
export function normalizeHost(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (!value) return ''
  // X-Forwarded-Host can be a comma list when several proxies append to it.
  const first = value.split(',')[0].trim().toLowerCase()
  return first.replace(/:\d+$/, '')
}

function extraSchoolHosts(env: NodeJS.ProcessEnv): string[] {
  return (env.SCHOOL_HOSTS ?? '').split(',').map(normalizeHost).filter(Boolean)
}

export function isSchoolHost(host: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!host) return false
  return BUILT_IN_SCHOOL_HOSTS.includes(host) || extraSchoolHosts(env).includes(host)
}

/**
 * The site mode for a request, from its Host and X-Forwarded-Host headers.
 *
 * Either header naming a school host is enough. A spoofed header can only
 * switch school mode on, never off: on myfuturely.app the Host header is
 * always the school host, because that is how the request was routed here.
 * (Locally, Next.js's /api rewrite replaces Host with the backend's own
 * address and keeps the original in X-Forwarded-Host.)
 *
 * SITE_MODE_OVERRIDE=school forces school mode outside production, for
 * testing without a second hostname.
 */
export function siteModeFromHeaders(headers: HostHeaders, env: NodeJS.ProcessEnv = process.env): SiteMode {
  if (env.SITE_MODE_OVERRIDE === 'school' && env.NODE_ENV !== 'production') return 'school'
  const hosts = [normalizeHost(headers.host), normalizeHost(headers['x-forwarded-host'])]
  return hosts.some(h => isSchoolHost(h, env)) ? 'school' : 'full'
}

/**
 * https://<host> for the site a request came in on, when that host is one of
 * our two production sites; otherwise null (callers fall back to APP_URL).
 * Used for email links and OAuth redirects, so a student who started on
 * myfuturely.app comes back to myfuturely.app and not to the blocked .ai site.
 */
export function knownSiteOrigin(headers: HostHeaders): string | null {
  for (const raw of [headers['x-forwarded-host'], headers.host]) {
    const origin = `https://${normalizeHost(raw)}`
    if (SITE_ORIGINS.includes(origin)) return origin
  }
  return null
}

/** knownSiteOrigin, else APP_URL, else the full site. */
export function appUrlFor(headers: HostHeaders, env: NodeJS.ProcessEnv = process.env): string {
  return knownSiteOrigin(headers) ?? env.APP_URL ?? 'https://myfuturely.ai'
}

