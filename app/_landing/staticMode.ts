/**
 * Reduced motion (spec section 11): the OS setting, or the app's own setting (html.reduce-motion,
 * set before paint by the root layout). Either one puts the page in its static layout via html.lp-static.
 * No imports here: page.tsx (a server component) inlines STATIC_SCRIPT so the class is set before paint.
 */
export const STATIC_CLASS = 'lp-static'

/** ?debug in the URL shows placeholder labels (asset file names). Off for everyone else. */
export const DEBUG_CLASS = 'lp-debug'

export const STATIC_SCRIPT = `try{var d=document.documentElement;if(matchMedia('(prefers-reduced-motion: reduce)').matches||d.classList.contains('reduce-motion'))d.classList.add('${STATIC_CLASS}');if(new URLSearchParams(location.search).has('debug'))d.classList.add('${DEBUG_CLASS}')}catch(e){}`

export function debugWanted(): boolean {
  return new URLSearchParams(window.location.search).has('debug')
}

export function staticWanted(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches
    || document.documentElement.classList.contains('reduce-motion')
}
