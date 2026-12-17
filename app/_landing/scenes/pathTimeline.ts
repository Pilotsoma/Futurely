import { gsap, ScrollTrigger } from '../gsap'
import { PATH_EXIT_FROM, PATH_PIN_VH, PATH_TIP, PATH_TOP } from '../handoff'
import { EASE_ENTER, registerSnaps, scrollAt } from '../motion'
import { isShort } from '../viewport'

/**
 * Scene 3 (spec section 7): the camera slides across the same desk from Scenes 1–2.
 * Two layers move at different speeds for depth: the desk (surface, shadows, pencil path) and,
 * slightly faster, the objects lying on it. Stops are spaced so that every scroll position shows
 * at least one object fully in view, with the next one coming in.
 *
 * The camera travels until the last object sits at the centre, holds, then tilts up (exit, see handoff.ts):
 * everything slides down and fades together, so nothing is left to scroll up under the nav.
 *
 * Units: "vw" fractions are viewport widths along the objects' track; heights are viewport heights.
 */
export const DESK_SPEED = 0.85
/** Timeline progress: travel 0 → TRAVEL_END, hold, then the exit from PATH_EXIT_FROM to 1. */
const TRAVEL_END = 0.8
const EXIT_DROP = 0.45
/** Height of the camera's soft top edge by mid-exit, as a share of the screen. */
const EXIT_FADE = 0.4
const END_TOP = 0.5
const CURVE_PULL = 0.45
export const JITTER_STEP_PX = 26
const JITTER_PX = 1.4
export const OBJECT_DESIGN = { w: 340, h: 300 }
/** Objects are drawn smaller on a short landscape screen (a phone on its side), so captions fit too. */
const SHORT_OBJECT_SCALE = 0.75
const CAPTION_GAP = 26
export const SHADOW_OFFSET = { x: 22, y: 30 }
export const SHADOW_SPREAD = 1.12
const DAWN_TINT = 0.32
const DESK_FADE_IN = 0.06
const SETTLE_ROTATION = 3
const TEXT_DELAY = 0.15
const LETTER_DELAY = 0.5
const LETTER_RISE = 1.4
const REVERSE_HYSTERESIS = 0.01

/**
 * Per object: left edge (vw), height (vh), centre offset from the path (vh), resting angle, caption side.
 * Spacing rule: each stop starts no later than (previous left + 1 − its own width), so some object is
 * always fully on screen; widths ≈ 0.71 × height on a 16:10 screen (less on wider ones).
 */
export const STOPS = [
  { left: 0.12, height: 0.56, dy: -0.1, angle: -3.5, caption: 'below', captionX: 0.08 },
  { left: 0.6, height: 0.62, dy: 0.04, angle: 2.5, caption: 'above', captionX: 0.2 },
  { left: 1.08, height: 0.52, dy: -0.12, angle: -1.5, caption: 'below', captionX: 0.3 },
  { left: 1.56, height: 0.6, dy: 0.08, angle: 4, caption: 'above', captionX: 0.1 },
] as const

interface Geometry {
  vw: number
  h: number
  trackW: number
  deskW: number
  x1: number
  y0: number
  y1: number
  /** Share of each stop's height actually drawn (SHORT_OBJECT_SCALE on short screens). */
  objects: number
}

type Stop = (typeof STOPS)[number]

/** A stop's drawn size, and its scale from OBJECT_DESIGN. */
function stopSize(g: Geometry, spec: Stop): { w: number; h: number; scale: number } {
  const scale = (spec.height * g.objects * g.h) / OBJECT_DESIGN.h
  return { w: OBJECT_DESIGN.w * scale, h: OBJECT_DESIGN.h * scale, scale }
}

function geometry(stage: HTMLElement): Geometry {
  const vw = stage.clientWidth
  const h = stage.clientHeight
  const objects = isShort() ? SHORT_OBJECT_SCALE : 1
  // The track is exactly long enough for the travel to end with the last object centred.
  const last = STOPS[STOPS.length - 1]
  const lastW = OBJECT_DESIGN.w * ((last.height * objects * h) / OBJECT_DESIGN.h)
  const trackW = vw + (last.left * vw + lastW / 2 - vw / 2)
  const deskW = vw + DESK_SPEED * (trackW - vw)
  return { vw, h, trackW, deskW, x1: vw * PATH_TIP, y0: h * PATH_TOP, y1: h * END_TOP, objects }
}

