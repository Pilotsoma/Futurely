'use client'

import { useRef } from 'react'
import { gsap, useGSAP } from '../gsap'
import { LANDING_ASSETS, type AssetFlags, type AssetKey } from '../assets'
import { CLOUDS_LEAD_VH } from '../handoff'
import { motionAllowed } from '../motion'

/**
 * Scene 4's clouds, fixed behind the scenes (there is no rise image sequence):
 * - Cut-out clouds (three shapes, cloud-1/2/3.webp, reused at different sizes, places and opacities, some
 *   mirrored) start coming down from above during Scene 3's exit and drift down past the camera as it
 *   climbs: big near ones fast and lightly blurred, small far ones slow. Each fades out as it goes.
 *   They keep passing at a steady density while "It gets clearer from up here." is on screen, routed above
 *   and to the right of it and fading only where they cross it, and cross-fade from the white cloud
 *   to the cream ones (cloud-N-warm.webp) as the sky turns peach. A slow sideways sway keeps them moving
 *   when the reader stops scrolling (IDLE_*).
 * - The real cloud sea (clouds-above-back.webp) rises from below the screen through the second half of
 *   the climb and lands exactly where Scene 5's background sits (same element classes, so the same
 *   geometry). At Scene 5's first frame this layer hides and Scene 5's identical background takes over.
 * - A dawn-blue glow travels on the sea's top edge, so the photo's peach sky never fades straight into
 *   the deep blue (that mix reads grey). It fades out before the handoff.
 *
 * Timeline units are scroll viewports: 0 → LEAD is Scene 3's exit, LEAD → LEAD + 2 is Scene 4's pin.
 * Windows below are in Scene 4 progress; negative values fall in Scene 3's exit (down to -LEAD / 2).
 * Scrubbed without smoothing (Lenis already smooths), so the sea is exactly in place at the handoff.
 */
const RISE_VH = 2
/** The line is on screen from 0.35 to 0.65 (SceneRise). */
const SEA = { from: 0.45, to: 1 }
const BRIDGE_OUT = { from: 0.82, to: 0.97 }
/** White → cream, while the sky goes from light blue to peach (Landing's SKY: --rise-4 at 0.88, peach at 1). */
const WARM = { from: 0.74, to: 0.9 }
/** While the line is on screen, clouds fade in a soft ellipse around it only (the --thin mask, landing.css). */
const THIN = { in: { from: 0.3, to: 0.35 }, out: { from: 0.62, to: 0.67 } }
/** That ellipse's half-axes, as multiples of the title's width and height. */
const THIN_RADIUS = { x: 0.9, y: 1.5 }
/** Each cloud fades in over the first share of its window, as it enters, and out over the last. */
const FADE_IN_SHARE = 0.28
const FADE_OUT_SHARE = 0.35
/**
 * Idle drift, independent of scroll, so the clouds keep moving slowly when the reader stops: each sways
 * sideways by this share of its own width (so big near clouds move further than small far ones), easing
 * back and forth over a half-cycle of IDLE_SECONDS, staggered so no two clouds move in step.
 * It runs only while the layer is on screen, and never with reduced motion.
 */
const IDLE_SHARE = 0.04
const IDLE_SECONDS = { min: 24, spread: 14 }

/** The three cut-outs. Heights follow from width / aspect (cloud-2 and -3 are much taller for their width). */
const SHAPES = {
  1: { white: 'cloud', warm: 'cloudWarm', width: 1674, height: 603 },
  2: { white: 'cloud2', warm: 'cloud2Warm', width: 736, height: 437 },
  3: { white: 'cloud3', warm: 'cloud3Warm', width: 403, height: 240 },
} as const satisfies Record<number, { white: AssetKey; warm: AssetKey; width: number; height: number }>
type Shape = keyof typeof SHAPES

interface Cloud {
  shape: Shape
  /** Width and left edge, in vw. */
  w: number
  x: number
  flip?: boolean
  /** Vertical squash or stretch, so the copies don't share one silhouette. */
  sy: number
  opacity: number
  /** Light blur, for the biggest, closest clouds only. */
  blur?: number
  /** Scene 4 progress window: enters from just above the screen at `from`, faded out by `to`. */
  from: number
  to: number
  /** Where its top edge has got to by `to`, in vh. Further in a shorter window reads as closer. */
  endVh: number
  /** Sideways drift over the window, in vw. */
  driftVw: number
}

/**
 * Listed in the order they enter, painted far to near (sorted by size). Windows overlap so 4–5 clouds are
 * on screen through the whole climb, with no gap around the line. While it's on screen (0.35–0.65) they
 * pass on the right (x ≥ 58vw) or stay high above it (small endVh); anything that does cross it fades
 * there only (the --thin mask). Several hang off a screen edge.
 * Shapes: no two clouds in a row share one (1-2-3-1-3-2-3-1-3-1-2-1-2-3-2-1-3). cloud-3 takes most of the
 * small, far, faint ones; cloud-1 and cloud-2 the closer ones.
 */
