'use client'

import Image from 'next/image'
import { useRef } from 'react'
import { gsap, ScrollTrigger, useGSAP } from '../gsap'
import { LANDING_ASSETS, type AssetFlags, type AssetKey } from '../assets'
import { EASE_CROSSFADE, EASE_ENTER, lineReveal, motionAllowed } from '../motion'
import Placeholder from '../Placeholder'

/** Screenshots: 1440 wide at 2×. Classes and Colleges are the full 900px screen; Roadmap stops above its
 * semester panel, which lists synced Canvas items with real school names on the demo account. */
const FEATURES: { title: string; body: string; shot: AssetKey; alt: string; size: { width: number; height: number } }[] = [
  {
    title: 'Know where you stand.',
    body: 'Your grades, your trends, your strengths, in one honest view.',
    shot: 'shotClasses',
    alt: 'The myFuturely Classes page: six classes with their averages, letter grades and cumulative GPA.',
    size: { width: 2880, height: 1800 },
  },
  {
    title: 'Know where you’re going.',
    body: 'A college list scored against your own record, with the reaches marked.',
    shot: 'shotColleges',
    alt: 'The myFuturely Colleges tab: four saved colleges, each scored out of 100 and marked likely, possible, reach or far reach.',
    size: { width: 2880, height: 1800 },
  },
  {
    title: 'Never miss a step.',
    body: 'Every deadline and next move, in order, before it sneaks up on you.',
    shot: 'shotRoadmap',
    alt: 'The myFuturely Roadmap: progress toward graduation, credits by category, and the four years from Explore to Graduation.',
    size: { width: 2880, height: 1356 },
  },
]

/**
 * Scene 5 (spec section 7): above the clouds, one feature at a time, pinned +=120% each.
 * The section overlaps Scene 4's last viewport (CSS), so the pin starts as Scene 4's ends.
 * Layers, back to front: cream sky with a gold horizon glow, the distant cloud sea (slow), the
 * screenshot, and front wisps (faster) over the screenshot's lower fifth.
 * Each feature, over one unit of the timeline: rises out of the clouds while the front wisps part
 * around it, holds, then drifts up and away as the wisps close again. The last one leaves into the
 * sunrise while Scene 7's copy of the same cloud photo is already in place behind it (SceneEnding).
 */
const PIN_PER_FEATURE = 120
const RISE_END = 0.38
const TEXT_AT = 0.16
const LEAVE_FROM = 0.72
const HYSTERESIS = 0.02
const SHOT_RISE_VH = 38
const SHOT_LEAVE_VH = 34
const TEXT_LEAVE_PX = 60
const LAYERS_IN = 0.3
/** Wisps part around the rising screenshot (left piece, right piece), in vw / vh. */
const PART = { lx: -5, rx: 7, y: 4 }
/** Slow drift across the whole scene: back clouds less than front ones (parallax). */
const DRIFT_VH = { back: -3, front: -7 }

