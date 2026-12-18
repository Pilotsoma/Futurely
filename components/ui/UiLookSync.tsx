'use client'

import { useEffect } from 'react'
import { api } from '@/lib/api'
import { applyUiLook, localUiLook, saveUiLookToAccount, uiLookUnsaved } from '@/lib/uiLook'

/**
 * When the app opens, apply the signed-in student's look from their account (Settings → Appearance),
 * so a choice made on one device or browser holds on every other, and every student gets their own.
 *  - A choice this student made on this device that never reached their account (its save failed, or
 *    it predates the account keeping it) wins instead and is saved up; if that fails too, it is
 *    retried when the tab is next shown.
 *  - A look left on a shared browser by another student is ignored: this student gets their account's
 *    look, or the classic default if they never chose one.
 * Renders nothing.
 */
export default function UiLookSync() {
  useEffect(() => {
    let live = true
    let userId: number | null = null

    api.authMe()
      .then(me => {
        if (!live) return
        userId = me.id
        const saved = me.uiLook === 'sky' || me.uiLook === 'classic' ? me.uiLook : null
        const here = localUiLook(me.id)
        if (here && (uiLookUnsaved(me.id) || !saved)) {
          applyUiLook(here, me.id)
          void saveUiLookToAccount(here, me.id)
        } else {
          applyUiLook(saved ?? 'classic', me.id)
        }
      })
      .catch(() => { /* offline or signed out: keep this device's look */ })

    const onVisible = () => {
      if (document.hidden || userId === null || !uiLookUnsaved(userId)) return
      const here = localUiLook(userId)
      if (here) void saveUiLookToAccount(here, userId)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => { live = false; document.removeEventListener('visibilitychange', onVisible) }
  }, [])
  return null
}