const CLOUDS = ([
  // Scene 3's exit and the first third.
  { shape: 1, w: 120, x: -34, sy: 1, opacity: 0.95, blur: 5, from: -0.28, to: 0.14, endVh: 110, driftVw: -4 },
  { shape: 2, w: 46, x: 54, flip: true, sy: 0.9, opacity: 0.85, from: -0.26, to: 0.2, endVh: 85, driftVw: -3 },
  { shape: 3, w: 30, x: 18, sy: 1, opacity: 0.6, from: -0.2, to: 0.22, endVh: 62, driftVw: 2 },
  { shape: 1, w: 50, x: 6, flip: true, sy: 0.9, opacity: 0.8, from: -0.02, to: 0.38, endVh: 100, driftVw: 3 },
  { shape: 3, w: 32, x: 64, flip: true, sy: 0.95, opacity: 0.65, from: 0.04, to: 0.46, endVh: 68, driftVw: -2 },
  { shape: 2, w: 72, x: 30, sy: 0.9, opacity: 0.9, blur: 5, from: 0.12, to: 0.38, endVh: 112, driftVw: 4 },
  // Around the line: in the open sky above it (it starts 42% down; the nav band fades the top 21%), or on the right.
  { shape: 3, w: 28, x: 34, sy: 0.9, opacity: 0.6, from: 0.2, to: 0.66, endVh: 16, driftVw: 2 },
  { shape: 1, w: 52, x: 60, sy: 0.9, opacity: 0.85, from: 0.26, to: 0.62, endVh: 95, driftVw: 3 },
  { shape: 3, w: 26, x: 4, flip: true, sy: 1, opacity: 0.55, from: 0.28, to: 0.74, endVh: 20, driftVw: 2 },
  { shape: 1, w: 32, x: 18, sy: 0.9, opacity: 0.6, from: 0.4, to: 0.86, endVh: 30, driftVw: 2 },
  { shape: 2, w: 62, x: 60, flip: true, sy: 0.95, opacity: 0.85, blur: 4, from: 0.42, to: 0.66, endVh: 108, driftVw: 4 },
  { shape: 1, w: 44, x: 72, flip: true, sy: 0.95, opacity: 0.8, from: 0.5, to: 0.84, endVh: 92, driftVw: -2 },
  // The last third, into the peach.
  { shape: 2, w: 50, x: -12, sy: 0.9, opacity: 0.9, from: 0.6, to: 0.94, endVh: 84, driftVw: 3 },
  { shape: 3, w: 36, x: 34, flip: true, sy: 1, opacity: 0.7, from: 0.62, to: 0.92, endVh: 66, driftVw: 3 },
  { shape: 2, w: 30, x: 44, sy: 1.05, opacity: 0.65, from: 0.66, to: 0.99, endVh: 40, driftVw: 2 },
  { shape: 1, w: 130, x: 24, flip: true, sy: 1, opacity: 0.85, blur: 7, from: 0.7, to: 0.97, endVh: 115, driftVw: 4 },
  { shape: 3, w: 30, x: 76, sy: 0.9, opacity: 0.6, from: 0.76, to: 0.99, endVh: 50, driftVw: -2 },
] satisfies Cloud[] as Cloud[]).sort((a, b) => a.w - b.w)