function Wisps({ src, side }: { src: string | null; side: 'l' | 'r' }) {
  return (
    <div className={`s-feat__wisp s-feat__wisp--${side}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" width={2560} height={900} loading="lazy" decoding="async" /> : <div className="s-feat__wisp-ph" />}
    </div>
  )
}

export default function SceneFeatures({ assets }: { assets: AssetFlags }) {
  const section = useRef<HTMLElement>(null)

  useGSAP(() => {
    const el = section.current
    if (!el || !motionAllowed()) return
    const q = gsap.utils.selector(el)
    const stage = q('.s-feat__stage')[0] as HTMLElement
    const items = q('.s-feat__item') as HTMLElement[]
    const [wispL, wispR] = q('.s-feat__wisp') as HTMLElement[]
    const vh = (n: number) => () => (n * window.innerHeight) / 100
    const vw = (n: number) => () => (n * window.innerWidth) / 100

    const showStage = (self: ScrollTrigger) => gsap.set(stage, { autoAlpha: self.progress > 0 ? 1 : 0 })
    const layers = q('.s-feat__back, .s-feat__front, .s-feat__glow, .s-feat__asset')
    // The photo is already in exactly this place at Scene 4's last frame (RiseSea), so it starts fully in.
    const fadeIn = layers.filter(l => !l.classList.contains('s-feat__back--photo'))

    const texts = items.map(item => {
      const title = item.querySelector<HTMLElement>('.lp-h2')!
      const body = item.querySelector<HTMLElement>('.s-feat__body')!
      const reveal = lineReveal(title)
      const enter = gsap.fromTo(body, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 1.1, ease: EASE_ENTER, delay: 0.25, paused: true })
      let shown = false
      return {
        set(show: boolean) {
          if (show === shown) return
          shown = show
          if (show) { reveal.play(); enter.timeScale(1).play() } else { reveal.reverse(); enter.timeScale(1.6).reverse() }
        },
        revert: () => reveal.revert(),
      }
    })

    const tl = gsap.timeline({
      defaults: { ease: EASE_CROSSFADE },
      scrollTrigger: {
        trigger: el,
        start: 'top top',
        end: `+=${PIN_PER_FEATURE * items.length}%`,
        pin: stage,
        scrub: 1,
        invalidateOnRefresh: true,
        // The section overlaps Scene 4's last viewport: the stage stays hidden until this pin starts.
        onRefresh: showStage,
        onUpdate: showStage,
      },
      onUpdate() {
        const t = tl.time()
        texts.forEach((text, i) => {
          if (t >= i + TEXT_AT) text.set(true)
          else if (t < i + TEXT_AT - HYSTERESIS) text.set(false)
        })
      },
    })

    const rise = RISE_END
    const leave = 1 - LEAVE_FROM
    items.forEach((item, i) => {
      const shot = item.querySelector('.s-feat__shot')
      const text = item.querySelector('.s-feat__text')
      tl.fromTo(shot, { y: vh(SHOT_RISE_VH), opacity: 0 }, { y: 0, opacity: 1, duration: rise }, i)
      tl.to(wispL, { x: vw(PART.lx), y: vh(PART.y), duration: rise }, i)
      tl.to(wispR, { x: vw(PART.rx), y: vh(PART.y), duration: rise }, i)

      tl.to(shot, { y: vh(-SHOT_LEAVE_VH), opacity: 0, duration: leave }, i + LEAVE_FROM)
      tl.fromTo(text, { y: 0, opacity: 1 }, { y: -TEXT_LEAVE_PX, opacity: 0, duration: leave, immediateRender: false }, i + LEAVE_FROM)
      tl.to([wispL, wispR], { x: 0, y: 0, duration: leave }, i + LEAVE_FROM)
    })
    const end = items.length
    // In: the wisps (and the placeholder sea, without the photo) fade in over the first part of the pin.
    tl.fromTo(fadeIn, { opacity: 0 }, { opacity: 1, duration: LAYERS_IN }, 0)
    tl.fromTo(q('.s-feat__back'), { y: 0 }, { y: vh(DRIFT_VH.back), duration: end, ease: 'none' }, 0)
    tl.fromTo(q('.s-feat__front'), { y: 0 }, { y: vh(DRIFT_VH.front), duration: end, ease: 'none' }, 0)
    // The last feature leaves: these layers fade, uncovering Scene 7's identical cloud photo underneath.
    tl.to(layers, { opacity: 0, duration: leave }, end - leave)

    // Hidden until now (CSS), like Scene 3; the stage itself stays hidden until this pin starts.
    gsap.set(el, { visibility: 'visible' })
    return () => texts.forEach(t => t.revert())
  }, { scope: section })

  const placeholders = [
    !assets.cloudsBack && 'clouds-above-back.webp',
    !assets.cloudsFront && 'clouds-above-front.webp',
  ].filter(Boolean)

  return (
    <section ref={section} className="s-feat" data-scene="features" data-tone="light" aria-label="What myFuturely does">
      <div className="s-feat__stage">
        {/* The photo has its own horizon light; the glow is for the placeholder sea. */}
        {!assets.cloudsBack && <div className="s-feat__glow" aria-hidden="true" />}
        <div className={`s-feat__back${assets.cloudsBack ? ' s-feat__back--photo' : ''}`} aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {assets.cloudsBack ? <img src={LANDING_ASSETS.cloudsBack} alt="" width={2576} height={1718} loading="lazy" decoding="async" /> : <div className="s-feat__sea" />}
        </div>

        <div className="s-feat__items">
          {FEATURES.map(f => (
            <article key={f.title} className="s-feat__item">
              <div className="s-feat__text">
                <h2 className="lp-h2 s-feat__title" data-reveal>{f.title}</h2>
                <p className="lp-body-lg s-feat__body">{f.body}</p>
              </div>
              <figure className="s-feat__shot">
                {assets[f.shot] ? (
                  <Image
                    src={LANDING_ASSETS[f.shot]}
                    alt={f.alt}
                    width={f.size.width}
                    height={f.size.height}
                    sizes="(min-width: 768px) 50vw, 100vw"
                    quality={85}
                    className="s-feat__img"
                  />
                ) : (
                  <Placeholder file={LANDING_ASSETS[f.shot].replace('/assets/', '')} note="Real app screenshot, not captured yet" tone="light" className="s-feat__img" />
                )}
              </figure>
            </article>
          ))}
        </div>

        <div className="s-feat__front" aria-hidden="true">
          <Wisps src={assets.cloudsFront ? LANDING_ASSETS.cloudsFront : null} side="l" />
          <Wisps src={assets.cloudsFront ? LANDING_ASSETS.cloudsFront : null} side="r" />
        </div>
        {placeholders.length > 0 && (
          <p className="s-feat__asset" aria-hidden="true">{placeholders.join(' · ')} · placeholder clouds</p>
        )}
      </div>
    </section>
  )
}
