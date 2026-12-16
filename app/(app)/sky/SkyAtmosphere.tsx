'use client'

import { useEffect } from 'react'
import { applySky, currentSkyKey } from './photos'
import './atmosphere.css'

/**
 * Keeps the sky's per-photo colors on <html> current on every app page (atmosphere.css reads
 * --sky-atmo and --sky-page): the boot script in app/layout.tsx sets them before the first paint,
 * this follows a theme switch (Settings) and the time of day while a page stays open. Same
 * daypart and theme rule as Today's photo (photos.ts, currentSkyKey). Renders nothing.
 */
export default function SkyAtmosphere() {
  useEffect(() => {
    const show = () => applySky(currentSkyKey())
    show()
    const tick = window.setInterval(show, 60_000)
    const mo = new MutationObserver(show)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    document.addEventListener('visibilitychange', show)
    return () => { window.clearInterval(tick); mo.disconnect(); document.removeEventListener('visibilitychange', show) }
  }, [])
  return null
}