export default function RiseSea({ assets }: { assets: AssetFlags }) {
  const root = useRef<HTMLDivElement>(null)

  useGSAP(() => {
    const el = root.current
    if (!el || !motionAllowed()) return
    const rise = document.querySelector('.lp [data-scene="rise"]')
    const features = document.querySelector('.lp [data-scene="features"]')
    if (!rise || !features) return
    const sea = el.querySelector<HTMLElement>('.lp-rise__sea')
    const seaImg = sea?.querySelector('img')
    const bridge = el.querySelector<HTMLElement>('.lp-rise__bridge')
    const drift = el.querySelector<HTMLElement>('.lp-rise__drift')
    const clouds = Array.from(el.querySelectorAll<HTMLElement>('.lp-rise__cloud'))
    const at = (p: number) => Math.max(0, CLOUDS_LEAD_VH + p * RISE_VH)
    const span = (w: { from: number; to: number }) => at(w.to) - at(w.from)
    const vh = () => window.innerHeight
    const vw = () => window.innerWidth

    // xPercent: composes with the scrubbed x and y below, so the same element carries both motions.
    const idle = clouds.map((cloud, i) => {
      const sway = IDLE_SHARE * 100 * (Math.sign(CLOUDS[i].driftVw) || 1)
      const tween = gsap.fromTo(cloud, { xPercent: -sway }, {
        xPercent: sway, duration: IDLE_SECONDS.min + ((i * 7) % IDLE_SECONDS.spread),
        ease: 'sine.inOut', yoyo: true, repeat: -1, paused: true,
      })
      return tween.totalTime(tween.duration() * 2 * ((i * 0.37) % 1))
    })
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let active = false
    const syncIdle = () => idle.forEach(t => (active && !reduced.matches ? t.play() : t.pause()))
    // Centre and size of the faded ellipse, from the title's layout box (pinned, it sits at the screen's left
    // gutter, centred vertically; the fixed layer shares the screen, so offsetLeft maps straight across).
    const title = document.querySelector<HTMLElement>('.lp .s-rise__title')
    const placeThin = () => {
      if (!drift || !title) return
      const w = title.offsetWidth
      gsap.set(drift, {
        '--tx': `${title.offsetLeft + w / 2}px`,
        '--trx': `${w * THIN_RADIUS.x}px`,
        '--try': `${title.offsetHeight * THIN_RADIUS.y}px`,
      })
    }
    const show = (on: boolean) => {
      active = on
      gsap.set(el, { autoAlpha: on ? 1 : 0 })
      syncIdle()
    }
    // The page picks its static layout at load; this stops the drift if the setting changes while it's open.
    reduced.addEventListener('change', syncIdle)

    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: {
        trigger: rise,
        start: `top ${CLOUDS_LEAD_VH * 100}%`,
        endTrigger: features,
        end: 'top top',
        scrub: true,
        invalidateOnRefresh: true,
        // Created before the scenes' pins (this layer renders ahead of <main>): refresh after them.
        refreshPriority: -1,
        // Only during Scene 3's exit and Scene 4. Scene 5's own background takes over at its first frame.
        onToggle: self => show(self.isActive),
        onRefresh: self => { placeThin(); show(self.isActive) },
      },
    })
    tl.set({}, {}, 0)

    if (sea && seaImg) {
      // From just below the screen (its masked top edge out of sight) to its Scene 5 position.
      tl.fromTo(sea, { y: () => vh() - seaImg.offsetTop }, { y: 0, ease: 'sine.out', duration: span(SEA) }, at(SEA.from))
    }
    if (bridge) tl.fromTo(bridge, { opacity: 1 }, { opacity: 0, duration: span(BRIDGE_OUT) }, at(BRIDGE_OUT.from))

    clouds.forEach((cloud, i) => {
      const c = CLOUDS[i]
      const start = at(c.from)
      const duration = at(c.to) - start
      // Down past the camera (it's climbing), from just above the top edge.
      tl.fromTo(cloud,
        { y: () => -cloud.offsetHeight, x: 0 },
        { y: () => (c.endVh / 100) * vh(), x: () => (c.driftVw / 100) * vw(), duration },
        start)
      tl.fromTo(cloud, { opacity: 0 }, { opacity: c.opacity, duration: duration * FADE_IN_SHARE }, start)
      tl.fromTo(cloud, { opacity: c.opacity }, { opacity: 0, duration: duration * FADE_OUT_SHARE, immediateRender: false },
        start + duration * (1 - FADE_OUT_SHARE))
    })
    if (drift) {
      tl.fromTo(drift, { '--thin': 0 }, { '--thin': 1, duration: span(THIN.in) }, at(THIN.in.from))
      tl.to(drift, { '--thin': 0, duration: span(THIN.out) }, at(THIN.out.from))
    }
    // Only clouds whose shape has a cream version cross-fade; the rest stay white.
    const warm = Array.from(el.querySelectorAll('.lp-rise__warm'))
    if (warm.length) {
      const white = warm.map(w => w.previousElementSibling).filter((w): w is Element => !!w)
      tl.fromTo(white, { opacity: 1 }, { opacity: 0, duration: span(WARM) }, at(WARM.from))
      tl.fromTo(warm, { opacity: 0 }, { opacity: 1, duration: span(WARM) }, at(WARM.from))
    }
    tl.set({}, {}, at(1))
    return () => reduced.removeEventListener('change', syncIdle)
  }, { scope: root })

  if (!assets.cloudsBack && !assets.cloud) return null
  return (
    <div ref={root} className="lp-rise-sea" aria-hidden="true">
      {assets.cloudsBack && (
        // Same classes as Scene 5's background, so the sea lands on exactly the same pixels.
        <div className="lp-rise__sea s-feat__back s-feat__back--photo">
          <div className="lp-rise__bridge" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LANDING_ASSETS.cloudsBack} alt="" width={2576} height={1718} decoding="async" />
        </div>
      )}
      {assets.cloud && (
        <div className="lp-rise__drift">
          {CLOUDS.map((c, i) => {
            // A shape whose file is missing falls back to cloud-1.
            const shape = assets[SHAPES[c.shape].white] ? c.shape : 1
            const { white, warm, width, height } = SHAPES[shape]
            return (
              <div key={i} className="lp-rise__cloud" style={{ left: `${c.x}vw`, width: `${c.w}vw` }}>
                <div
                  className={`lp-rise__art lp-rise__art--${shape}`}
                  style={{ transform: `scale(${c.flip ? -1 : 1}, ${c.sy})`, filter: c.blur ? `blur(${c.blur}px)` : undefined }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="lp-rise__white" src={LANDING_ASSETS[white]} alt="" width={width} height={height} decoding="async" />
                  {assets[warm] && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="lp-rise__warm" src={LANDING_ASSETS[warm]} alt="" width={width} height={height} decoding="async" />
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
