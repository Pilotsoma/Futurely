import type { MetadataRoute } from 'next'
import { SITE_COPY } from '@/lib/siteMode'
import { getSiteMode } from '@/lib/siteMode.server'

// public/sw.js adds the offline screen. ponytail: no push notifications yet, add when the backend can send them.
// Host-aware: the school site (myfuturely.app) gets no AI wording or AI shortcut,
// and its shortcuts open the grade calculators and tools instead of Classes.
// Each domain installs as its own app (the id and URLs are relative to it).
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const mode = await getSiteMode()
  return {
    name: 'myFuturely',
    short_name: 'myFuturely',
    description: SITE_COPY[mode].manifestDescription,
    id: '/dashboard',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#EEF3FF',
    theme_color: '#0D1829',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // Long-press the app icon to jump straight in.
    shortcuts: [
      { name: 'Add task', url: '/planner?add=1', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
      ...(mode === 'school'
        ? [
          { name: 'Grade calculators', url: '/grades', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
          { name: 'Tools', url: '/tools', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
        ]
        : [
          { name: 'Classes', url: '/grades', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
          { name: 'Futurely AI', url: '/ai', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
        ]),
    ],
  }
}
