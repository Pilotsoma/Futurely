'use client'

import { useRef } from 'react'
import { gsap, ScrollTrigger, useGSAP } from '../gsap'
import { EASE_CROSSFADE, lineReveal, motionAllowed } from '../motion'
import { setNavTone } from '../Nav'
import { risePinVh } from '../handoff'
import { isNarrow } from '../viewport'

/**
 * Scene 4 (spec section 7): the camera tilts up off the path and climbs over a +=200% pin (120% on phones) while
 * Landing's sky runs from the desk's dark tone to peach. There is no image sequence: the clouds are
 * RiseSea's (cut-out clouds drifting down past the camera, and the real cloud sea rising into Scene 5's place).
 * The section overlaps Scene 3's last viewport (CSS), so this pin starts exactly where Scene 3's ends;
 * the stage stays hidden until then.
 * The one line reveals at 30% and is gone by 69%, while the sky is still deep dawn blue behind it and
 * RiseSea's clouds keep passing: they are routed above and to the right of it, and fade only where they
 * cross it. A soft, wide shadow behind it (--shade) keeps it readable over the white clouds.
 */
const REVEAL_AT = 0.3
const FADE_FROM = 0.63
const FADE_TO = 0.69
const REVEAL_HYSTERESIS = 0.02
/** The soft shadow behind the line (--shade, landing.css) comes and goes with the reveal. */
const SHADE_SECONDS = { in: 0.9, out: 0.5 }
/**
 * Where the nav switches to ink: the sky (--rise-2 at 0.6 → --rise-3 at 0.76, see Landing's SKY) is as
 * far from snow as from ink here, about 4:1 each, the best either colour can do on that sky.
 */
const LIGHT_NAV_FROM = 0.695

export default function SceneRise() {
  const section = useRef<HTMLElement>(null)

  useGSAP(() => {
    const el = section.current
    // Static: the CSS gradient and the line, nothing to set up.
    if (!el || !motionAllowed()) return
    const q = gsap.utils.selector(el)
    const title = q('.s-rise__title')[0] as HTMLElement
    const reveal = lineReveal(title)
    const shade = gsap.fromTo(title, { '--shade': 0 }, { '--shade': 1, duration: SHADE_SECONDS.in, ease: 'power2.out', paused: true })
    const showLine = (on: boolean) => {
      if (on) { reveal.play(); shade.timeScale(1).play() } else { reveal.reverse(); shade.timeScale(SHADE_SECONDS.in / SHADE_SECONDS.out).reverse() }
    }
    const stage = q('.s-rise__stage')[0] as HTMLElement
    const reveal3to4 = (self: ScrollTrigger) => gsap.set(stage, { autoAlpha: self.progress > 0 ? 1 : 0 })

    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: {
        trigger: el,
        start: 'top top',
        end: `+=${risePinVh(isNarrow()) * 100}%`,
        pin: stage,
        scrub: 1,
        onRefresh: reveal3to4,
        onUpdate: reveal3to4,
        onToggle: self => setNavTone(self.progress >= LIGHT_NAV_FROM ? 'light' : 'dark'),
      },
      onUpdate() {
        // Smoothed progress, so the switch stays in step with the (equally smoothed) sky.
        const p = tl.progress()
        setNavTone(p >= LIGHT_NAV_FROM ? 'light' : 'dark')
        if (p >= REVEAL_AT) showLine(true)
        else if (p < REVEAL_AT - REVEAL_HYSTERESIS) showLine(false)
      },
    })
    tl.fromTo(title, { opacity: 1 }, { opacity: 0, duration: FADE_TO - FADE_FROM, ease: EASE_CROSSFADE }, FADE_FROM)
    tl.set({}, {}, 1)
    // Hidden until now (CSS), like Scene 3; the stage itself stays hidden until this pin starts.
    gsap.set(el, { visibility: 'visible' })
  }, { scope: section })

  return (
    <section ref={section} className="s-rise" data-scene="rise" data-tone="managed" aria-labelledby="lp-rise-title">
      <div className="s-rise__stage">
        <h2 id="lp-rise-title" className="lp-h2 s-rise__title" data-reveal>It gets clearer from up here.</h2>
      </div>
    </section>
  )
}
