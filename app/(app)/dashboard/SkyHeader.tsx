'use client'

import { useEffect, useLayoutEffect, useRef } from 'react'
import { applyDaypart } from '@/app/_landing/daypart'

/**
 * The strip of sky behind Today's header: the sign-up page's cloud photo
 * (/assets/clouds-above-back.webp), built the same way as its art panel (app/login/login.css):
 * a still sky that pushes in very slowly and a cloud sea, masked to below the horizon, that drifts.
 * It runs up behind the nav and fades into the page. The light follows the time of day
 * (data-lp-daypart on <html>, from daypart.ts) and the theme (Navy gets a night sky).
 * Styles: today.css (td-sky). Decorative only.
 */
export default function SkyHeader() {
  const ref = useRef<HTMLDivElement>(null)

  // Reach up behind the nav (and any banner under it), and down past the header.
  useLayoutEffect(() => {
    applyDaypart()
    const el = ref.current
    const root = el?.parentElement
    const shell = el?.closest<HTMLElement>('.ns-scale-shell')
    if (!el || !root) return
    const place = () => {
      // The app shell is zoomed on wide screens (globals.css, --ui-zoom): page pixels to CSS pixels.
      const zoom = shell ? parseFloat(getComputedStyle(shell).getPropertyValue('--ui-zoom')) || 1 : 1
      const rootTop = root.getBoundingClientRect().top
      el.style.setProperty('--td-pull', `${Math.max(0, Math.round((rootTop + window.scrollY) / zoom))}px`)
      // The header's bottom, so the sky always reaches past it (today.css, --td-head).
      const head = root.querySelector('.td-hello, .td-hello-sk')
      if (head) el.style.setProperty('--td-head', `${Math.round((head.getBoundingClientRect().bottom - rootTop) / zoom)}px`)
    }
    place()
    const ro = new ResizeObserver(place)
    if (shell) ro.observe(shell)
    window.addEventListener('resize', place)
    return () => { ro.disconnect(); window.removeEventListener('resize', place) }
  }, [])

  // Hold still while the tab is hidden.
  useEffect(() => {
    const onVis = () => ref.current?.toggleAttribute('data-paused', document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  return (
    <div className="td-sky" ref={ref} aria-hidden="true">
      <div className="td-sky-scene">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="td-sky-img" src="/assets/clouds-above-back.webp" alt="" width={2576} height={1718} />
        <div className="td-sky-sea">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="td-sky-img" src="/assets/clouds-above-back.webp" alt="" width={2576} height={1718} />
        </div>
      </div>
      <div className="td-sky-light" />
      <div className="td-sky-scrim" />
    </div>
  )
}
