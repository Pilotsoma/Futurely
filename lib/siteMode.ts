// One deployment serves two sites, told apart by the request's host:
//
//   myfuturely.ai  → 'full'   — every feature, including the AI ones.
//   myfuturely.app → 'school' — the school-network version. School content
//                               filters block AI tools, so nothing on this
//                               site may show, load or call an AI feature.
//
// Keep the host list in step with backend/src/lib/siteMode.ts, which refuses
// the AI endpoints on the school host.
//
// Pure module: safe to import from server and client code alike. The server
// side reads the request headers in lib/siteMode.server.ts; client components
// use useSiteMode() from components/providers/SiteModeProvider.

export type SiteMode = 'full' | 'school'

const SCHOOL_HOSTS = ['myfuturely.app', 'www.myfuturely.app', 'school.localhost']
const SITE_ORIGINS = [
  'https://myfuturely.ai',
  'https://www.myfuturely.ai',
  'https://myfuturely.app',
  'https://www.myfuturely.app',
]
export const FULL_SITE_ORIGIN = 'https://myfuturely.ai'

/** Lower-cased hostname without port, or '' for a missing value. */
export function normalizeHost(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '')
}

function extraSchoolHosts(env: Record<string, string | undefined>): string[] {
  return (env.SCHOOL_HOSTS ?? '').split(',').map(normalizeHost).filter(Boolean)
}

/**
 * The site mode for a request's Host and X-Forwarded-Host. Either naming a
 * school host is enough, so a spoofed header can only switch school mode on.
 * SITE_MODE_OVERRIDE=school forces it outside production, for local testing.
 */
export function siteModeFromHosts(
  host: string | null | undefined,
  forwardedHost: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): SiteMode {
  if (env.SITE_MODE_OVERRIDE === 'school' && env.NODE_ENV !== 'production') return 'school'
  const extra = extraSchoolHosts(env)
  const isSchool = (h: string) => h !== '' && (SCHOOL_HOSTS.includes(h) || extra.includes(h))
  return isSchool(normalizeHost(host)) || isSchool(normalizeHost(forwardedHost)) ? 'school' : 'full'
}

/** https://<host> when the host is one of our production sites, else the full site. */
export function siteOriginFromHosts(host: string | null | undefined, forwardedHost: string | null | undefined): string {
  for (const raw of [forwardedHost, host]) {
    const origin = `https://${normalizeHost(raw)}`
    if (SITE_ORIGINS.includes(origin)) return origin
  }
  return FULL_SITE_ORIGIN
}

/**
 * Pages the school site does not have: the AI features, and the Classes pages
 * that show school portal data (Home Access Center and the like). On the
 * school site the proxy sends these elsewhere (see proxy.ts), so an old
 * bookmark never lands on them. /grades itself stays: there it holds the
 * grade calculators.
 */
export function schoolRedirectFor(pathname: string): string | null {
  const under = (p: string) => pathname === p || pathname.startsWith(p + '/')
  if (under('/ai') || under('/settings/ai-features')) return '/dashboard'
  if (under('/parent/ai')) return '/parent'
  if (pathname.startsWith('/grades/')) return '/grades'
  return null
}

/** Pages only the school site has. On the full site the proxy sends them home. */
export function fullRedirectFor(pathname: string): string | null {
  if (pathname === '/tools' || pathname.startsWith('/tools/')) return '/dashboard'
  return null
}

/** API paths the school site never calls (backend refuses them there too). */
export function isAiApiPath(path: string): boolean {
  return /^\/api\/ai(\/|\?|$)/.test(path)
    || /^\/api\/colleges\/[^/?]+\/insights(\/|\?|$)/.test(path)
    || /^\/api\/parent\/students\/[^/?]+\/chat(\/|\?|$)/.test(path)
}

/**
 * Integration API paths: the school portal (Home Access Center, PowerSchool,
 * ClassLink), Canvas and auto-sync. The school site connects to none of them,
 * so it never calls these, and the backend refuses them there too.
 */
export function isIntegrationApiPath(path: string): boolean {
  return /^\/api\/integrations(\/|\?|$)/.test(path)
}

/**
 * Site name and description. The school copy avoids "AI" and similar words
 * that school content filters key on.
 */
export const SITE_COPY: Record<SiteMode, { title: string; description: string; manifestDescription: string }> = {
  full: {
    title: 'myFuturely - AI Academic Planner for High School Students',
    description: 'myFuturely is a free AI academic advisor for high schoolers. Track grades, plan your 4-year roadmap, and test what-if GPA scenarios instantly.',
    manifestDescription: 'Your AI academic planner: grades, planner, what-if GPA and a 4 year roadmap.',
  },
  school: {
    title: 'myFuturely - Planner and Grade Tools for High School Students',
    description: 'myFuturely helps high schoolers plan their week, work out grades and GPA, and see their college chances.',
    manifestDescription: 'Your planner, grade calculators, study tools and college chances.',
  },
}
