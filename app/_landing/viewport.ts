/**
 * The story has two layouts. The wide one (the desktop design) is built for landscape screens; the
 * column one (spec section 11's mobile notes) for tall or narrow ones: phones held upright, tablets in
 * portrait, and windows under 768px wide that aren't short. A phone on its side (short and landscape)
 * keeps the wide layout, with compact measurements (landing.css, `max-height: 520px`).
 *
 * Must match the column-layout `@media` blocks in landing.css. Each scene reads this once, when it sets
 * up its timelines; Landing remounts the story when it flips (a resize or a rotation), so a layout never
 * runs with the other layout's timelines.
 */
export const NARROW_QUERY = '(orientation: portrait), (max-width: 767px) and (min-height: 521px)'

export function isNarrow(): boolean {
  return window.matchMedia(NARROW_QUERY).matches
}

/** Wide layout on a short landscape screen (a phone on its side). Must match landing.css. */
export const SHORT_QUERY = '(orientation: landscape) and (max-height: 520px)'

export function isShort(): boolean {
  return window.matchMedia(SHORT_QUERY).matches
}
