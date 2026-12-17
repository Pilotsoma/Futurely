import type Lenis from 'lenis'
import type { VirtualScrollData } from 'lenis'
import { gsap } from './gsap'

/**
 * Keeps the landing page watchable when people hold a key or flick hard, without scroll-jacking:
 * every input still moves the page in the direction asked, only never faster than about 1.3 viewports
 * a second. Slow scrolling (a wheel notch, a gentle trackpad swipe) is untouched.
 *
 * How the cap works: Lenis eases toward a target over LENIS_DURATION (expo-out). Restarted on every
 * input, that ease moves at about EASE_RATE × (target − current) px/s, so capping how far the target may
 * run ahead of the visible scroll caps the speed. Wheel deltas over the cap are queued up to half a
 * viewport and fed in under the cap, so one big notch still travels its full distance; beyond that a
 * flick is dropped (it moves less, never faster). Keys are queued the same way, so Page Down still moves
 * a whole page, over about a second. Home and End jump: they ask for the ends of the page, not for the way there.
 *
 * First run only: once the reader has scrolled all the way to the end, they've seen every scene, so the
 * cap, the key smoothing and the snapping switch off for good on that device (SEEN_KEY in localStorage)
 * and the page scrolls like plain Lenis again. Jumping there with End doesn't count.
 *
 * Not capped: dragging the scrollbar (native; capping it would mean fighting the pointer). The text,
 * object and screenshot entrances play at their own speed, so they still complete when it's used.
 *
 * Touch scrolling is native and left alone (spec section 11): no cap, and no snap glide after a touch
 * scroll, which would pull the page away from the finger's momentum.
 */
export const LENIS_DURATION = 1.2
export const lenisEasing = (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t))
/** Initial speed of the expo-out ease, per px of distance: 10·ln2 / duration. */
const EASE_RATE = (10 * Math.LN2) / LENIS_DURATION
/** Viewports per second. */
const MAX_SPEED_VH = 1.3
/** Held keys queue at most this much ahead (viewports), so letting go stops the page promptly. */
const KEY_QUEUE_VH = { line: 0.25, page: 1 }
/** Wheel input over the cap is kept up to this much (viewports); a harder flick loses the rest. */
const WHEEL_QUEUE_VH = 0.5
const LINE_PX = 40
const PAGE_SHARE = 0.875

/**
 * Snapping (see Landing): wait this long after the last input, then glide to a rest point this close,
 * only in the direction the reader was going. Never backwards: a reader stepping down in small notches
 * would otherwise be pulled back to the same point every time.
 */
const SNAP_IDLE_MS = 350
const SNAP_RANGE_VH = 0.2
const SNAP_MIN_PX = 3
const SNAP_SECONDS = 0.7
const snapEasing = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2

/** localStorage flag: this device has scrolled through the whole page once. */
const SEEN_KEY = 'lp-seen-all'
/** "Reached the end": within this much (viewports) of the bottom. */
const SEEN_WITHIN_VH = 0.25

function readSeen() {
  try { return window.localStorage.getItem(SEEN_KEY) === '1' } catch { return false }
}
function writeSeen() {
  try { window.localStorage.setItem(SEEN_KEY, '1') } catch { /* private mode: free for this visit only */ }
}

const KEY_TARGETS = 'input, textarea, select, button, summary, [contenteditable=""], [contenteditable="true"], [role="button"], [role="slider"], [role="textbox"]'

export interface Governor {
  /** Lenis's virtualScroll option. */
  virtualScroll: (data: VirtualScrollData) => boolean
  start: (lenis: Lenis, snapPoints: () => number[]) => () => void
}

