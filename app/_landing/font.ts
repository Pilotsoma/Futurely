import localFont from 'next/font/local'

// General Sans (Fontshare, FFL licence in public/fonts/GeneralSans-FFL.txt).
// The app's body font: app/layout.tsx puts --font-gs on <html> for every page
// (mapped to --font-sans in globals.css); the landing and login pages also use it directly.
export const generalSans = localFont({
  src: [
    { path: '../../public/fonts/GeneralSans-Regular.woff2', weight: '400', style: 'normal' },
    { path: '../../public/fonts/GeneralSans-Medium.woff2', weight: '500', style: 'normal' },
    { path: '../../public/fonts/GeneralSans-Semibold.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-gs',
  display: 'swap',
  preload: true,
})
