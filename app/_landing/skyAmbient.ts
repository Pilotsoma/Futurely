import { gsap, ScrollTrigger } from './gsap'

/**
 * Ambient idle motion for the sky scenes (Scene 5 features, Scene 7 ending): slow and subtle, so the
 * sky feels alive while the reader rests. Spec section 7, "Ambient sky motion".
 *
 * - The cloud sea drifts sideways (about 1px/s), the front wisps the other way, faster (about 2px/s).
 *   Both sway back and forth on a sine, so the loop never jumps; the photos are drawn a little wider
 *   than the screen (landing.css, --sea-slack) so no edge shows.
 * - The screenshot in view bobs ±4px over 6s, as if resting on air.
 * - The horizon glow breathes (±6% over 12s), and a faint sunbeam sweeps across every 25s.
 * - A paper airplane glides across the upper sky every 30–40s (PaperPlane.tsx). Click it and it loops
 *   the loop and speeds off.
 *
 * Runs only from Scene 5's pin to the end of the page, pauses while the tab is hidden, animates only
 * transform and opacity, and is never started with reduced motion (Landing.tsx).
 * Every copy of the cloud photo (Scene 4's rising sea, Scene 5, Scene 7) is driven by the same tweens,
 * so the page's crossfades between copies stay seamless wherever the motion is paused.
 */

const SEA_SWAY_PX = 28          // each way; 56px over 56s ≈ 1px/s
const SEA_SWAY_S = 56
const WISP_SWAY_PX = 40         // the other way; 80px over 40s = 2px/s
const WISP_SWAY_S = 40
const BOB_PX = 4
const BOB_S = 3                 // each way: a 6s cycle
const BREATH = { low: 0.02, high: 0.14, s: 6 } // a near-white glow at the horizon: ±6% around 0.08, 12s cycle
const BEAM = { sweepS: 10, everyS: 25, peak: 0.1 }
const PLANE = {
  firstDelayS: [7, 11] as const,    // the first flight after entering the sky, so a reader who stops sees one
  everyS: [30, 40] as const,
  retryS: 6,                        // when there is no clear band of sky for it right now
  speedPxS: 130,
  amplitudePx: [12, 20] as const,
  marginPx: 22,                     // clear space kept from text, the screenshot and the nav
  // Clicked: one loop-the-loop, then off the screen (an easter egg; the next flight keeps its schedule).
  loopRadiusPx: 34,
  loopS: 1.1,
  offS: 0.9,
  offClimbPx: 46,
}
const NAV_H = 72
const OVERLAP_CHECK_EVERY = 8      // frames (≈ every 17px of flight, inside the margin below)

/** Elements the plane must never cross: what the reader is reading or looking at. */
const OBSTACLES = '.s-feat__text, .s-feat__shot, .s-end__title, .s-end__follow, .s-end__footer'

const rand = (min: number, max: number) => min + Math.random() * (max - min)

function isShown(el: HTMLElement): boolean {
  if (getComputedStyle(el).visibility === 'hidden') return false
  let opacity = 1
  for (let n: HTMLElement | null = el; n && !n.classList.contains('lp'); n = n.parentElement) {
    opacity *= Number(gsap.getProperty(n, 'opacity'))
    if (opacity < 0.02) return false
  }
  return true
}