function cubic(a: number, b: number, c: number, d: number, t: number): number {
  const u = 1 - t
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d
}

/** The path's base curve in desk space: flat where Scene 2's line rests, then a gentle climb. */
function baseY(g: Geometry, x: number): number {
  if (x <= g.x1) return g.y0
  const d = g.deskW - g.x1
  const cx1 = g.x1 + d * CURVE_PULL
  const cx2 = g.deskW - d * CURVE_PULL
  let lo = 0
  let hi = 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (cubic(g.x1, cx1, cx2, g.deskW, mid) < x) lo = mid
    else hi = mid
  }
  return cubic(g.y0, g.y0, g.y1, g.y1, (lo + hi) / 2)
}

/**
 * Deterministic wobble at distance `s` along the line. It ramps in after the handoff (the straight part,
 * `straight` px long) so the start matches Scene 2's straight line; `span` is the screen's width.
 */
export function wobble(s: number, seed: number, straight: number, span: number): number {
  const ramp = Math.min(1, Math.max(0, (s - straight * 0.6) / (span * 0.3)))
  const n = Math.sin(s * 0.013 + seed) * 0.6 + Math.sin(s * 0.051 + seed * 2.3) * 0.3 + Math.sin(s * 0.17 + seed * 5.1) * 0.1
  return n * JITTER_PX * ramp
}

/** A hand-drawn line: points every few px with a little wobble, joined through smooth midpoints. */
function pencilD(g: Geometry, seed: number): string {
  const pts: [number, number][] = []
  for (let x = 0; x <= g.deskW; x += JITTER_STEP_PX) pts.push([x, baseY(g, x) + wobble(x, seed, g.x1, g.vw)])
  return smoothD(pts)
}

/** An SVG path through `pts` (at least two), curving through the midpoints between them. */
export function smoothD(pts: [number, number][]): string {
  let d = `M${pts[0][0]} ${pts[0][1].toFixed(2)}`
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i]
    const [nx, ny] = pts[i + 1]
    d += ` Q${x} ${y.toFixed(2)} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(2)}`
  }
  const [lx, ly] = pts[pts.length - 1]
  return `${d} L${lx} ${ly.toFixed(2)}`
}

/** Desk x that sits under an object-layer x when that object is centred on screen. */
function deskXUnder(g: Geometry, objectX: number): number {
  return g.vw / 2 + DESK_SPEED * (objectX - g.vw / 2)
}

function placeStop(g: Geometry, stop: HTMLElement, shadow: HTMLElement | undefined, i: number) {
  const spec = STOPS[i]
  if (!spec) return
  const { w, h, scale } = stopSize(g, spec)
  const left = spec.left * g.vw
  const centreY = baseY(g, deskXUnder(g, left + w / 2)) + spec.dy * g.h
  Object.assign(stop.style, { left: `${left}px`, top: `${centreY - h / 2}px`, width: `${w}px`, height: `${h}px` })
  stop.style.setProperty('--obj-s', String(scale))
  stop.style.setProperty('--obj-angle', `${spec.angle}deg`)
  const caption = stop.querySelector<HTMLElement>('.s-path__text')
  if (caption) {
    caption.style.left = `${spec.captionX * w}px`
    caption.style.top = spec.caption === 'below' ? `${h + CAPTION_GAP}px` : ''
    caption.style.bottom = spec.caption === 'above' ? `${h + CAPTION_GAP}px` : ''
  }
  if (shadow) {
    Object.assign(shadow.style, {
      left: `${deskXUnder(g, left + w / 2) - (w * SHADOW_SPREAD) / 2 + SHADOW_OFFSET.x}px`,
      top: `${centreY - (h * SHADOW_SPREAD) / 2 + SHADOW_OFFSET.y}px`,
      width: `${w * SHADOW_SPREAD}px`,
      height: `${h * SHADOW_SPREAD}px`,
    })
  }
}

