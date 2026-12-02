import type { Metadata } from 'next'
import { Inter, Geist, Geist_Mono } from 'next/font/google'
import localFont from 'next/font/local'
import './globals.css'
import './v7.css'
import UpdateBanner from '../components/ui/UpdateBanner'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
})

// Numerals only (tabular figures): grades, counts, times. Body text stays Inter.
const geist = Geist({
  subsets: ['latin'],
  variable: '--font-geist',
  display: 'swap',
})

// The Today greeting only.
const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
})

const clashGrotesk = localFont({
  src: '../public/fonts/ClashGrotesk-Medium.woff2',
  weight: '500',
  variable: '--font-display',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'myFuturely - AI Academic Planner for High School Students',
  description: 'myFuturely is a free AI academic advisor for high schoolers. Track grades, plan your 4-year roadmap, and test what-if GPA scenarios instantly.',
  appleWebApp: { capable: true, title: 'myFuturely', statusBarStyle: 'black-translucent' },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning className={`${inter.variable} ${geist.variable} ${geistMono.variable} ${clashGrotesk.variable}`}>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#0D1829" />
        <script dangerouslySetInnerHTML={{ __html: `(function(){try{var t=localStorage.getItem('ns_theme')||'light';document.documentElement.setAttribute('data-theme',t);if(localStorage.getItem('ns_grade_colors')==='false')document.documentElement.setAttribute('data-grade-colors','off');if(localStorage.getItem('rm')==='1')document.documentElement.classList.add('reduce-motion');}catch(e){}})();` }} />
      </head>
      <body>
        {children}
        <UpdateBanner />
      </body>
    </html>
  )
}
