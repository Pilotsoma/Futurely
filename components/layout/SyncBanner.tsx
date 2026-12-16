'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { CloseIcon7, PlugIcon7, WarnIcon7 } from '@/components/v7/icons'

export type BannerKind = 'fail' | 'down' | 'nc' | 'demo' | 'reconnect'

interface Props {
  kind: BannerKind
  /** "4:42 PM" style time of the last good sync, if known. */
  syncedAt: string | null
  /** "Home Access Center" or "PowerSchool". */
  systemName: string
  onResync: () => Promise<boolean>
  onRetry: () => Promise<void>
  onDismiss: () => void
}

/** The one banner slot under the nav: failed load, portal down, not connected, password rejected, test account. */
export default function SyncBanner({ kind, syncedAt, systemName, onResync, onRetry, onDismiss }: Props) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const devHidden = useDevNoBanner()

  async function run(fn: () => Promise<boolean | void>) {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      const ok = await fn()
      if (ok === false) setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (devHidden) return null

  if (kind === 'demo') {
    return (
      <div className="t7-bn" role="status">
        <WarnIcon7 />
        <span><b>Test account.</b> You are viewing sample data. Nothing here is a real student record, and no school portal is connected.</span>
      </div>
    )
  }

  if (kind === 'nc') {
    return (
      <div className="t7-bn info" role="status">
        <PlugIcon7 />
        <span><b>Connect your school account</b> to see grades, attendance and your schedule.</span>
        <Link href="/settings" className="t7-btn pri">Connect</Link>
      </div>
    )
  }

  // Background sync stopped because the portal rejected the saved password. Re-sync would only
  // fail again (and repeated failed logins can lock the district account), so send them to Settings.
  if (kind === 'reconnect') {
    return (
      <div className="t7-bn" role="status">
        <WarnIcon7 />
        <span><b>{systemName} didn&apos;t accept your saved password.</b> Reconnect your school account to keep your grades updating.</span>
        <Link href="/settings" className="t7-btn pri">Reconnect</Link>
        <button type="button" className="t7-x" onClick={onDismiss} aria-label="Dismiss"><CloseIcon7 /></button>
      </div>
    )
  }

  const fromSync = syncedAt ? `from the ${syncedAt} sync` : 'from your last sync'
  return (
    <div className="t7-bn" role="status">
      <WarnIcon7 />
      {kind === 'fail' ? (
        <span>
          <b>Some grades didn&apos;t load.</b> You are seeing grades {fromSync}.
          {failed ? ' Re-sync did not work. Try again in a minute.' : ''}
        </span>
      ) : (
        <span>
          <b>{systemName} is not responding.</b> Grades are {syncedAt ? `from ${syncedAt}` : 'from your last sync'} and will update when it is back.
          {failed ? ' Still not responding.' : ''}
        </span>
      )}
      <button
        type="button"
        className="t7-btn"
        disabled={busy}
        onClick={() => void run(kind === 'fail' ? onResync : async () => { await onRetry() })}
      >
        {busy ? 'Working' : kind === 'fail' ? 'Re-sync' : 'Try again'}
      </button>
      <button type="button" className="t7-x" onClick={onDismiss} aria-label="Dismiss"><CloseIcon7 /></button>
    </div>
  )
}

/**
 * Dev only: ?nobanner=1 hides this banner slot, to see a page as a student with no notices
 * does (the test account always has one). Kept for the tab; ?nobanner=0 shows it again.
 */
function useDevNoBanner(): boolean {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return
    try {
      const q = new URLSearchParams(window.location.search).get('nobanner')
      if (q === '1') sessionStorage.setItem('ns_nobanner', '1')
      else if (q === '0') sessionStorage.removeItem('ns_nobanner')
      setHidden(sessionStorage.getItem('ns_nobanner') === '1')
    } catch { /* storage blocked */ }
  }, [])
  return hidden
}
