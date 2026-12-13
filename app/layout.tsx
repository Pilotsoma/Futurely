import type { Metadata } from 'next'
import { Geist } from 'next/font/google'
import './globals.css'
import './v7.css'
import UpdateBanner from '../components/ui/UpdateBanner'
import ThemeClock from '../components/ThemeClock'
import { THEME_BOOT_SCRIPT } from '../lib/theme'

import { generalSans } from './_landing/font'

// Body text is General Sans (self-hosted, same files as the landing page),
// exposed as --font-gs and mapped to --font-sans in globals.css.

// Numerals only (tabular figures): grades, counts, times. General Sans has no
// tabular figures (no "tnum" feature), so numbers and data stay in Geist (--font-n).
const geist = Geist({
  subsets: ['latin'],
  variable: '--font-geist',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'myFuturely - AI Academic Planner for High School Students',
  description: 'myFuturely is a free AI academic advisor for high schoolers. Track grades, plan your 4-year roadmap, and test what-if GPA scenarios instantly.',
  appleWebApp: { capable: true, title: 'myFuturely', statusBarStyle: 'black-translucent' },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning className={`${generalSans.variable} ${geist.variable}`}>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#0D1829" />
        <script dangerouslySetInnerHTML={{ __html: `(function(){try{${THEME_BOOT_SCRIPT}if(localStorage.getItem('ns_grade_colors')==='false')document.documentElement.setAttribute('data-grade-colors','off');if(localStorage.getItem('rm')==='1')document.documentElement.classList.add('reduce-motion');}catch(e){}})();` }} />
      </head>
      <body>
        {children}
        <UpdateBanner />
        <ThemeClock />
      </body>
    </html>
  )
}
