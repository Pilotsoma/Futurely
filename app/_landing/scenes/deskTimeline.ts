import { gsap, ScrollTrigger } from '../gsap'
import { pathStart } from '../handoff'
import { EASE_CROSSFADE, layoutOffset, registerSnaps, scrollAt, type LineReveal } from '../motion'
import { pushIn, screenGeometry } from './laptop'

/**
 * Scene 2 choreography on a 0–100 timeline, so positions read as "% of the pin" (spec section 7).
 *   0–40  push-in: the camera zooms into the laptop screen until its Transcript.pdf page lies exactly on
 *          Scene 2's sheet · 0–15 hero drifts up · 18–40 the screen's dim lifts, so the page matches the sheet
 *  40–45  screen → HTML transcript crossfade (same place, same size: only the surroundings change)
 *  45–65  rows lift off the paper, slide sideways into their column (one row at a time,
 *          each in its own band), then drop into place together, so no two pieces ever cross
 *  62–76  the GPA line draws itself
 *  80–100 everything dims; one ruled line glows and settles where Scene 3's path begins
 */
/**
 * The insight (45–80: rows split into chips, headline, GPA line) plays SLOW times slower than written
 * above; the push-in before it and the handoff after it keep their pace. Positions above are in
 * written time; `warp` maps them onto the timeline. One written unit is still 2.5% of the viewport.
 */
const SLOW = { from: 45, to: 80, by: 1.5 }
const warp = (t: number) =>
  t <= SLOW.from ? t : t <= SLOW.to ? SLOW.from + (t - SLOW.from) * SLOW.by : t + (SLOW.to - SLOW.from) * (SLOW.by - 1)
const PIN_PERCENT = 2.5 * warp(100)
/** Phones (spec section 11): the same choreography over a pin about 40% shorter. */
const NARROW_PIN_SHARE = 0.6
const T = {
  pushEnd: 40,
  dimFrom: 18,
  heroOut: 15,
  crossfade: 40,
  crossfadeLen: 5,
  lift: 45,
  sheetOut: 47,
  travel: 49,
  slideLen: 7,
  rowStagger: 0.8,
  drop: 57,
  dropLen: 8,
  landed: 63,
  settleLen: 2.5,
  chart: 64,
  chartLen: 12,
  headline: 52,
  sub: 75,
  dim: 80,
  threadIn: 81,
  threadMove: 85,
  threadMoveLen: 9,
  fadeOut: 90,
  end: 100,
} as const
const REVEAL_HYSTERESIS = 2
/**
 * Rest points for the gentle snap: the transcript just landed (push-in and crossfade done), and the
 * insight view complete (rows landed, GPA line drawn, both lines of copy shown, before the dim).
 */
const SNAP_AT = [T.crossfade + T.crossfadeLen + 1, T.dim - 2]
const LIFT_SCALE = 1.03
const DIMMED = 0.3

interface Options {
  section: HTMLElement
  stage: HTMLElement
  copy: LineReveal[]
  narrow: boolean
}

export function buildDeskTimeline({ section, stage, copy, narrow }: Options) {
  const q = gsap.utils.selector(stage)
  const [headline, sub] = copy

  const tl = gsap.timeline({
    defaults: { ease: 'none' },
    scrollTrigger: {
      trigger: section,
      start: 'top top',
      end: `+=${PIN_PERCENT * (narrow ? NARROW_PIN_SHARE : 1)}%`,
      pin: stage,
      scrub: 1,
      invalidateOnRefresh: true,
    },
    onUpdate() {
      const t = tl.time()
      toggleReveal(headline, t, warp(T.headline))
      toggleReveal(sub, t, warp(T.sub))
    },
  })

  const stopPush = addPushIn(tl, stage)
  tl.to(q('.scr__dim, .scr-glow'), { opacity: 0, duration: T.pushEnd - T.dimFrom }, T.dimFrom)
  tl.to(q('.s-desk__hero'), { y: -60, opacity: 0, duration: T.heroOut }, 0)

  tl.to(q('.s-desk__frame'), { opacity: 0, duration: T.crossfadeLen, ease: EASE_CROSSFADE }, T.crossfade)
  // The screen's page is already exactly where the sheet is, so this is a plain crossfade.
  tl.fromTo(q('.tx'), { opacity: 0 }, { opacity: 1, duration: T.crossfadeLen, ease: EASE_CROSSFADE }, T.crossfade)

  addRearrange(tl, stage)
  addInsight(tl, stage)
  addHandoff(tl, stage, narrow)
  tl.set({}, {}, T.end)
  stretchInsight(tl)
  const stopSnaps = registerSnaps(() => SNAP_AT.flatMap(t => scrollAt(tl, warp(t)) ?? []))
  return () => { stopPush(); stopSnaps() }
}