/** Sizes both layers, draws the pencil path, and places each object, caption and desk shadow. */
function layoutPath(section: HTMLElement) {
  const stage = section.querySelector<HTMLElement>('.s-path__stage')
  const svg = section.querySelector('.s-path__svg')
  const gradient = section.querySelector('#lp-path-color')
  if (!stage || !svg || !gradient) return
  const g = geometry(stage)
  section.querySelector<HTMLElement>('.s-path__track')?.style.setProperty('width', `${g.trackW}px`)
  section.querySelector<HTMLElement>('.s-path__desk')?.style.setProperty('width', `${g.deskW}px`)
  svg.setAttribute('viewBox', `0 0 ${g.deskW} ${g.h}`)
  svg.setAttribute('width', String(g.deskW))
  svg.setAttribute('height', String(g.h))
  gradient.setAttribute('x2', String(g.deskW))
  section.querySelectorAll('.s-path__line').forEach((line, i) => line.setAttribute('d', pencilD(g, i * 7.3 + 1)))
  const shadows = section.querySelectorAll<HTMLElement>('.s-path__shadow')
  section.querySelectorAll<HTMLElement>('.s-path__stop').forEach((stop, i) => placeStop(g, stop, shadows[i], i))
}

/** Timeline progress at which the drawing tip reaches stop i (the tip runs from PATH_TIP to the screen's right edge). */
function tipArrival(g: Geometry, i: number): number {
  return (TRAVEL_END * (STOPS[i].left * g.vw - g.x1)) / (g.trackW - g.x1)
}

/** Scene 3 is hidden until its pin starts, then takes over from Scene 2's line in the same spot. */
function handOff(stage: HTMLElement, entered: boolean) {
  gsap.set(stage, { autoAlpha: entered ? 1 : 0 })
  // A plain document lookup: selector strings inside this scene's context only search Scene 3.
  const thread = document.querySelector('.lp .tx__thread')
  if (thread) gsap.set(thread, { visibility: entered ? 'hidden' : 'inherit' })
}

interface PinOptions {
  /** Pin length, in viewports. */
  pinVh: number
  /** Timeline progress at which each object arrives, read fresh on every update (it follows the layout). */
  arrivals: () => number[]
  scrub: number
}

/**
 * The pinned, scrubbed timeline both layouts build on (this file's row, pathColumn.ts's column): the
 * handoff from Scene 2's line, and each object's entrance as the timeline passes its arrival.
 * Stops already passed at the handoff arrive as soon as the scene starts.
 */
export function pathTimeline(section: HTMLElement, { pinVh, arrivals, scrub }: PinOptions): gsap.core.Timeline {
  const q = gsap.utils.selector(section)
  const stage = q('.s-path__stage')[0] as HTMLElement
  const shadows = q('.s-path__shadow')
  const entrances = q('.s-path__stop').map((stop, i) => milestoneEntrance(stop, shadows[i]))
  handOff(stage, false)

  const syncEntrances = (p: number) => {
    const at = arrivals()
    entrances.forEach((entrance, i) => {
      const arrive = Math.max(0.001, at[i] ?? 0)
      if (p >= arrive) entrance.play()
      else if (p < arrive - REVERSE_HYSTERESIS) entrance.reverse()
    })
  }

  const tl = gsap.timeline({
    defaults: { ease: 'none' },
    scrollTrigger: {
      trigger: section,
      start: 'top top',
      end: `+=${pinVh * 100}%`,
      pin: stage,
      scrub,
      invalidateOnRefresh: true,
      onEnter: () => handOff(stage, true),
      onLeaveBack: () => { handOff(stage, false); syncEntrances(0) },
    },
    onUpdate: () => syncEntrances(tl.progress()),
  })
  return tl
}

/**
 * Shared by both layouts: the desk fades in, the dawn tint builds until the exit, and from `exitFrom` the
 * camera tilts up off the desk: desk, path, objects and captions slide down and fade as one.
 */
