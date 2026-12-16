'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { applyDaypart } from '@/app/_landing/daypart'
import { SKY_BASE, SKY_PHONE, SKY_PHONE_SIZES, SKY_PHONE_WIDTHS, SKY_PHOTOS, SKY_SEA_TOP, SKY_SIZES, applySky, currentSkyKey, skySrcSet, type SkyKey } from './photos'
import './sky.css'

type Props = {
  /** full: Today's tall strip. compact: a short strip behind a page header (Classes; later Plan, My Future). */
  variant?: 'full' | 'compact'
  /**
   * Where the sky must have faded out by, as a selector inside the parent (compact: the element
   * that follows the header, e.g. the tab row). Full: the header the sky must reach past.
   */
  until?: string
}

/** One photo in the strip. `t` keeps its drift in step with the others (sky.css, --td-sky-t). */
type Layer = { k: SkyKey; id: number; t: string }

const FADE_MS = 2000

/**
 * The strip of sky behind a page header: a real photo for the time of day and theme (photos.ts:
 * dawn and day in the light theme, dusk and night in Navy), built like the sign-up page's art panel (app/login/login.css): a still sky
 * that pushes in very slowly and a cloud sea, masked to below the horizon, that drifts.
 * It runs up behind the nav and fades into the page. When the time of day (or the theme)
 * changes while the page is open, the next photo crossfades in over 2s.
 * The boot script in app/layout.tsx picks the first photo and preloads it; the header and nav
 * text color follows the photo (data-sky-tone on <html>). The drift pauses off-screen.
 * Styles: sky.css (td-sky). Decorative only.
 *
 * Use it as the first child of the page's root element; the root becomes the positioning
 * context and its other children sit above the sky (sky.css). Compact:
 *   <SkyHeader variant="compact" until=".cl-tabr" />
 */
