'use client'

import { useRef } from 'react'
import { gsap, ScrollTrigger, useGSAP } from '../gsap'
import { lineReveal, motionAllowed, type LineReveal } from '../motion'
import { LANDING_ASSETS } from '../assets'
import { buildDeskTimeline } from './deskTimeline'
import LaptopScreen from './LaptopScreen'
import { applyScreenVars } from './laptop'
import { isNarrow } from '../viewport'
import {
  CHART, chartPoint, COURSES, GPA_TREND, ROOM_TO_GROW, STRENGTHS, THREAD_AFTER_ROW, type Course,
} from './transcript'

const CANVAS_FADE_IN = 1.6
const HEADLINE_DELAY = 0.55
const CUE_FADE_PX = 40

function byId(id: string): Course {
  const course = COURSES.find(c => c.id === id)
  if (!course) throw new Error(`Unknown course ${id}`)
  return course
}

function Chip({ course }: { course: Course }) {
  return (
    <li className="chip" data-id={course.id} style={{ '--tilt': `${course.tilt}deg` } as React.CSSProperties}>
      <span className="chip__bg" />
      <span className="chip__name">{course.name}</span>
      <span className="chip__grade">{course.grade}</span>
    </li>
  )
}

function Chart() {
  const points = GPA_TREND.map((t, i) => ({ ...t, ...chartPoint(i, t.gpa) }))
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const pct = (v: number, of: number) => `${(v / of) * 100}%`
  return (
    <figure className="insight__chart">
      <figcaption className="lp-label insight__caption">GPA by semester</figcaption>
      <div className="insight__plot">
        <svg viewBox={`0 0 ${CHART.width} ${CHART.height}`} aria-hidden="true">
          <line className="insight__axis" x1="0" x2={CHART.width} y1={CHART.bottom + CHART.axisGap} y2={CHART.bottom + CHART.axisGap} />
          <path className="insight__path" d={d} pathLength={1} />
          {points.map(p => <circle key={p.term} className="insight__dot" cx={p.x} cy={p.y} r="4" />)}
        </svg>
        <ul className="insight__values">
          {points.map(p => (
            <li key={p.term} className="insight__value" style={{ left: pct(p.x, CHART.width), top: pct(p.y, CHART.height) }}>
              <span className="insight__gpa">{p.gpa.toFixed(2)}</span>
            </li>
          ))}
        </ul>
      </div>
      <ol className="insight__terms">
        {points.map(p => (
          <li key={p.term} className="insight__value" style={{ left: pct(p.x, CHART.width) }}>{p.term}</li>
        ))}
      </ol>
    </figure>
  )
}

function Transcript() {
  return (
    <div className="tx" style={{ '--thread-row': THREAD_AFTER_ROW + 1 } as React.CSSProperties}>
      <div className="tx__sheet">
        <div className="tx__head"><span>Academic transcript</span><span>Grade 11</span></div>
        <div className="tx__cols"><span>Course</span><span>Grade</span></div>
        <div className="tx__lines" />
      </div>
      <ol className="tx__rows">
        {COURSES.map(c => (
          <li key={c.id} className="tx__row" data-id={c.id} data-group={c.group ?? 'none'}>
            <span className="tx__strip"><span className="tx__shadow" /></span>
            <span className="tx__name">{c.name}</span>
            <span className="tx__grade">{c.grade}</span>
          </li>
        ))}
      </ol>
      <div className="tx__thread" />
    </div>
  )
}

