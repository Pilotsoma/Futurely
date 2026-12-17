'use client'

import { useRef } from 'react'
import { gsap, useGSAP } from '../gsap'
import { motionAllowed } from '../motion'
import { HOW_IT_WORKS_ID } from '../Nav'
import { isNarrow } from '../viewport'
import { AcceptanceEmail, CalendarPage, EssayAndList, Envelope } from './objects'
import { buildPathColumn } from './pathColumn'
import { buildPathRow } from './pathTimeline'

export const MILESTONES = [
  { when: 'Spring, junior year', line: 'Know which tests to take, and when.', Object: CalendarPage },
  { when: 'Summer', line: 'Find the programs that fit your path.', Object: AcceptanceEmail },
  { when: 'Fall, senior year', line: 'Build your list. Write the essay that sounds like you.', Object: EssayAndList },
  { when: 'Spring, senior year', line: 'Open the one you’ve been waiting for.', Object: Envelope },
]

/**
 * Scene 3: the glowing ruled line becomes a path, and the next two years sit along it.
 * Across the desk on wider screens (pathTimeline.ts), down it on phones (pathColumn.ts).
 */
export default function ScenePath() {
  const section = useRef<HTMLElement>(null)

  useGSAP(() => {
    const el = section.current
    if (!el || !motionAllowed()) return
    const stop = isNarrow() ? buildPathColumn(el) : buildPathRow(el)
    // Hidden until now (CSS): before the pins exist this scene overlaps the hero. Now it sits below it.
    gsap.set(el, { visibility: 'visible' })
    return stop
  }, { scope: section })

  return (
    <section ref={section} id={HOW_IT_WORKS_ID} className="s-path" data-scene="path" data-tone="dark" aria-labelledby="lp-path-title">
      <div className="s-path__stage">
        <h2 id="lp-path-title" className="lp-visually-hidden">The next two years, one step at a time</h2>
        {/* Everything on the desk. The exit moves it as one piece (the camera tilting up). */}
        <div className="s-path__camera">
          {/* The desk: moves a little slower than the objects on it. */}
          <div className="s-path__desk" aria-hidden="true">
            <div className="s-path__surface" />
            {MILESTONES.map(m => <div key={m.when} className="s-path__shadow" />)}
            <svg className="s-path__svg">
              <defs>
                <linearGradient id="lp-path-color" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" style={{ stopColor: 'var(--accent)' }} />
                  <stop offset="1" style={{ stopColor: 'var(--accent)' }} />
                </linearGradient>
              </defs>
              <path className="s-path__line" pathLength={1} stroke="url(#lp-path-color)" />
              <path className="s-path__line s-path__line--ghost" pathLength={1} stroke="url(#lp-path-color)" />
            </svg>
          </div>
          <div className="s-path__dawn" aria-hidden="true" />
          <ol className="s-path__track">
            {MILESTONES.map(({ when, line, Object }) => (
              <li key={when} className="s-path__stop">
                <div className="s-path__object" aria-hidden="true"><div className="s-path__scale"><Object /></div></div>
                <div className="s-path__text">
                  <p className="lp-label s-path__when">{when}</p>
                  <p className="lp-body-lg s-path__copy">{line}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="s-path__vignette" aria-hidden="true" />
        </div>
      </div>
    </section>
  )
}