export function addDeskLight(tl: gsap.core.Timeline, section: HTMLElement, exitFrom: number) {
  const q = gsap.utils.selector(section)
  const stage = q('.s-path__stage')[0] as HTMLElement
  const camera = q('.s-path__camera')[0] as HTMLElement
  tl.fromTo(q('.s-path__surface'), { opacity: 0 }, { opacity: 1, duration: DESK_FADE_IN }, 0)
  tl.fromTo(q('.s-path__dawn'), { opacity: 0 }, { opacity: DAWN_TINT, duration: exitFrom }, 0)
  const exitLen = 1 - exitFrom
  tl.fromTo(camera, { y: 0 }, { y: () => stage.clientHeight * EXIT_DROP, duration: exitLen, ease: 'power1.in' }, exitFrom)
  tl.fromTo(camera, { opacity: 1 }, { opacity: 0, duration: exitLen }, exitFrom)
  // Its top edge softens as it drops, so the desk never draws a hard line across RiseSea's clouds.
  tl.fromTo(camera, { '--exit-fade': 0 }, { '--exit-fade': () => stage.clientHeight * EXIT_FADE, duration: exitLen * 0.5, ease: 'power2.out' }, exitFrom)
}

/** Wider screens: the camera slides across the desk. Lays the scene out on every refresh. */
export function buildPathRow(section: HTMLElement): () => void {
  const relayout = () => layoutPath(section)
  relayout()
  ScrollTrigger.addEventListener('refreshInit', relayout)
  const stopSnaps = buildPathTimeline(section)
  return () => { stopSnaps(); ScrollTrigger.removeEventListener('refreshInit', relayout) }
}

function buildPathTimeline(section: HTMLElement): () => void {
  const q = gsap.utils.selector(section)
  const stage = q('.s-path__stage')[0] as HTMLElement
  const track = q('.s-path__track')[0] as HTMLElement
  const desk = q('.s-path__desk')[0] as HTMLElement
  const lines = section.querySelectorAll('.s-path__line')

  const tl = pathTimeline(section, {
    pinVh: PATH_PIN_VH,
    arrivals: () => STOPS.map((_, i) => tipArrival(geometry(stage), i)),
    scrub: 1,
  })
  const travel = () => track.offsetWidth - stage.clientWidth
  tl.fromTo(track, { x: 0 }, { x: () => -travel(), duration: TRAVEL_END }, 0)
  tl.fromTo(desk, { x: 0 }, { x: () => -travel() * DESK_SPEED, duration: TRAVEL_END }, 0)
  // autoRound off: with pathLength=1, rounded px would snap the path fully on or off.
  tl.fromTo(lines,
    { strokeDashoffset: () => 1 - (stage.clientWidth * PATH_TIP) / desk.offsetWidth },
    { strokeDashoffset: 0, duration: TRAVEL_END, autoRound: false }, 0)
  addDeskLight(tl, section, PATH_EXIT_FROM)

  // Rest points for the gentle snap: each object centred on screen (where the travel puts it there).
  return registerSnaps(() => {
    const g = geometry(stage)
    const span = travel()
    if (span <= 0) return []
    return STOPS.flatMap(spec => {
      const { w } = stopSize(g, spec)
      const p = (TRAVEL_END * (spec.left * g.vw + w / 2 - g.vw / 2)) / span
      return p > 0.02 && p <= TRAVEL_END ? scrollAt(tl, p) ?? [] : []
    })
  })
}

/**
 * One object's arrival: it drops onto the desk with a rotation settle, its desk shadow comes in
 * underneath, the caption follows, and the envelope's letter slides out.
 */
function milestoneEntrance(stop: Element, shadow: Element | undefined): gsap.core.Timeline {
  const index = Array.from(stop.parentElement?.children ?? []).indexOf(stop)
  const rotation = index % 2 ? -SETTLE_ROTATION : SETTLE_ROTATION
  const tl = gsap.timeline({ paused: true })
  tl.fromTo(stop.querySelector('.s-path__object'),
    { y: 30, rotation, opacity: 0 },
    { y: 0, rotation: 0, opacity: 1, duration: 1.1, ease: EASE_ENTER }, 0)
  if (shadow) tl.fromTo(shadow, { opacity: 0 }, { opacity: 1, duration: 1.1, ease: EASE_ENTER }, 0)
  tl.fromTo(stop.querySelector('.s-path__text'),
    { y: 30, opacity: 0 },
    { y: 0, opacity: 1, duration: 1.1, ease: EASE_ENTER }, TEXT_DELAY)
  const letter = stop.querySelector('.obj-env__letter')
  if (letter) tl.fromTo(letter, { yPercent: 62 }, { yPercent: 0, duration: LETTER_RISE, ease: EASE_ENTER }, LETTER_DELAY)
  return tl
}