/** Scenes 1 and 2: the night desk, the push-in, and the transcript that rearranges itself. */
export default function SceneDesk() {
  const section = useRef<HTMLElement>(null)

  useGSAP(() => {
    const el = section.current
    if (!el) return
    const q = gsap.utils.selector(el)
    // The laptop screen follows the photo's cover-fit (laptop.ts), with or without motion. Measured on the
    // photo's frame: in the static layout the stage is taller than the hero.
    const stage = q('.s-desk__stage')[0] as HTMLElement
    const frame = q('.s-desk__frame')[0] as HTMLElement
    const sheet = q('.tx')[0] as HTMLElement
    // The screen's PDF page is the sheet, at the sheet's own size (which differs on phones).
    const fit = () => applyScreenVars(frame, { w: sheet.offsetWidth, h: sheet.offsetHeight })
    fit()
    const resize = new ResizeObserver(fit)
    resize.observe(frame)
    resize.observe(sheet)
    // Static: the photo, still, under the headline (CSS).
    if (!motionAllowed()) return () => resize.disconnect()
    const [h1, h2, sub] = q('[data-reveal]') as HTMLElement[]

    // Load: the photo rises out of black, then the headline.
    gsap.fromTo(q('.s-desk__media'), { opacity: 0 }, { opacity: 1, duration: CANVAS_FADE_IN, ease: 'power2.out' })
    lineReveal(h1, { delay: HEADLINE_DELAY }).play()

    flickerLamp(q('.s-desk__lamp')[0])
    loopCue(q('.s-desk__cue b')[0])
    gsap.to(q('.s-desk__cue'), {
      opacity: 0, ease: 'none',
      scrollTrigger: { start: 0, end: CUE_FADE_PX, scrub: true },
    })

    const copy: LineReveal[] = [lineReveal(h2), lineReveal(sub)]
    const stopPush = buildDeskTimeline({ section: el, stage, copy, narrow: isNarrow() })
    ScrollTrigger.refresh()
    return () => { stopPush(); resize.disconnect() }
  }, { scope: section })

  return (
    <section ref={section} className="s-desk" data-scene="desk" data-tone="dark" aria-labelledby="lp-hero-title">
      <div className="s-desk__stage">
        <div className="s-desk__media">
          <div className="s-desk__frame" aria-hidden="true">
            {/* The push-in zooms both layers into the laptop screen (deskTimeline.ts). */}
            <div className="s-desk__zoom">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="s-desk__photo" src={LANDING_ASSETS.deskNight} alt="" width={3840} height={2160} fetchPriority="high" decoding="async" />
              <div className="s-desk__lamp" />
            </div>
            <div className="s-desk__ui">
              <LaptopScreen />
            </div>
          </div>
        </div>

        <div className="s-desk__hero">
          <h1 id="lp-hero-title" className="lp-display" data-reveal>
            <span className="lp-hero-line">A <span className="lp-hero-word">transcript</span>,</span>{' '}
            <span className="lp-hero-line">twelve <span className="lp-hero-word">tabs</span>,</span>{' '}
            <span className="lp-hero-line">and no idea what comes <span className="lp-hero-word">next</span>.</span>
          </h1>
        </div>

        <div className="s-desk__cue" aria-hidden="true">
          <span className="lp-label">Scroll</span>
          <i><b /></i>
        </div>

        <Transcript />

        <div className="s-desk__copy">
          <h2 className="lp-h2" data-reveal>
            <span className="lp-accent-word">Everything</span> you’ve <span className="lp-accent-word">done</span> already says <span className="lp-accent-word">something</span>.
          </h2>
          <p className="lp-body-lg s-desk__sub" data-reveal>
            myFuturely reads your transcript and shows you where you actually stand.
          </p>
        </div>

        <div className="insight">
          <Chart />
          <div className="insight__groups">
            <div className="insight__group">
              <p className="lp-label insight__heading">Strengths</p>
              <ul>{STRENGTHS.map(id => <Chip key={id} course={byId(id)} />)}</ul>
            </div>
            <div className="insight__group">
              <p className="lp-label insight__heading">Room to grow</p>
              <ul>{ROOM_TO_GROW.map(id => <Chip key={id} course={byId(id)} />)}</ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

/** Warm lamp light that breathes between 0.94 and 1, slowly and at random. */
function flickerLamp(el: Element | undefined) {
  if (!el) return
  const step = () => {
    gsap.to(el, {
      opacity: gsap.utils.random(0.94, 1),
      duration: gsap.utils.random(0.9, 2.4),
      ease: 'sine.inOut',
      onComplete: step,
    })
  }
  step()
}

/** A highlight that travels down the scroll cue's line. */
function loopCue(el: Element | undefined) {
  if (!el) return
  gsap.fromTo(el, { yPercent: -100 }, { yPercent: 300, duration: 1.8, ease: 'power2.inOut', repeat: -1, repeatDelay: 0.4 })
}