/**
 * Photo and screen zoom together (same transform on both layers) toward the laptop screen, ending with
 * the Transcript.pdf page exactly on the sheet (laptop.ts). Geometry is measured on every refresh.
 */
function addPushIn(tl: gsap.core.Timeline, stage: HTMLElement): () => void {
  const layers = stage.querySelectorAll<HTMLElement>('.s-desk__zoom, .s-desk__ui')
  const sheet = stage.querySelector<HTMLElement>('.tx')
  if (!sheet || !layers.length) return () => {}
  const measure = () => {
    const at = layoutOffset(sheet, stage)
    const page = { w: sheet.offsetWidth, h: sheet.offsetHeight }
    return pushIn(screenGeometry(stage.clientWidth, stage.clientHeight, page), { x: at.x, y: at.y, w: page.w })
  }
  let move = measure()
  const push = { p: 0 }
  const apply = () => gsap.set(layers, move.at(push.p))
  tl.fromTo(push, { p: 0 }, { p: 1, duration: T.pushEnd, immediateRender: false, onUpdate: apply }, 0)
  // Pins and resizes move the sheet: rebuild the map and re-apply the current frame.
  const refresh = () => { move = measure(); apply() }
  ScrollTrigger.addEventListener('refresh', refresh)
  return () => ScrollTrigger.removeEventListener('refresh', refresh)
}

/** Moves every tween from written time to warped time, stretching the ones that start inside SLOW. */
function stretchInsight(tl: gsap.core.Timeline) {
  const eps = 1e-6
  for (const child of tl.getChildren(false, true, true)) {
    const start = child.startTime()
    if (start < SLOW.from - eps) continue
    if (start < SLOW.to - eps) child.timeScale(child.timeScale() / SLOW.by)
    child.startTime(warp(start))
  }
}

function toggleReveal(reveal: LineReveal | undefined, t: number, at: number) {
  if (!reveal) return
  if (t >= at) reveal.play()
  else if (t < at - REVEAL_HYSTERESIS) reveal.reverse()
}

/**
 * Rows lift (shadow grows, scale 1.03), then each row's paper strip tears loose and carries its
 * course name and grade to a chip: sideways inside the row's own band (one row at a time), then
 * down, all together. Strip, name and grade share one clock per stage, so nothing ever crosses.
 * On landing the moving strip hands over to the chip's own torn strip and everything tilts.
 */
function addRearrange(tl: gsap.core.Timeline, stage: HTMLElement) {
  const q = gsap.utils.selector(stage)
  const rows = q('.tx__row') as HTMLElement[]

  tl.to(rows, { scale: LIFT_SCALE, duration: 4, stagger: 0.6, ease: 'power2.out' }, T.lift)
  tl.to(q('.tx__shadow'), { opacity: 1, duration: 4, stagger: 0.6 }, T.lift)
  tl.to(q('.tx__sheet'), { opacity: 0, duration: 7, ease: EASE_CROSSFADE }, T.sheetOut)
  tl.to(q('.tx'), { rotation: 0, duration: 5, ease: EASE_CROSSFADE }, T.sheetOut)

  let order = 0
  rows.forEach(row => {
    const chip = stage.querySelector<HTMLElement>(`.chip[data-id="${row.dataset.id}"]`)
    const strip = row.querySelector<HTMLElement>('.tx__strip')
    const pieces = [row.querySelector<HTMLElement>('.tx__name'), row.querySelector<HTMLElement>('.tx__grade')]
    if (!chip || !strip) {
      // Courses that are not in either group settle into the background.
      tl.to([...pieces, strip], { opacity: 0, y: -16, duration: 6 }, T.travel)
      return
    }
    const at = T.travel + order++ * T.rowStagger
    tl.to(row, { scale: 1, duration: T.slideLen, ease: EASE_CROSSFADE }, at)
    addStripTravel(tl, stage, strip, chip, at)
    const slots = [chip.querySelector<HTMLElement>('.chip__name'), chip.querySelector<HTMLElement>('.chip__grade')]
    pieces.forEach((piece, i) => {
      const slot = slots[i]
      if (piece && slot) addPieceTravel(tl, stage, piece, slot, chip, at)
    })
    tl.fromTo(chip.querySelector('.chip__bg'), { opacity: 0 }, { opacity: 1, duration: T.settleLen }, T.landed)
    tl.to(strip, { opacity: 0, duration: T.settleLen }, T.landed)
  })
}

