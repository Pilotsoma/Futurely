import type { MetadataRoute } from 'next'
import { FULL_SITE_ORIGIN } from '@/lib/siteMode'
import { getSiteMode } from '@/lib/siteMode.server'

// The school site (myfuturely.app) stays out of search results; search points
// to myfuturely.ai. Its pages also carry a noindex meta tag (app/layout.tsx).
export default async function robots(): Promise<MetadataRoute.Robots> {
  if (await getSiteMode() === 'school') {
    return { rules: { userAgent: '*', disallow: '/' } }
  }
  return {
    rules: {
      userAgent: '*',
      allow: '/',
    },
    sitemap: `${FULL_SITE_ORIGIN}/sitemap.xml`,
  }
}
