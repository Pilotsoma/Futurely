import { gsap, ScrollTrigger } from '../gsap'
import { PATH_EXIT_FROM_NARROW, PATH_PIN_VH_NARROW, PATH_TIP_NARROW, PATH_TOP_NARROW } from '../handoff'
import { registerSnaps, scrollAt } from '../motion'
import {
  addDeskLight, DESK_SPEED, JITTER_STEP_PX, OBJECT_DESIGN, pathTimeline, SHADOW_OFFSET, SHADOW_SPREAD, smoothD, STOPS, wobble,
} from './pathTimeline'

/**
 * Scene 3 on phones (spec section 11): the path runs downward and the milestones stack.
 * The same desk, pencil path and objects as the wider layout (pathTimeline.ts), turned to run down the
 * screen. The camera moves down the desk at the speed of the scroll (one px of travel per px of scroll),
 * so it reads like the page scrolling, with the desk a little slower underneath. The path leaves
 * Scene 2's line, bends down into the first object, and between objects swings out to the right, past
 * each caption, on its way into the next. Each object comes in as its top enters the screen.
 *
 * Sizes are shares of the stage's width (w) or height (h). Milestones sit a fixed share of the height
 * apart, so the travel, and with it the whole timeline, is the same in viewports on every phone.
 */
/** Objects: this share of the width, but never taller than this share of the height. */
const OBJECT_W = 0.8
const OBJECT_MAX_H = 0.34
/** Centre of the first milestone (object and caption) at the start, and the distance between them. */
const FIRST_CENTRE = 0.74
const PITCH = 0.66
/** Each object's centre is nudged off the middle by this share of the width, so the stack isn't rigid. */
const NUDGE_X = [-0.03, 0.03, -0.025, 0.03]
const CAPTION_GAP = 18
/** Captions are narrower than the screen, so the path can pass them on the right. */
const CAPTION_W = { share: 0.7, max: 300 }
/** The path's furthest point right between two objects (share of the width), past the captions. */
const SWING = 0.9
/** An object arrives as its top passes this far down the screen. */
const ENTER_LINE = 0.9
const SAMPLES_PER_CURVE = 40
const BEND_PULL = 0.55

/** Travel in viewports: the last milestone ends centred. It ends before the exit, leaving a short hold. */
const TRAVEL_VH = FIRST_CENTRE + (STOPS.length - 1) * PITCH - 0.5
const TRAVEL_END = TRAVEL_VH / PATH_PIN_VH_NARROW
/** Lighter smoothing than the wider layout's: the travel follows the finger, so lag reads as drag. */
const SCRUB = 0.5

type Point = [number, number]

interface Column {
  h: number
  travel: number
  /** Each object's top, in the objects' layer (px). */
  tops: number[]
  /** The path: where its handoff part ends and, after that, each point's height and running length. */
  straight: number
  ys: number[]
  lengths: number[]
  total: number
  y0: number
  deskH: number
}

function cubicPoint(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const u = 1 - t
  const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  return [k[0] * a[0] + k[1] * b[0] + k[2] * c[0] + k[3] * d[0], k[0] * a[1] + k[1] * b[1] + k[2] * c[1] + k[3] * d[1]]
}

function addCurve(pts: Point[], a: Point, b: Point, c: Point, d: Point) {
  for (let i = 1; i <= SAMPLES_PER_CURVE; i++) pts.push(cubicPoint(a, b, c, d, i / SAMPLES_PER_CURVE))
}

/**
 * The path's shape in desk px: straight along Scene 2's line, a bend down into the first object, then
 * from each object's centre (hidden under it) out to the right and into the next, and finally down to
 * the bottom of the desk. Controls a third of the way down each curve keep the height rising steadily.
 */
function columnShape(w: number, x1: number, y0: number, deskH: number, centres: Point[]): Point[] {
  const [first] = centres
  const pts: Point[] = [[0, y0], [x1, y0]]
  addCurve(pts, [x1, y0], [first[0], y0], [first[0], y0 + BEND_PULL * (first[1] - y0)], first)
  // Both controls at this x put the curve's furthest point at SWING (a cubic's midpoint is ¼ ends + ¾ controls).
  const controlX = (SWING - 0.125) * w / 0.75
  const ends = [...centres.slice(1), [SWING * w, deskH] as Point]
  centres.forEach((from, i) => {
    const to = ends[i]
    const third = (to[1] - from[1]) / 3
    addCurve(pts, from, [controlX, from[1] + third], [i === centres.length - 1 ? to[0] : controlX, to[1] - third], to)
  })
  return pts
}

