import type React from 'react'
import AppShell from '@/components/layout/AppShell'
import SkyAtmosphere from './sky/SkyAtmosphere'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell>
      {/* The sky look's background on every page but Today (sky/atmosphere.css); renders nothing. */}
      <SkyAtmosphere />
      {children}
    </AppShell>
  )
}
