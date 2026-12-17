'use client'

import Link from 'next/link'
import { useRef } from 'react'
import { gsap, ScrollTrigger, useGSAP } from './gsap'
import { EASE_CROSSFADE, lenisRef, motionAllowed } from './motion'
import PillLink from './PillLink'

const SHOW_ABOVE_PX = 80
const HIDE_DURATION = 0.6
/** The nav's vertical middle: the scene under this line sets its tone. */
const TONE_PROBE_PX = 36

export const HOW_IT_WORKS_ID = 'how-it-works'

export type NavTone = 'dark' | 'light'

/** For scenes whose background turns light partway through (Scene 4's sunrise). */
export function setNavTone(tone: NavTone) {
  const nav = document.querySelector<HTMLElement>('.lp-nav')
  if (nav && nav.dataset.tone !== tone) nav.dataset.tone = tone
}

export default function Nav() {
  const nav = useRef<HTMLElement>(null)

  useGSAP(() => {
    const el = nav.current
    if (!el) return

    // Tone follows whichever scene sits under the nav, read from the layout on every update and refresh.
    // (Per-scene toggles went stale: they are created before the scenes pin, while the overlapping scenes
    // still stack at the top, so a light scene could win at load and never be switched back.)
    // Scenes overlap their predecessor's last screen, so the last one under the nav wins.
    // "managed" scenes set the tone themselves (setNavTone).
    const sections = Array.from(document.querySelectorAll<HTMLElement>('.lp [data-tone]'))
    const followScene = () => {
      let tone: string | undefined
      for (const section of sections) {
        const r = section.getBoundingClientRect()
        if (r.top <= TONE_PROBE_PX && r.bottom > TONE_PROBE_PX) tone = section.dataset.tone
      }
      if (tone === 'dark' || tone === 'light') setNavTone(tone)
    }
    ScrollTrigger.create({ start: 0, end: 'max', onUpdate: followScene, onRefresh: followScene })

    if (!motionAllowed()) return

    // Hide on scroll down, return on scroll up.
    let hidden = false
    const setHidden = (next: boolean) => {
      if (next === hidden) return
      hidden = next
      gsap.to(el, { yPercent: next ? -100 : 0, duration: HIDE_DURATION, ease: EASE_CROSSFADE, overwrite: true })
    }
    ScrollTrigger.create({
      start: 0,
      end: 'max',
      onUpdate: self => setHidden(self.scroll() > SHOW_ABOVE_PX && self.direction === 1),
    })
    const onFocus = () => setHidden(false)
    el.addEventListener('focusin', onFocus)
    return () => el.removeEventListener('focusin', onFocus)
  }, { scope: nav })

  function goToHowItWorks(e: React.MouseEvent<HTMLAnchorElement>) {
    const target = document.getElementById(HOW_IT_WORKS_ID)
    if (!target) return
    e.preventDefault()
    if (lenisRef.current) lenisRef.current.scrollTo(target, { duration: 2 })
    else target.scrollIntoView()
  }

  return (
    <header ref={nav} className="lp-nav" data-tone="dark">
      <Link href="/" className="lp-nav__mark">myFuturely</Link>
      <nav className="lp-nav__links" aria-label="Main">
        {/* Not on phones: there's only room for Log in and the button (landing.css). */}
        <a href={`#${HOW_IT_WORKS_ID}`} className="lp-nav__link lp-nav__link--how" onClick={goToHowItWorks}>How it works</a>
        <Link href="/login" className="lp-nav__link">Log in</Link>
        <PillLink href="/login?mode=signup" className="lp-nav__cta">Start your plan</PillLink>
      </nav>
    </header>
  )
}
