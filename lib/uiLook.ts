'use client'

import { useSyncExternalStore } from 'react'
import { UI_LOOK_KEY } from './uiLookBoot'

/**
 * Settings → Appearance → "Sky look": which look Today, Classes and the nav use, per device.
 *   classic  the default: the original dashboard, Classes and navy nav bar.
 *   sky      the redesign: sky photo header, ink restyle, clear nav (app/(app)/sky).
 * The boot script in app/layout.tsx (UI_LOOK_BOOT, lib/uiLookBoot.ts) sets data-ui="sky" on <html> before paint, so
 * the CSS for each look (scoped with :where(html[data-ui="sky"]) or its :not()) applies at once.
 * Components read it with useUiLook, which follows the attribute.
 */
export type UiLook = 'classic' | 'sky'

const STORAGE_KEY = UI_LOOK_KEY

const read = (): UiLook =>
  document.documentElement.getAttribute('data-ui') === 'sky' ? 'sky' : 'classic'

export function setUiLook(look: UiLook): void {
  localStorage.setItem(STORAGE_KEY, look)
  if (look === 'sky') document.documentElement.setAttribute('data-ui', 'sky')
  else document.documentElement.removeAttribute('data-ui')
}

function subscribe(onChange: () => void): () => void {
  const mo = new MutationObserver(onChange)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui'] })
  // Another tab changed it: follow.
  const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) setUiLook(e.newValue === 'sky' ? 'sky' : 'classic') }
  window.addEventListener('storage', onStorage)
  return () => { mo.disconnect(); window.removeEventListener('storage', onStorage) }
}

/** The current look. The server renders the classic look; the sky look switches in on hydration. */
export function useUiLook(): UiLook {
  return useSyncExternalStore(subscribe, read, () => 'classic')
}