/** The row's strip shrinks to the chip's size while it travels (origin top-left). */
function addStripTravel(tl: gsap.core.Timeline, stage: HTMLElement, strip: HTMLElement, chip: HTMLElement, at: number) {
  const dx = () => layoutOffset(chip, stage).x - layoutOffset(strip, stage).x
  const dy = () => layoutOffset(chip, stage).y - layoutOffset(strip, stage).y
  tl.set(strip, { transformOrigin: '0 0' }, at)
  tl.to(strip, {
    x: dx, scaleX: () => chip.offsetWidth / strip.offsetWidth, scaleY: () => chip.offsetHeight / strip.offsetHeight,
    duration: T.slideLen, ease: EASE_CROSSFADE,
  }, at)
  tl.to(strip, { y: dy, duration: T.dropLen, ease: EASE_CROSSFADE }, T.drop)
}

/** Name or grade: same two stages as its strip, then tilts with the chip around the chip's centre. */
function addPieceTravel(tl: gsap.core.Timeline, stage: HTMLElement, piece: HTMLElement, slot: HTMLElement, chip: HTMLElement, at: number) {
  tl.to(piece, {
    x: () => layoutOffset(slot, stage).x - layoutOffset(piece, stage).x,
    duration: T.slideLen, ease: EASE_CROSSFADE,
  }, at)
  tl.to(piece, {
    y: () => layoutOffset(slot, stage).y - layoutOffset(piece, stage).y,
    duration: T.dropLen, ease: EASE_CROSSFADE,
  }, T.drop)
  // Rotating around the chip's centre (expressed in the piece's own box) keeps the text on its strip.
  tl.set(piece, {
    transformOrigin: () => {
      const c = layoutOffset(chip, stage)
      const s = layoutOffset(slot, stage)
      return `${c.x + chip.offsetWidth / 2 - s.x}px ${c.y + chip.offsetHeight / 2 - s.y}px`
    },
  }, T.landed - 0.01)
  tl.to(piece, { rotation: () => parseFloat(chip.style.getPropertyValue('--tilt')) || 0, duration: T.settleLen, ease: 'power2.out' }, T.landed)
}

/** The GPA line draws itself; values and group headings settle in. */
function addInsight(tl: gsap.core.Timeline, stage: HTMLElement) {
  const q = gsap.utils.selector(stage)
  tl.fromTo(q('.insight__caption, .insight__axis'), { opacity: 0 }, { opacity: 1, duration: 4 }, T.landed - 1)
  // Opacity as well as the dash: a round cap on a zero-length dash still paints a dot.
  tl.fromTo(q('.insight__path'), { opacity: 0 }, { opacity: 1, duration: 1 }, T.chart)
  tl.fromTo(q('.insight__path'), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: T.chartLen, autoRound: false }, T.chart)
  const dots = q('.insight__dot')
  const values = q('.insight__values .insight__value')
  const terms = q('.insight__terms .insight__value')
  dots.forEach((dot, i) => {
    const at = T.chart + (i * T.chartLen) / Math.max(1, dots.length - 1)
    tl.fromTo([dot, values[i], terms[i]], { opacity: 0 }, { opacity: 1, duration: 2 }, at)
  })
  tl.fromTo(q('.insight__heading'), { opacity: 0 }, { opacity: 1, duration: 4, stagger: 2 }, T.landed)
}

/** Dim everything; one ruled line glows, then stretches into the start of Scene 3's path (handoff.ts). */
function addHandoff(tl: gsap.core.Timeline, stage: HTMLElement, narrow: boolean) {
  const q = gsap.utils.selector(stage)
  const path = pathStart(narrow)
  const thread = q('.tx__thread')[0] as HTMLElement
  const rest = q('.s-desk__copy, .insight, .tx__rows')

  tl.to(rest, { opacity: DIMMED, duration: 6, ease: EASE_CROSSFADE }, T.dim)
  tl.fromTo(thread, { opacity: 0 }, { opacity: 1, duration: 4 }, T.threadIn)
  tl.to(thread, {
    x: () => -layoutOffset(thread, stage).x,
    y: () => stage.clientHeight * path.top - layoutOffset(thread, stage).y,
    scaleX: () => (stage.clientWidth * path.tip) / thread.offsetWidth,
    duration: T.threadMoveLen,
    ease: EASE_CROSSFADE,
  }, T.threadMove)
  tl.to(rest, { opacity: 0, duration: 6, ease: EASE_CROSSFADE }, T.fadeOut)
}
