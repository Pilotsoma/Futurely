'use client'

import { useSyncExternalStore } from 'react'
import { UI_LOOK_KEY } from './uiLookBoot'
import { api } from './api'

/**
 * Settings → Appearance → "Sky look": which look Today, Classes and the nav use, saved per user.
 *   classic  the default: the original dashboard, Classes and navy nav bar.
 *   sky      the redesign: sky photo header, ink restyle, clear nav (app/(app)/sky).
 * The boot script in app/layout.tsx (UI_LOOK_BOOT, lib/uiLookBoot.ts) sets data-ui="sky" on <html> before paint, so
 * the CSS for each look (scoped with :where(html[data-ui="sky"]) or its :not()) applies at once.
 * Components read it with useUiLook, which follows the attribute.
 * The choice is also saved to the account (PATCH /api/auth/ui-look) so it follows the student to
 * every device and browser; UiLookSync applies the account's choice when the app opens. A choice
 * whose save failed stays marked unsaved and wins over the account until the save goes through, so a
 * dropped request can never put the student back on the classic look. The copy on the device is tagged
 * with its user's id, so on a shared browser each student gets their own look.
 */
export type UiLook = 'classic' | 'sky'

const STORAGE_KEY = UI_LOOK_KEY
/** Which user the look on this device belongs to, so a shared browser never shows one student's look to another. */
const OWNER_KEY = `${UI_LOOK_KEY}_owner`
/** Holds the user's id while their choice has not reached their account yet (the save failed or is in flight). */
const UNSAVED_KEY = `${UI_LOOK_KEY}_unsaved`

const read = (): UiLook =>
  document.documentElement.getAttribute('data-ui') === 'sky' ? 'sky' : 'classic'

/** The signed-in user's id from the cached profile (set at login), or null. */
function cachedUserId(): number | null {
  try {
    const id = (JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { id?: unknown } | null)?.id
    return typeof id === 'number' ? id : null
  } catch {
    return null
  }
}

/** Apply on this device only (local storage and the <html> attribute), recording whose look it is when known. */
export function applyUiLook(look: UiLook, userId: number | null = null): void {
  localStorage.setItem(STORAGE_KEY, look)
  if (userId !== null) localStorage.setItem(OWNER_KEY, String(userId))
  if (look === 'sky') document.documentElement.setAttribute('data-ui', 'sky')
  else document.documentElement.removeAttribute('data-ui')
}

/** The look saved on this device for this user, or null if they never chose one here (or it is someone else's). */
export function localUiLook(userId: number): UiLook | null {
  const owner = localStorage.getItem(OWNER_KEY)
  // No owner: saved before looks were tied to a user, so it can only be the student who chose it.
  if (owner !== null && owner !== String(userId)) return null
  const v = localStorage.getItem(STORAGE_KEY)
  return v === 'sky' || v === 'classic' ? v : null
}

/** True when this user's look was chosen on this device but never made it to their account. */
export function uiLookUnsaved(userId: number): boolean {
  return localStorage.getItem(UNSAVED_KEY) === String(userId)
}

/**
 * Save this user's look to their account. Until the server confirms, the choice is marked unsaved,
 * so UiLookSync keeps it (instead of the account's older value) and retries the save.
 */
export async function saveUiLookToAccount(look: UiLook, userId: number | null): Promise<boolean> {
  if (userId !== null) localStorage.setItem(UNSAVED_KEY, String(userId))
  try {
    await api.saveUiLook(look)
    // Only clear the mark if the look wasn't changed again while this save was in flight.
    if (localStorage.getItem(STORAGE_KEY) === look && localStorage.getItem(UNSAVED_KEY) === String(userId)) {
      localStorage.removeItem(UNSAVED_KEY)
    }
    return true
  } catch {
    return false
  }
}

/** The student chose a look: apply it here and save it to their account. */
export function setUiLook(look: UiLook): void {
  const userId = cachedUserId()
  applyUiLook(look, userId)
  void saveUiLookToAccount(look, userId)
}

function subscribe(onChange: () => void): () => void {
  const mo = new MutationObserver(onChange)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui'] })
  // Another tab changed it: follow.
  const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) applyUiLook(e.newValue === 'sky' ? 'sky' : 'classic') }
  window.addEventListener('storage', onStorage)
  return () => { mo.disconnect(); window.removeEventListener('storage', onStorage) }
}

/** The current look. The server renders the classic look; the sky look switches in on hydration. */
export function useUiLook(): UiLook {
  return useSyncExternalStore(subscribe, read, () => 'classic')
}
