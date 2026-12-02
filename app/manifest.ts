import type { MetadataRoute } from 'next'

// public/sw.js adds the offline screen. ponytail: no push notifications yet, add when the backend can send them.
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
    // Long-press the app icon to jump straight in.
    shortcuts: [
      { name: 'Add task', url: '/planner?add=1', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
      { name: 'Classes', url: '/grades', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
      { name: 'Futurely AI', url: '/ai', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
    ],
  }
}