/** Resamples the shape every JITTER_STEP_PX along it, wobbling each point sideways like a pencil line. */
function pencilPoints(shape: Point[], seed: number, straight: number, span: number): Point[] {
  const out: Point[] = [shape[0]]
  let s = 0
  let next = JITTER_STEP_PX
  for (let i = 1; i < shape.length; i++) {
    const [ax, ay] = shape[i - 1]
    const [bx, by] = shape[i]
    const len = Math.hypot(bx - ax, by - ay)
    while (len > 0 && next <= s + len) {
      const t = (next - s) / len
      const n = wobble(next, seed, straight, span)
      // Along the normal: sideways to the line, whichever way it runs.
      out.push([ax + (bx - ax) * t - ((by - ay) / len) * n, ay + (by - ay) * t + ((bx - ax) / len) * n])
      next += JITTER_STEP_PX
    }
    s += len
  }
  out.push(shape[shape.length - 1])
  return out.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])
}

/** Running length of the line from the end of its straight part, against the height it has reached. */
function measureFrom(pts: Point[], straight: number): Pick<Column, 'ys' | 'lengths' | 'total'> {
  const ys: number[] = []
  const lengths: number[] = []
  let total = 0
  let top = -Infinity
  pts.forEach((p, i) => {
    if (i) total += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1])
    top = Math.max(top, p[1])
    if (total > straight) { ys.push(top); lengths.push(total) }
  })
  return { ys, lengths, total }
}

interface Box {
  left: number
  top: number
  w: number
  h: number
}

/** Sizes and places one object and its caption (left-aligned to the page gutter, under it). */
function placeStop(stop: HTMLElement, i: number, box: Omit<Box, 'left' | 'top'>, w: number, h: number, gutter: number): Box {
  const left = (w - box.w) / 2 + NUDGE_X[i] * w
  const caption = stop.querySelector<HTMLElement>('.s-path__text')
  let captionH = 0
  if (caption) {
    Object.assign(caption.style, {
      left: `${gutter - left}px`, top: `${box.h + CAPTION_GAP}px`, bottom: '',
      width: `${Math.min(CAPTION_W.max, CAPTION_W.share * w)}px`,
    })
    captionH = caption.offsetHeight
  }
  const top = (FIRST_CENTRE + i * PITCH) * h - (box.h + CAPTION_GAP + captionH) / 2
  Object.assign(stop.style, { left: `${left}px`, top: `${top}px`, width: `${box.w}px`, height: `${box.h}px` })
  stop.style.setProperty('--obj-s', String(box.w / OBJECT_DESIGN.w))
  stop.style.setProperty('--obj-angle', `${STOPS[i].angle}deg`)
  return { left, top, ...box }
}

/** Each object's shadow on the desk, under where the object sits when it's centred on screen. */
function placeShadows(section: HTMLElement, boxes: Box[], deskYUnder: (y: number) => number) {
  const shadows = section.querySelectorAll<HTMLElement>('.s-path__shadow')
  boxes.forEach((b, i) => {
    const shadow = shadows[i]
    if (!shadow) return
    Object.assign(shadow.style, {
      left: `${b.left + (b.w * (1 - SHADOW_SPREAD)) / 2 + SHADOW_OFFSET.x}px`,
      top: `${deskYUnder(b.top + b.h / 2) - (b.h * SHADOW_SPREAD) / 2 + SHADOW_OFFSET.y}px`,
      width: `${b.w * SHADOW_SPREAD}px`,
      height: `${b.h * SHADOW_SPREAD}px`,
    })
  })
}

function setSize(el: Element | null, w: number, h: number) {
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return
  el.style.setProperty('width', `${w}px`)
  el.style.setProperty('height', `${h}px`)
}

