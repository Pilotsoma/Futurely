'use client'

import { useEffect, useRef, useState } from 'react'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { gsap, ScrollTrigger, useGSAP } from './gsap'
import { lenisRef, motionAllowed, snapPoints } from './motion'
import { createGovernor, LENIS_DURATION, lenisEasing } from './scrollGovernor'
import { DEBUG_CLASS, debugWanted, STATIC_CLASS } from './staticMode'
import { applyDaypart } from './daypart'
import Nav from './Nav'
import SceneDesk from './scenes/SceneDesk'
import ScenePath from './scenes/ScenePath'
import SceneRise from './scenes/SceneRise'
import RiseSea from './scenes/RiseSea'
import SceneFeatures from './scenes/SceneFeatures'
import SceneEnding from './scenes/SceneEnding'
import PaperPlane from './PaperPlane'
import { startSkyAmbient } from './skyAmbient'
import type { AssetFlags } from './assets'
import { NARROW_QUERY } from './viewport'

const DEFAULT_LAG_THRESHOLD = 500
const DEFAULT_LAG_ADJUSTED = 33

/** Sky colors, read from the CSS tokens so landing.css stays the single source. */
function token(root: HTMLElement, name: string): string {
  return getComputedStyle(root).getPropertyValue(name).trim()
}

/**
 * The page background moves night → dawn → sunrise, scrubbed to scroll (spec section 4).
 * Stops are [token, position 0–1 within the scene's range].
 * The rise goes from Scene 3's dark navy through deep dawn blues to the pale peach at the top of
 * clouds-above-back.webp, keeping saturation up through the middle so it never passes through grey.
 * The deep blues hold while "It gets clearer from up here." is on screen (0.35–0.65).
 * It ends on --day-top, the time-of-day blue of the light sections (landing.css), so there is no Scene 5 leg.
 */
interface SkyLeg {
  scene: string
  start: string
  end: string
  stops: [string, number][]
}

const SKY: SkyLeg[] = [
  { scene: 'path', start: 'top top', end: 'bottom bottom', stops: [['--night-0', 0], ['--dawn-0', 1]] },
  {
    scene: 'rise', start: 'top top', end: 'bottom bottom',
    stops: [['--dawn-0', 0], ['--rise-1', 0.22], ['--rise-2', 0.6], ['--rise-3', 0.76], ['--rise-4', 0.88], ['--day-top', 1]],
  },
]

/**
 * One timeline owns --sky for the whole page, laid out in scroll pixels from each scene's range.
 * (Separate scrubbed tweens per scene would fight each other after a fast jump.)
 * Rebuilt on every ScrollTrigger refresh, since pin spacers move the ranges.
 */
function buildSky(root: HTMLElement): () => void {
  const legs = SKY.flatMap(leg => {
    const trigger = root.querySelector(`[data-scene="${leg.scene}"]`)
    return trigger ? [{ leg, st: ScrollTrigger.create({ trigger, start: leg.start, end: leg.end }) }] : []
  })
  let tl: gsap.core.Timeline | null = null

  const build = () => {
    tl?.scrollTrigger?.kill()
    tl?.kill()
    const max = ScrollTrigger.maxScroll(window)
    if (!legs.length || max <= 0) return
    tl = gsap.timeline({ defaults: { ease: 'none' }, scrollTrigger: { start: 0, end: max, scrub: 1 } })
    tl.set(root, { '--sky': token(root, legs[0].leg.stops[0][0]) }, 0)
    legs.forEach(({ leg, st }) => {
      const span = st.end - st.start
      leg.stops.slice(1).forEach(([name, at], i) => {
        const [prevName, from] = leg.stops[i]
        tl?.fromTo(root,
          { '--sky': token(root, prevName) },
          { '--sky': token(root, name), duration: Math.max(0.001, (at - from) * span), immediateRender: false },
          st.start + from * span)
      })
    })
    tl.set({}, {}, max)
  }

  build()
  ScrollTrigger.addEventListener('refresh', build)
  return () => {
    ScrollTrigger.removeEventListener('refresh', build)
    tl?.scrollTrigger?.kill()
    tl?.kill()
  }
}

/** Reduced motion: each scene's text fades in once (opacity only, 0.4s) as it comes into view. */
const STATIC_FADE = '.s-desk__copy, .insight, .s-path__stop, .s-rise__title, .s-feat__item, .s-end__content'
const STATIC_FADE_S = 0.4

function staticFades(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>(STATIC_FADE).forEach(target => {
    gsap.from(target, {
      opacity: 0, duration: STATIC_FADE_S, ease: 'power2.out',
      scrollTrigger: { trigger: target, start: 'top 88%', once: true },
    })
  })
}

interface LandingProps {
  fontClass: string
  assets: AssetFlags
}

/**
 * Phones and wider screens run different timelines (viewport.ts), chosen when each scene sets up. A resize
 * or rotation across the breakpoint remounts the story, so every pin and timeline is rebuilt for the new
 * layout, in page order.
 */
export default function Landing(props: LandingProps) {
  const [layout, setLayout] = useState(0)
  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY)
    const relayout = () => setLayout(n => n + 1)
    query.addEventListener('change', relayout)
    return () => query.removeEventListener('change', relayout)
  }, [])
  return <Story key={layout} {...props} />
}

function Story({ fontClass, assets }: LandingProps) {
  const root = useRef<HTMLDivElement>(null)

  // Children's effects run first, so every scene's ScrollTriggers exist by now.
  useGSAP(() => {
    const el = root.current
    if (!el) return

    // page.tsx sets these classes before paint on a full load; this covers client-side navigation.
    const html = document.documentElement
    html.classList.toggle(DEBUG_CLASS, debugWanted())
    applyDaypart() // before buildSky reads --day-top
    if (!motionAllowed()) {
      html.classList.add(STATIC_CLASS)
      staticFades(el)
      ScrollTrigger.refresh()
      return () => html.classList.remove(STATIC_CLASS)
    }
    html.classList.remove(STATIC_CLASS)

    // Speed cap, keyboard smoothing and the gentle snap (scrollGovernor.ts).
    const governor = createGovernor()
    const lenis = new Lenis({
      duration: LENIS_DURATION,
      easing: lenisEasing,
      virtualScroll: governor.virtualScroll,
    })
    lenisRef.current = lenis
    const stopGovernor = governor.start(lenis, snapPoints)
    lenis.on('scroll', ScrollTrigger.update)
    const raf = (time: number) => lenis.raf(time * 1000)
    gsap.ticker.add(raf)
    gsap.ticker.lagSmoothing(0)

    const killSky = buildSky(el)
    const stopAmbient = startSkyAmbient(el)
    ScrollTrigger.sort()
    ScrollTrigger.refresh()
    void document.fonts.ready.then(() => ScrollTrigger.refresh())

    return () => {
      stopGovernor()
      killSky()
      stopAmbient()
      gsap.ticker.remove(raf)
      gsap.ticker.lagSmoothing(DEFAULT_LAG_THRESHOLD, DEFAULT_LAG_ADJUSTED)
      lenis.destroy()
      lenisRef.current = null
    }
  }, { scope: root })

  return (
    <div ref={root} className={`lp ${fontClass}`}>
      <div className="lp-sky" aria-hidden="true" />
      <RiseSea assets={assets} />
      <Nav />
      <main>
        <SceneDesk />
        <ScenePath />
        <SceneRise />
        <SceneFeatures assets={assets} />
        <SceneEnding assets={assets} />
      </main>
      <PaperPlane />
      <div className="lp-grain" aria-hidden="true" />
    </div>
  )
}