export default function SkyHeader({ variant = 'full', until = '.td-hello, .td-hello-sk' }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const compact = variant === 'compact'
  // Empty on the server (it can't know the time of day); filled before the first client paint.
  const [layers, setLayers] = useState<Layer[]>([])
  const seq = useRef(0)

  // Reach up behind the nav (and any banner under it), and down past the header.
  useLayoutEffect(() => {
    applyDaypart()
    const el = ref.current
    const root = el?.parentElement
    const shell = el?.closest<HTMLElement>('.ns-scale-shell')
    if (!el || !root) return
    // Continue the drift where it was, so a remount (each Classes tab) doesn't restart it.
    el.style.setProperty('--td-sky-t', `${(-performance.now() / 1000).toFixed(2)}s`)
    const place = () => {
      // The app shell is zoomed on wide screens (globals.css, --ui-zoom): page pixels to CSS pixels.
      const zoom = shell ? parseFloat(getComputedStyle(shell).getPropertyValue('--ui-zoom')) || 1 : 1
      const box = root.getBoundingClientRect()
      el.style.setProperty('--td-pull', `${Math.max(0, Math.round((box.top + window.scrollY) / zoom))}px`)
      // The nav's bottom, from the top of the page: the horizon is placed from this alone
      // (sky.css, --hz), so a banner under the nav (test account, sync notices) doesn't move it.
      const navw = shell?.querySelector<HTMLElement>(':scope > .t7-navw')
      if (navw) {
        const app = navw.parentElement!.getBoundingClientRect()
        el.style.setProperty('--td-nav', `${Math.round((app.top + window.scrollY + navw.getBoundingClientRect().height) / zoom)}px`)
      }
      // The header's bottom (full) or where the sky must be gone (compact): sky.css, --td-head.
      const head = root.querySelector(until)
      if (head) el.style.setProperty('--td-head', `${Math.round((head.getBoundingClientRect()[compact ? 'top' : 'bottom'] - box.top) / zoom)}px`)
      if (compact) {
        // Edge to edge, out of the page's side padding.
        const sb = shell?.getBoundingClientRect()
        el.style.setProperty('--td-sky-x', `${Math.round((box.left - (sb?.left ?? 0)) / zoom)}px`)
        el.style.setProperty('--td-sky-w', `${Math.round((sb?.width ?? document.documentElement.clientWidth) / zoom)}px`)
      }
    }
    place()
    const ro = new ResizeObserver(place)
    if (shell) ro.observe(shell)
    // The header's height can change after load (a subtitle arriving, wrapping on resize).
    const head = root.querySelector(until)?.previousElementSibling
    if (head) ro.observe(head)
    window.addEventListener('resize', place)
    return () => { ro.disconnect(); window.removeEventListener('resize', place) }
  }, [compact, until])

  // The photo: now, then whenever the time of day or the theme changes. A new photo goes on top
  // and fades in (sky.css, td-sky-x); the one under it is dropped once it is covered.
  useLayoutEffect(() => {
    const show = () => {
      const k = currentSkyKey()
      applySky(k)
      setLayers(ls => {
        if (ls.length && ls[ls.length - 1].k === k) return ls
        const t = `${(-performance.now() / 1000).toFixed(2)}s`
        return [...ls.slice(-1), { k, id: ++seq.current, t }]
      })
    }
    show()
    const tick = window.setInterval(show, 30_000)
    const mo = new MutationObserver(show)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    document.addEventListener('visibilitychange', show)
    return () => { window.clearInterval(tick); mo.disconnect(); document.removeEventListener('visibilitychange', show) }
  }, [])

  useEffect(() => {
    if (layers.length < 2) return
    const done = window.setTimeout(() => setLayers(ls => ls.slice(-1)), FADE_MS + 100)
    return () => window.clearTimeout(done)
  }, [layers])

  // Hold still while the tab is hidden or the strip is scrolled out of view.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let offscreen = false
    const set = () => el.toggleAttribute('data-paused', document.hidden || offscreen)
    const io = new IntersectionObserver(([e]) => { offscreen = !e.isIntersecting; set() })
    io.observe(el)
    set()
    document.addEventListener('visibilitychange', set)
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', set) }
  }, [])

  return (
    <div className={compact ? 'td-sky compact' : 'td-sky'} ref={ref} aria-hidden="true">
      <div className="td-sky-scene">
        {layers.map((l, i) => {
          const p = SKY_PHOTOS[l.k]
          const style = {
            '--ph-hz': p.horizon,
            // The horizon's height in the sea file, which starts SKY_SEA_TOP above it.
            '--ph-shz': SKY_SEA_TOP / (1 - p.horizon + SKY_SEA_TOP),
            '--ph-fx': p.focusX,
            '--ph-dim0': p.dim[0],
            '--ph-dim1': p.dim[1],
            '--td-sky-t': l.t,
          } as React.CSSProperties
          return (
            <div key={l.id} className={i > 0 ? 'td-sky-ph in' : 'td-sky-ph'} data-sky={l.k} style={style}>
              <picture>
                <source media={SKY_PHONE} type="image/avif" srcSet={skySrcSet(l.k, '', 'avif', SKY_PHONE_WIDTHS)} sizes={SKY_PHONE_SIZES} />
                <source media={SKY_PHONE} type="image/webp" srcSet={skySrcSet(l.k, '', 'webp', SKY_PHONE_WIDTHS)} sizes={SKY_PHONE_SIZES} />
                <source type="image/avif" srcSet={skySrcSet(l.k, '', 'avif')} sizes={SKY_SIZES} />
                <source type="image/webp" srcSet={skySrcSet(l.k, '', 'webp')} sizes={SKY_SIZES} />
                <img className="td-sky-img" src={`${SKY_BASE}/${l.k}.jpg`} alt="" width={3200} height={2135} decoding="async" fetchPriority="high" />
              </picture>
              <div className="td-sky-sea">
                <div className="td-sky-sea-y">
                  <picture>
                    <source media={SKY_PHONE} type="image/avif" srcSet={skySrcSet(l.k, '-sea', 'avif', SKY_PHONE_WIDTHS)} sizes={SKY_PHONE_SIZES} />
                    <source media={SKY_PHONE} type="image/webp" srcSet={skySrcSet(l.k, '-sea', 'webp', SKY_PHONE_WIDTHS)} sizes={SKY_PHONE_SIZES} />
                    <source type="image/avif" srcSet={skySrcSet(l.k, '-sea', 'avif')} sizes={SKY_SIZES} />
                    <source type="image/webp" srcSet={skySrcSet(l.k, '-sea', 'webp')} sizes={SKY_SIZES} />
                    <img className="td-sky-img sea" src={`${SKY_BASE}/${l.k}-sea-1800.webp`} alt="" decoding="async" fetchPriority="high" />
                  </picture>
                </div>
              </div>
              {/* Dusk and night: the whole photo a little darker (photos.ts, dim). */}
              <div className="td-sky-dim" />
            </div>
          )
        })}
      </div>
      {/* Into the page's color: a still layer over the photo, cheaper than masking the moving strip. */}
      <div className="td-sky-fade" />
    </div>
  )
}
