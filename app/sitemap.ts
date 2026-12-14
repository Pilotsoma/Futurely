import type { MetadataRoute } from 'next'
import { FULL_SITE_ORIGIN } from '@/lib/siteMode'
import { getSiteMode } from '@/lib/siteMode.server'

// Only myfuturely.ai is listed; the school site (myfuturely.app) is not indexed.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (await getSiteMode() === 'school') return []
  return [
    {
      url: FULL_SITE_ORIGIN,
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 1,
    },
  ]
}
