'use client'

import { useRef } from 'react'
import { gsap, ScrollTrigger, useGSAP } from '../gsap'
import { LANDING_ASSETS, type AssetFlags } from '../assets'
import { EASE_ENTER, lineReveal, motionAllowed } from '../motion'
import PillLink from '../PillLink'

const SUPPORT_EMAIL = 'support@myfuturely.ai'

/**
 * Scene 7 (spec section 7): the sunrise above the clouds, the one centred CTA, and a one-row footer.
 * The background is Scene 5's own cloud photo (clouds-above-back.webp) in the exact place Scene 5 leaves
 * it, on a fixed layer behind the page. It fades in underneath while Scene 5's copy is still fully in
 * view (Scene 5 starts fading its copy about 34vh before its pin ends, when this scene's top is ~134%
 * down), so when Scene 5's layers fade and scroll away, the same sunrise simply stays. No edge scrolls up.
 */
const MEDIA_FROM = 'top 230%'
const MEDIA_TO = 'top 170%'
const TITLE_AT = 'top 72%'
const FOLLOW_DELAY = 0.45

export default function SceneEnding({ assets }: { assets: AssetFlags }) {
  const section = useRef<HTMLElement>(null)

  useGSAP(() => {
    const el = section.current
    if (!el) return
    const q = gsap.utils.selector(el)
    if (!motionAllowed()) return
    gsap.fromTo(q('.s-end__media'), { opacity: 0 }, {
      opacity: 1, ease: 'none',
      scrollTrigger: { trigger: el, start: MEDIA_FROM, end: MEDIA_TO, scrub: 1 },
    })

    const title = lineReveal(q('.s-end__title')[0] as HTMLElement)
    const follow = gsap.fromTo(q('.s-end__follow'), { y: 40, opacity: 0 }, {
      y: 0, opacity: 1, duration: 1.1, ease: EASE_ENTER, delay: FOLLOW_DELAY, stagger: 0.1, paused: true,
    })
    ScrollTrigger.create({
      trigger: el,
      start: TITLE_AT,
      onEnter: () => { title.play(); follow.timeScale(1).play() },
      onLeaveBack: () => { title.reverse(); follow.timeScale(1.6).reverse() },
    })
    return () => title.revert()
  }, { scope: section })

  return (
    <section ref={section} className="s-end" data-scene="ending" data-tone="light" aria-labelledby="lp-end-title">
      <div className="s-end__media" aria-hidden="true">
        {assets.cloudsBack && (
          <div className="s-end__sky">
            {/* Same file as Scenes 4–5 (already loaded by then). */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={LANDING_ASSETS.cloudsBack} alt="" width={2576} height={1718} loading="lazy" decoding="async" />
          </div>
        )}
      </div>
      <div className="s-end__content">
        <h2 id="lp-end-title" className="lp-display lp-display--end s-end__title" data-reveal>
          <span className="lp-end-line">Same student.</span>{' '}
          <span className="lp-end-line">Different view.</span>
        </h2>
        <div className="s-end__follow">
          <PillLink href="/login?mode=signup" tone="light">Start your plan</PillLink>
        </div>
        <p className="lp-label s-end__privacy s-end__follow">We never sell your data. Delete your account anytime.</p>
      </div>
      <footer className="s-end__footer lp-label">
        <span className="s-end__mark">myFuturely</span>
        <a href={`mailto:${SUPPORT_EMAIL}`}>Contact</a>
      </footer>
    </section>
  )
}