/** Sizes both layers, places each object, caption and desk shadow, and draws the pencil path down the desk. */
function layoutColumn(section: HTMLElement): Column | null {
  const stage = section.querySelector<HTMLElement>('.s-path__stage')
  const svg = section.querySelector('.s-path__svg')
  const gradient = section.querySelector('#lp-path-color')
  if (!stage || !svg || !gradient) return null
  const w = stage.clientWidth
  const h = stage.clientHeight
  const travel = TRAVEL_VH * h
  const deskH = h + DESK_SPEED * travel
  // The page gutter in px: the stage's inline padding is var(--gutter) in this layout (landing.css).
  const gutter = parseFloat(getComputedStyle(stage).paddingLeft) || 0
  const objW = Math.min(OBJECT_W * w, (OBJECT_MAX_H * h * OBJECT_DESIGN.w) / OBJECT_DESIGN.h)
  const size = { w: objW, h: (objW * OBJECT_DESIGN.h) / OBJECT_DESIGN.w }
  const deskYUnder = (y: number) => h / 2 + DESK_SPEED * (y - h / 2)

  setSize(section.querySelector('.s-path__track'), w, h + travel)
  setSize(section.querySelector('.s-path__desk'), w, deskH)
  const boxes = Array.from(section.querySelectorAll<HTMLElement>('.s-path__stop')).map((stop, i) => placeStop(stop, i, size, w, h, gutter))
  placeShadows(section, boxes, deskYUnder)

  const y0 = h * PATH_TOP_NARROW
  const x1 = w * PATH_TIP_NARROW
  const shape = columnShape(w, x1, y0, deskH, boxes.map(b => [b.left + b.w / 2, deskYUnder(b.top + b.h / 2)]))
  svg.setAttribute('viewBox', `0 0 ${w} ${deskH}`)
  svg.setAttribute('width', String(w))
  svg.setAttribute('height', String(deskH))
  gradient.setAttribute('x2', String(w))
  const drawn = Array.from(section.querySelectorAll('.s-path__line')).map((line, i) => {
    const pts = pencilPoints(shape, i * 7.3 + 1, x1, w)
    line.setAttribute('d', smoothD(pts))
    return pts
  })
  return { h, travel, tops: boxes.map(b => b.top), straight: x1, y0, deskH, ...measureFrom(drawn[0] ?? shape, x1) }
}

/**
 * How much of the line is drawn at travel progress `p` (0–1), as a stroke-dashoffset with pathLength 1.
 * The drawing tip runs from the end of Scene 2's line down to the bottom of the screen; in desk px it
 * reaches y0 + (deskH − y0)·p (the screen's share plus the desk's own travel).
 */
function dashAt(c: Column, p: number): number {
  const y = c.y0 + (c.deskH - c.y0) * p
  let drawn = c.straight
  const i = c.ys.findIndex(v => v >= y)
  if (i === -1) drawn = c.total
  else if (i > 0) {
    const t = (y - c.ys[i - 1]) / Math.max(1e-6, c.ys[i] - c.ys[i - 1])
    drawn = c.lengths[i - 1] + t * (c.lengths[i] - c.lengths[i - 1])
  } else if (y > c.y0) drawn = c.lengths[0]
  return 1 - drawn / Math.max(1, c.total)
}

/** Phones: the camera moves down the desk. Lays the scene out on every refresh. */
export function buildPathColumn(section: HTMLElement): () => void {
  let column = layoutColumn(section)
  const relayout = () => { column = layoutColumn(section) ?? column }
  ScrollTrigger.addEventListener('refreshInit', relayout)

  const q = gsap.utils.selector(section)
  const track = q('.s-path__track')[0] as HTMLElement
  const desk = q('.s-path__desk')[0] as HTMLElement
  const lines = q('.s-path__line')
  const travel = () => column?.travel ?? 0
  const progressAt = (top: number) => (TRAVEL_END * (top - ENTER_LINE * (column?.h ?? 0))) / Math.max(1, travel())

  const tl = pathTimeline(section, {
    pinVh: PATH_PIN_VH_NARROW,
    arrivals: () => column?.tops.map(progressAt) ?? [],
    scrub: SCRUB,
  })
  tl.fromTo(track, { y: 0 }, { y: () => -travel(), duration: TRAVEL_END }, 0)
  tl.fromTo(desk, { y: 0 }, { y: () => -travel() * DESK_SPEED, duration: TRAVEL_END }, 0)
  const draw = { p: 0 }
  // autoRound off: with pathLength=1, rounded px would snap the path fully on or off.
  const applyDash = () => { if (column) gsap.set(lines, { strokeDashoffset: dashAt(column, draw.p), autoRound: false }) }
  tl.fromTo(draw, { p: 0 }, { p: 1, duration: TRAVEL_END, onUpdate: applyDash }, 0)
  applyDash()
  addDeskLight(tl, section, PATH_EXIT_FROM_NARROW)

  // Rest points for the gentle snap: each milestone centred on screen.
  const stopSnaps = registerSnaps(() => STOPS.flatMap((_, i) => {
    const p = (TRAVEL_END * (FIRST_CENTRE + i * PITCH - 0.5)) / TRAVEL_VH
    return p > 0.02 ? scrollAt(tl, p) ?? [] : []
  }))
  return () => { stopSnaps(); ScrollTrigger.removeEventListener('refreshInit', relayout) }
}