export function startSkyAmbient(root: HTMLElement): () => void {
  const features = root.querySelector<HTMLElement>('[data-scene="features"]')
  if (!features) return () => {}
  const all = <T extends Element = HTMLElement>(sel: string) => Array.from(root.querySelectorAll<T>(sel))

  // ── Loops (each paused until the sky is on screen) ─────────────────────────────────────────────
  const loops: gsap.core.Animation[] = []
  const sway = (targets: Element[], prop: 'x' | 'y', amount: number, seconds: number) => {
    if (!targets.length) return
    // From one extreme to the other and back, starting from the middle (0) so nothing jumps on load.
    const t = gsap.fromTo(targets, { [prop]: -amount }, { [prop]: amount, duration: seconds, ease: 'sine.inOut', yoyo: true, repeat: -1, paused: true })
    t.progress(0.5)
    loops.push(t)
  }
  sway(all('.s-feat__back--photo > img, .s-end__sky > img'), 'x', SEA_SWAY_PX, SEA_SWAY_S)
  sway(all('.s-feat__wisp > img, .s-feat__wisp > .s-feat__wisp-ph'), 'x', -WISP_SWAY_PX, WISP_SWAY_S)
  sway(all('.s-feat__img'), 'y', BOB_PX, BOB_S)

  const breaths = all('.lp-skylight__breath')
  if (breaths.length) {
    const t = gsap.fromTo(breaths, { opacity: BREATH.low }, { opacity: BREATH.high, duration: BREATH.s, ease: 'sine.inOut', yoyo: true, repeat: -1, paused: true })
    t.progress(0.5)
    loops.push(t)
  }

  const beams = all('.lp-skylight__beam')
  if (beams.length) {
    const vw = () => window.innerWidth
    gsap.set(beams, { skewX: -14, x: () => -0.5 * vw(), opacity: 0 })
    const t = gsap.timeline({ paused: true, repeat: -1, repeatDelay: BEAM.everyS - BEAM.sweepS, delay: 4 })
    t.fromTo(beams, { x: () => -0.5 * vw() }, { x: () => 1.15 * vw(), duration: BEAM.sweepS, ease: 'none' }, 0)
    t.to(beams, { opacity: BEAM.peak, duration: BEAM.sweepS * 0.35, ease: 'sine.inOut' }, 0)
    t.to(beams, { opacity: 0, duration: BEAM.sweepS * 0.35, ease: 'sine.inOut' }, BEAM.sweepS * 0.65)
    loops.push(t)
  }

  // ── The paper airplane ──────────────────────────────────────────────────────────────────────────
  const plane = root.querySelector<HTMLElement>('.lp-plane')
  const art = root.querySelector<SVGElement>('.lp-plane__art')
  const trail = all('.lp-trail')
  const obstacles = all(OBSTACLES)
  let flight: gsap.core.Animation | null = null
  let onPlaneClick: (() => void) | null = null
  let next: gsap.core.Tween | null = null

  const hidePlane = () => {
    if (plane) gsap.set(plane, { opacity: 0, visibility: 'hidden' })
    gsap.set(trail, { opacity: 0 })
  }
  hidePlane()

  const schedule = (range: readonly [number, number]) => {
    next?.kill()
    next = gsap.delayedCall(rand(range[0], range[1]), launch)
  }

  /** The clear band of sky between the nav and the highest thing the reader is looking at, or null. */
  const clearBand = (planeH: number, amp: number): [number, number] | null => {
    const vh = window.innerHeight
    let top = vh
    for (const el of obstacles) {
      const r = el.getBoundingClientRect()
      if (r.bottom < 0 || r.top > vh || r.width === 0 || !isShown(el)) continue
      top = Math.min(top, r.top)
    }
    const lo = NAV_H + PLANE.marginPx + planeH / 2 + amp
    const hi = Math.min(top, vh * 0.45) - PLANE.marginPx - planeH / 2 - amp
    return hi - lo >= 8 ? [lo, hi] : null
  }

  const overlapsObstacle = (x: number, y: number, w: number, h: number): boolean => {
    for (const el of obstacles) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.bottom < 0 || r.top > window.innerHeight || !isShown(el)) continue
      const m = PLANE.marginPx
      if (x + w / 2 > r.left - m && x - w / 2 < r.right + m && y + h / 2 > r.top - m && y - h / 2 < r.bottom + m) return true
    }
    return false
  }

  function launch() {
    if (!plane || !art) return
    const w = plane.offsetWidth
    const h = plane.offsetHeight
    const amp = rand(PLANE.amplitudePx[0], PLANE.amplitudePx[1])
    const band = clearBand(h, amp)
    if (!band) { schedule([PLANE.retryS, PLANE.retryS]); return }

    const vw = window.innerWidth
    const dir = Math.random() < 0.5 ? 1 : -1
    const y0 = rand(band[0], band[1])
    const climb = rand(-14, 10)               // a gentle overall rise or dip across the flight
    const cycles = rand(0.9, 1.5)
    const phase = rand(0, Math.PI * 2)
    const span = vw + 2 * w + 80
    const x0 = dir > 0 ? -w - 40 : vw + w + 40
    art.style.transform = dir > 0 ? '' : 'scaleX(-1)'

    const history: { x: number; y: number }[] = []
    let frame = 0
    let leaving = false
    let tricking = false
    const pose = { x: x0, y: y0, opacity: 0 }
    const state = { t: 0, fade: 1 }
    gsap.set(plane, { visibility: 'visible', opacity: 0 })

    /** Places the plane (rotation in degrees, for the art as drawn) and lays its trail along its recent path. */
    const draw = (x: number, y: number, rotation: number, bank: number, opacity: number) => {
      pose.x = x; pose.y = y; pose.opacity = opacity
      plane.style.transform = `translate3d(${x - w / 2}px, ${y - h / 2}px, 0) rotate(${rotation}deg) scaleY(${bank})`
      plane.style.opacity = String(opacity)
      if (frame++ % 3 === 0) {
        // The trail leaves from the tail, which points away from the way it's heading.
        const heading = ((rotation + (dir < 0 ? 180 : 0)) * Math.PI) / 180
        history.unshift({ x: x - Math.cos(heading) * w * 0.45, y: y - Math.sin(heading) * w * 0.45 })
        history.length = Math.min(history.length, trail.length + 1)
      }
      trail.forEach((dash, i) => {
        const a = history[i]
        const b = history[i + 1]
        if (!a || !b) { dash.style.opacity = '0'; return }
        const angle = (Math.atan2(a.y - b.y, a.x - b.x) * 180) / Math.PI
        dash.style.transform = `translate3d(${a.x}px, ${a.y}px, 0) rotate(${angle}deg)`
        dash.style.opacity = String((1 - i / trail.length) * 0.3 * opacity)
      })
    }

    const finish = () => { flight = null; onPlaneClick = null; hidePlane(); schedule(PLANE.everyS) }
    const fadeOut = () => {
      if (leaving || tricking) return
      leaving = true
      gsap.to(state, { fade: 0, duration: 0.5, ease: 'power2.out', onComplete: () => { flight?.kill(); finish() } })
    }

    flight = gsap.to(state, {
      t: 1, duration: span / PLANE.speedPxS, ease: 'none',
      onUpdate() {
        const t = state.t
        const x = x0 + dir * span * t
        const wave = Math.PI * 2 * cycles
        const y = y0 + amp * Math.sin(wave * t + phase) + climb * (t - 0.5)
        // Pitch follows the path; it banks (flattens a little) where the path turns, at crests and troughs.
        const dydx = (amp * wave * Math.cos(wave * t + phase) + climb) / span
        const pitch = (Math.atan(dydx) * 180) / Math.PI * dir
        const bank = 1 - 0.16 * Math.abs(Math.sin(wave * t + phase))
        const edge = Math.min(1, t / 0.06, (1 - t) / 0.06)   // fades in and out at the screen's edges
        draw(x, y, pitch, bank, Math.max(0, edge) * state.fade)

        // Never across text or the screenshot: if anything moves into its way (a scroll, a feature
        // leaving), it fades out and the next flight is scheduled.
        if (!leaving && frame % OVERLAP_CHECK_EVERY === 0 && overlapsObstacle(x, y, w, h)) fadeOut()
      },
      onComplete: finish,
    })

    // Clicked: one loop-the-loop up and over from where it is, then it speeds off the way it was going.
    onPlaneClick = () => {
      if (leaving || tricking || pose.opacity < 0.3) return
      tricking = true
      flight?.kill()
      const sx = pose.x
      const sy = pose.y
      const r = PLANE.loopRadiusPx
      const off = dir > 0 ? vw + w + 40 - sx : sx + w + 40
      const toArt = (vx: number, vy: number) => (Math.atan2(vy, vx) * 180) / Math.PI - (dir < 0 ? 180 : 0)
      const s = { a: 0, k: 0 }
      flight = gsap.timeline({ onComplete: finish })
        .to(s, {
          a: Math.PI * 2, duration: PLANE.loopS, ease: 'none',
          onUpdate() {
            const a = s.a
            draw(sx + dir * r * Math.sin(a), sy - r + r * Math.cos(a), toArt(dir * Math.cos(a), -Math.sin(a)), 1, 1)
          },
        })
        .to(s, {
          k: 1, duration: PLANE.offS, ease: 'power2.in',
          onUpdate() {
            const k = s.k
            const fade = k < 0.85 ? 1 : (1 - k) / 0.15
            draw(sx + dir * off * k, sy - PLANE.offClimbPx * k * k, toArt(dir * off, -2 * PLANE.offClimbPx * k), 1, fade)
          },
        })
    }
  }

  const click = () => onPlaneClick?.()
  plane?.addEventListener('click', click)

  // ── On only while the sky scenes are on screen and the tab is visible ──────────────────────────
  let inSky = false
  const sync = () => {
    const run = inSky && !document.hidden
    loops.forEach(l => (run ? l.play() : l.pause()))
    if (run) {
      if (flight) flight.play()
      else if (next) next.play()
      else schedule(PLANE.firstDelayS)
    } else if (document.hidden) {
      flight?.pause(); next?.pause()
    } else {
      // Scrolled out of the sky: the plane goes (it is on a fixed layer), and the next one waits.
      flight?.kill(); flight = null; onPlaneClick = null
      next?.kill(); next = null
      hidePlane()
    }
  }
  // The end sits just past the last scroll position: at `end: 'max'` the very bottom of the page counts as
  // finished, not active, and the ending is exactly where a reader rests.
  const gate = ScrollTrigger.create({
    trigger: features, start: 'top top', end: () => ScrollTrigger.maxScroll(window) + 10,
    onToggle: self => { inSky = self.isActive; sync() },
  })
  document.addEventListener('visibilitychange', sync)

  return () => {
    gate.kill()
    document.removeEventListener('visibilitychange', sync)
    plane?.removeEventListener('click', click)
    loops.forEach(l => l.kill())
    flight?.kill(); next?.kill()
  }
}
