'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { isWebAuthed, clearWebAuthed } from '../../lib/api'
import { onCrossTabLogout } from '../../lib/authState'
import { connectLiveSocket, MAX_BACKOFF_MS, AUTH_REJECTED_CODE } from '../../lib/liveSocket'

export default function ForcedLogoutWatcher() {
  const router = useRouter()
  const [show, setShow] = useState(false)
  const fired = useRef(false)

  function trigger() {
    if (fired.current) return
    fired.current = true
    setShow(true)
    setTimeout(() => {
      clearWebAuthed()
      localStorage.removeItem('ns_user')
      router.replace('/login')
    }, 2000)
  }

  // WebSocket — catches cross-device logout (FORCE_LOGOUT server event). In
  // production, connectLiveSocket() fetches a short-lived ticket and sends the
  // AUTH message on open automatically, so this client never holds or transmits
  // the raw token. Retries are capped at MAX_ATTEMPTS to avoid looping forever
  // against an unreachable server; a 4001 (auth rejected) backs off exponentially.
  useEffect(() => {
    const MAX_ATTEMPTS = 5
    let dead = false, attempts = 0, backoff = 3000
    let ws: WebSocket | null = null

    async function connect() {
      if (dead || attempts >= MAX_ATTEMPTS) return
      attempts++
      const sock = await connectLiveSocket()
      if (dead) { sock?.close(); return }
      if (!sock) return
      ws = sock
      // Reset the attempt cap and backoff only once the server accepts this socket (AUTH_OK), so an
      // endlessly refused socket still stops after MAX_ATTEMPTS.
      sock.addEventListener('message', ev => { if (String(ev.data).includes('"AUTH_OK"')) { attempts = 0; backoff = 3000 } })
      sock.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data as string) as { event: string }
          if (msg.event === 'FORCE_LOGOUT' && isWebAuthed()) trigger()
        } catch { /* ignore */ }
      }
      sock.onclose = (e) => {
        if (dead) return
        if (e.code === AUTH_REJECTED_CODE) backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
        else backoff = 3000
        setTimeout(() => { void connect() }, e.code === AUTH_REJECTED_CODE ? backoff : 3000)
      }
    }

    void connect()
    return () => { dead = true; ws?.close() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // BroadcastChannel — catches same-browser cross-tab logout
  useEffect(() => {
    return onCrossTabLogout(trigger)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!show) return null

  return (
    <div style={S.overlay}>
      <div style={S.card}>
        <div style={S.iconWrap}>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0110 0v4"/>
          </svg>
        </div>
        <p style={S.title}>You&apos;ve been logged out</p>
        <p style={S.sub}>Your account was signed out from another session. Redirecting you to login…</p>
        <div style={S.dots}>
          <span className="ai-dot" /><span className="ai-dot" /><span className="ai-dot" />
        </div>
      </div>
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  overlay:  { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', zIndex: 99999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card:     { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 20, padding: '36px 32px', maxWidth: 380, width: '100%', textAlign: 'center', boxShadow: 'var(--shadow-xl)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 },
  iconWrap: { width: 64, height: 64, borderRadius: 18, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.25)', color: '#EF4444', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  title:    { fontSize: 18, fontWeight: 800, color: 'var(--text)', margin: 0 },
  sub:      { fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.55, margin: 0 },
  dots:     { display: 'flex', gap: 6, alignItems: 'center', marginTop: 8 },
}
