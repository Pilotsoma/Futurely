import type Lenis from 'lenis'
import { gsap, SplitText } from './gsap'
import { staticWanted } from './staticMode'



export const EASE_REVEAL = 'expo.out'
export const EASE_ENTER = 'power3.out'
export const EASE_CROSSFADE = 'power2.inOut'

/** False with reduced motion (see staticMode.ts). landing.css keys its static layout off html.lp-static. */
export function motionAllowed(): boolean {
  return !staticWanted()
}

/** The live Lenis instance, so the nav can call scrollTo. Null with reduced motion. */
export const lenisRef: { current: Lenis | null } = { current: null }

/**
 * Rest points inside the pinned scenes (scroll positions, px), for the gentle snap (scrollGovernor.ts).
 * Each scene registers a function, read fresh every time, so pins and resizes are always reflected.
 */
const snapSources = new Set<() => number[]>()

export function registerSnaps(source: () => number[]): () => void {
  snapSources.add(source)
  return () => { snapSources.delete(source) }
}

export function snapPoints(): number[] {
  return Array.from(snapSources).flatMap(source => source())
}

/** The scroll position (px) at which a scrubbed, pinned timeline reaches `time` (in its own units). */
export function scrollAt(tl: gsap.core.Timeline, time: number): number | null {
  const st = tl.scrollTrigger
  if (!st) return null
  return st.start + (time / tl.duration()) * (st.end - st.start)
}

export interface LineReveal {
  play: () => void
  reverse: () => void
  revert: () => void
}

/**
 * Masked line reveal (spec section 5): lines rise from yPercent 110 inside an overflow mask.
 * Re-splits on resize and font load, keeping the played state.
 */
export function lineReveal(el: HTMLElement, opts: { delay?: number } = {}): LineReveal {
  let tween: gsap.core.Tween | null = null
  let played = false
  const split = SplitText.create(el, {
    type: 'lines',
    mask: 'lines',
    linesClass: 'lp-line',
    autoSplit: true,
    // Lines keep whole words, so the text reads as written. ("auto" would put aria-label on <p>, which ARIA forbids.)
    aria: 'none',
    onSplit(self) {
      gsap.set(el, { visibility: 'visible' })
      tween = gsap.fromTo(
        self.lines,
        { yPercent: 110 },
        { yPercent: 0, duration: 1.2, ease: EASE_REVEAL, stagger: 0.08, delay: opts.delay ?? 0, paused: true },
      )
      if (played) tween.progress(1)
      return tween
    },
  })
  return {
    play() {
      if (played) return
      played = true
      tween?.play()
    },
    reverse() {
      if (!played) return
      played = false
      tween?.timeScale(1.6).reverse()
    },
    revert() {
      split.revert()
    },
  }
}

/**
 * Layout position of `el` relative to `ancestor`, ignoring transforms.
 * Used for precomputed start/end positions in scrubbed rearranges.
 */
export function layoutOffset(el: HTMLElement, ancestor: HTMLElement): { x: number; y: number } {
  let x = 0
  let y = 0
  let node: HTMLElement | null = el
  while (node && node !== ancestor) {
    x += node.offsetLeft
    y += node.offsetTop
    node = node.offsetParent as HTMLElement | null
  }
  return { x, y }
}
