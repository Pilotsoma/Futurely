import type { Metadata } from 'next'
import { Geist } from 'next/font/google'
import './globals.css'
import './v7.css'
import UpdateBanner from '../components/ui/UpdateBanner'
import ThemeClock from '../components/ThemeClock'
import { THEME_BOOT_SCRIPT } from '../lib/theme'
import { DAYPART_SCRIPT } from './_landing/daypart'
import { STATIC_SCRIPT } from './_landing/staticMode'
import { skyBootScript } from './(app)/sky/photos'
import { UI_LOOK_BOOT } from '../lib/uiLookBoot'
import { SITE_COPY } from '../lib/siteMode'
import { getSiteMode, getSiteOrigin } from '../lib/siteMode.server'
import { SiteModeProvider } from '../components/providers/SiteModeProvider'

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

// Two sites share this app (lib/siteMode.ts): myfuturely.ai has every feature,
// and the school site myfuturely.app has no AI features. The metadata and the
// SiteModeProvider below follow the request's host.
export async function generateMetadata(): Promise<Metadata> {
  const [mode, origin] = await Promise.all([getSiteMode(), getSiteOrigin()])
  return {
    metadataBase: new URL(origin),
    title: SITE_COPY[mode].title,
    description: SITE_COPY[mode].description,
    appleWebApp: { capable: true, title: 'myFuturely', statusBarStyle: 'black-translucent' },
    // The school site is for use at school; search results point to myfuturely.ai.
    ...(mode === 'school' ? { robots: { index: false, follow: false } } : {}),
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const mode = await getSiteMode()
  return (
    <html lang="en" data-theme="light" data-site={mode} suppressHydrationWarning className={`${generalSans.variable} ${geist.variable}`}>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#0D1829" />
        <script dangerouslySetInnerHTML={{ __html: `${DAYPART_SCRIPT};${STATIC_SCRIPT};(function(){try{${UI_LOOK_BOOT}${THEME_BOOT_SCRIPT}if(localStorage.getItem('ns_grade_colors')==='false')document.documentElement.setAttribute('data-grade-colors','off');var gc=JSON.parse(localStorage.getItem('ns_grade_colors_v2')||'null');if(gc)['A','B','C','D','F'].forEach(function(g){if(/^#[0-9a-fA-F]{3,8}$/.test(gc[g]||''))document.documentElement.style.setProperty('--gc-'+g.toLowerCase(),gc[g]);});if(localStorage.getItem('rm')==='1')document.documentElement.classList.add('reduce-motion');}catch(e){}})();${skyBootScript()}` }} />
      </head>
      <body>
        <SiteModeProvider mode={mode}>
          {children}
          <UpdateBanner />
          <ThemeClock />
        </SiteModeProvider>
      </body>
    </html>
  )
}
