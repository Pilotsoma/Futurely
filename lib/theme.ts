// Theme preference: 'light', 'dark' (shown as "Navy") or 'auto', which follows
// the time of day: Navy in the evening and overnight, Light from the morning.
// Stored in localStorage under THEME_KEY; anyone who never chose gets 'auto'.

export type ThemePref = 'auto' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

export const THEME_KEY = 'ns_theme'

/** Navy from this hour (5 PM, when the dashboard says "Good evening")... */
export const EVENING_START_HOUR = 17
/** ...until this hour (6 AM). */
export const MORNING_START_HOUR = 6
/** Within those Navy hours, the dashboard says "Rest well" (and the landing page turns its night blue) from 9 PM. */
export const NIGHT_START_HOUR = 21

export function isEvening(now: Date): boolean {
  const h = now.getHours()
  return h >= EVENING_START_HOUR || h < MORNING_START_HOUR
}

export function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY)
    return v === 'light' || v === 'dark' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

export function resolveTheme(pref: ThemePref, now: Date = new Date()): Theme {
  if (pref !== 'auto') return pref
  return isEvening(now) ? 'dark' : 'light'
}

export function applyTheme(pref: ThemePref = readThemePref()): void {
  const theme = resolveTheme(pref)
  if (document.documentElement.getAttribute('data-theme') !== theme) {
    document.documentElement.setAttribute('data-theme', theme)
  }
}

/**
 * Runs in <head> before the first paint, so the page never flashes the wrong
 * theme. Kept as a string built from the same constants as resolveTheme.
 */
export const THEME_BOOT_SCRIPT =
  `var p=localStorage.getItem('${THEME_KEY}');` +
  `if(p!=='light'&&p!=='dark'){var h=new Date().getHours();p=(h>=${EVENING_START_HOUR}||h<${MORNING_START_HOUR})?'dark':'light';}` +
  `document.documentElement.setAttribute('data-theme',p);`
