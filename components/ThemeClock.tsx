'use client'

import { useEffect } from 'react'
import { applyTheme, THEME_KEY } from '@/lib/theme'

/**
 * Keeps the 'auto' theme in step with the clock while the app is open:
 * switches to Navy at 5 PM and back to Light at 6 AM without a reload.
 * Also follows a theme change made in another tab.
 */
export default function ThemeClock() {
  useEffect(() => {
    const check = () => applyTheme()
    check()
    const t = setInterval(check, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    const onStorage = (e: StorageEvent) => { if (e.key === THEME_KEY) check() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('storage', onStorage)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return null
}
