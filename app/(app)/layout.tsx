import type React from 'react'
import AppShell from '@/components/layout/AppShell'
import SkyAtmosphere from './sky/SkyAtmosphere'
import UiLookSync from '@/components/ui/UiLookSync'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell>
      {/* The sky look's background on every page but Today (sky/atmosphere.css); renders nothing. */}
      <SkyAtmosphere />
      {/* Applies the look saved to the account (Settings → Appearance); renders nothing. */}
      <UiLookSync />
      {children}
    </AppShell>
  )
}
