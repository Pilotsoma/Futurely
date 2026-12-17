'use client'

import { useEffect } from 'react'
import { api } from '@/lib/api'
import { applyUiLook, localUiLook } from '@/lib/uiLook'

/**
 * When the app opens, apply the look saved to the account (Settings → Appearance), so a choice
 * made on one device or browser holds on every other. A choice made on this device before the
 * account kept it is saved up to the account once. Renders nothing.
 */
export default function UiLookSync() {
  useEffect(() => {
    let live = true
    api.authMe()
      .then(me => {
        if (!live) return
        const saved = me.uiLook === 'sky' || me.uiLook === 'classic' ? me.uiLook : null
        const here = localUiLook()
        if (saved) { if (saved !== here) applyUiLook(saved) }
        else if (here) api.saveUiLook(here).catch(() => {})
      })
      .catch(() => { /* offline or signed out: keep this device's look */ })
    return () => { live = false }
  }, [])
  return null
}
