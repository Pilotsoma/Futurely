'use client'

import { createContext, useContext } from 'react'
import type { SiteMode } from '@/lib/siteMode'

// The root layout works out the site mode from the request's host
// (lib/siteMode.server.ts) and provides it here, so client components render
// the right thing on the server too: on the school site (myfuturely.app) no AI
// feature reaches the HTML at all, not even briefly before hydration.

const SiteModeContext = createContext<SiteMode>('full')

export function SiteModeProvider({ mode, children }: { mode: SiteMode; children: React.ReactNode }) {
  return <SiteModeContext.Provider value={mode}>{children}</SiteModeContext.Provider>
}

export function useSiteMode(): SiteMode {
  return useContext(SiteModeContext)
}

/** False on the school site (myfuturely.app), where every AI feature is off. */
export function useAiEnabled(): boolean {
  return useContext(SiteModeContext) !== 'school'
}

/** Renders its children only on the full site; nothing on the school site. */
export function AiOnly({ children }: { children: React.ReactNode }) {
  return useAiEnabled() ? <>{children}</> : null
}
