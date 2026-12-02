import type { MetadataRoute } from 'next'

// ponytail: installable PWA via manifest only, no service worker. Add one when offline or push is needed.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'myFuturely',
    short_name: 'myFuturely',
    description: 'Your AI academic planner: grades, planner, what-if GPA and a 4 year roadmap.',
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
  }
}