export function createGovernor(): Governor {
  let lenis: Lenis | null = null
  let queued = 0
  let lastInput = 0
  let pointerDown = false
  let snapped = true
  let lastDir = 1
  /** The last scroll came from a finger: don't snap after it. */
  let byTouch = false
  /** True once the page has been seen in full: everything below then lets input through untouched. */
  let free = false
  /** Set when End jumps to the bottom, so skipping there doesn't count as having seen the page. */
  let jumpedToEnd = false

  const vh = () => window.innerHeight
  const maxLead = () => (MAX_SPEED_VH * vh()) / EASE_RATE
  /** How much further the target may move in this direction right now. */
  const room = (dir: number) => {
    if (!lenis) return 0
    const lead = lenis.targetScroll - lenis.animatedScroll
    return Math.sign(lead) === -dir ? maxLead() + Math.abs(lead) : Math.max(0, maxLead() - Math.abs(lead))
  }
  const touch = (dir = 0, finger = false) => { lastInput = performance.now(); snapped = false; byTouch = finger; if (dir) lastDir = dir }
  /** Adds to the queue in one direction (a change of direction drops what was queued the other way). */
  const enqueue = (dir: number, px: number, capVh: number) => {
    if (Math.sign(queued) === -dir) queued = 0
    queued = dir * Math.min(Math.abs(queued) + px, capVh * vh())
  }

  const virtualScroll: Governor['virtualScroll'] = data => {
    if (free || !lenis || !data.event.type.includes('wheel') || data.event.ctrlKey) return true
    const dir = Math.sign(data.deltaY)
    touch(dir)
    if (!dir) return true
    if (Math.sign(queued) === -dir) queued = 0
    // Anything already queued goes first, so input stays in order.
    const allowed = Math.abs(queued) >= 0.5 ? 0 : Math.min(Math.abs(data.deltaY), room(dir))
    const excess = Math.abs(data.deltaY) - allowed
    if (excess >= 0.5) enqueue(dir, excess, WHEEL_QUEUE_VH)
    if (allowed < 0.5) {
      // Nothing allowed: swallow it, or the browser would scroll natively instead.
      if (data.event.cancelable) data.event.preventDefault()
      return false
    }
    data.deltaY = dir * allowed
    return true
  }

  /** Feeds queued key scrolling in under the cap, one frame at a time. */
  const feed = () => {
    if (!lenis || Math.abs(queued) < 0.5) return
    const dir = Math.sign(queued)
    const step = Math.min(Math.abs(queued), room(dir))
    if (step < 0.5) return
    queued -= dir * step
    const target = Math.max(0, Math.min(lenis.limit, lenis.targetScroll + dir * step))
    if (target === lenis.targetScroll) { queued = 0; return }
    lenis.scrollTo(target, { programmatic: false, duration: LENIS_DURATION, easing: lenisEasing })
  }

  const onKey = (e: KeyboardEvent) => {
    if (free || !lenis || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    const el = e.target as Element | null
    if (el?.closest?.(KEY_TARGETS)) return
    let delta = 0
    let cap = KEY_QUEUE_VH.line
    switch (e.key) {
      case 'ArrowDown': delta = LINE_PX; break
      case 'ArrowUp': delta = -LINE_PX; break
      case 'PageDown': delta = vh() * PAGE_SHARE; cap = KEY_QUEUE_VH.page; break
      case 'PageUp': delta = -vh() * PAGE_SHARE; cap = KEY_QUEUE_VH.page; break
      case ' ': delta = (e.shiftKey ? -1 : 1) * vh() * PAGE_SHARE; cap = KEY_QUEUE_VH.page; break
      case 'Home': case 'End':
        e.preventDefault(); touch(); queued = 0
        jumpedToEnd = e.key === 'End'
        lenis.scrollTo(e.key === 'Home' ? 0 : lenis.limit, { immediate: true })
        return
      default: return
    }
    if (e.key !== ' ' && e.shiftKey) return
    e.preventDefault()
    const dir = Math.sign(delta)
    touch(dir)
    enqueue(dir, Math.abs(delta), cap)
  }

  return {
    virtualScroll,
    start(instance, snapPoints) {
      lenis = instance
      free = readSeen()
      const onPointerDown = (e: PointerEvent) => { pointerDown = true; touch(0, e.pointerType === 'touch') }
      const onPointerUp = (e: PointerEvent) => { pointerDown = false; touch(0, e.pointerType === 'touch') }
      const onTouch = () => touch(0, true)

      // Snapping: only once input has stopped and Lenis has come to rest, and only to a nearby point ahead.
      // Any new input moves the target again (Lenis), which simply takes over from the glide.
      const trySnap = () => {
        if (!lenis || snapped || byTouch || pointerDown || Math.abs(queued) >= 0.5 || lenis.isScrolling) return
        if (performance.now() - lastInput < SNAP_IDLE_MS) return
        snapped = true
        const here = lenis.animatedScroll
        // Lenis tracks the direction of every scroll, scrollbar drags included.
        const dir = lenis.direction || lastDir
        let best: number | null = null
        for (const p of snapPoints()) {
          const ahead = (p - here) * dir
          if (ahead >= 0 && ahead <= SNAP_RANGE_VH * vh() && (best === null || Math.abs(p - here) < Math.abs(best - here))) best = p
        }
        if (best !== null && Math.abs(best - here) > SNAP_MIN_PX) {
          lenis.scrollTo(best, { duration: SNAP_SECONDS, easing: snapEasing })
        }
      }
      const checkSeen = () => {
        if (!lenis) return
        const atEnd = lenis.animatedScroll >= lenis.limit - SEEN_WITHIN_VH * vh()
        // An End jump only stops counting against the reader once they've gone back to the top.
        if (lenis.animatedScroll < vh()) jumpedToEnd = false
        if (!atEnd) return
        if (jumpedToEnd || lenis.limit <= 0) return
        free = true
        queued = 0
        writeSeen()
      }
      const tick = () => {
        if (free) return
        feed(); trySnap(); checkSeen()
      }

      window.addEventListener('keydown', onKey)
      window.addEventListener('pointerdown', onPointerDown, { passive: true })
      window.addEventListener('pointerup', onPointerUp, { passive: true })
      window.addEventListener('touchstart', onTouch, { passive: true })
      gsap.ticker.add(tick)
      return () => {
        window.removeEventListener('keydown', onKey)
        window.removeEventListener('pointerdown', onPointerDown)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('touchstart', onTouch)
        gsap.ticker.remove(tick)
        lenis = null
      }
    },
  }
}
