'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { api, ApiError } from '@/lib/api'
import type { CanvasConnectionInfo } from '@/lib/api'

const DAY_MS = 86_400_000
/** How far ahead of expiry the student is told (matches the backend's notification). */
const WARN_DAYS = 3

/** The token has stopped working: a request was refused, or background sync found it revoked. */
const isExpired = (c: CanvasConnectionInfo) => c.tokenInvalid || c.syncError === 'TOKEN_REVOKED'

/** Milliseconds until the token expires, or null when unknown. */
function msLeft(c: CanvasConnectionInfo): number | null {
  if (!c.tokenExpiresAt) return null
  const t = new Date(c.tokenExpiresAt).getTime()
  return Number.isFinite(t) ? t - Date.now() : null
}

/** "today", "tomorrow" or "in 3 days". */
function whenText(ms: number): string {
  const days = Math.floor(ms / DAY_MS)
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`
}

/** "Later" hides a notice for the rest of the day, per token (expired and expiring apart). */
const snoozeKey = (c: CanvasConnectionInfo) =>
  `ns_canvas_expiry_snooze:${c.canvasInstanceUrl}:${isExpired(c) ? 'expired' : c.tokenExpiresAt ?? ''}`
function isSnoozed(c: CanvasConnectionInfo): boolean {
  try { return localStorage.getItem(snoozeKey(c)) === new Date().toDateString() } catch { return false }
}
function snooze(c: CanvasConnectionInfo): void {
  try { localStorage.setItem(snoozeKey(c), new Date().toDateString()) } catch { /* storage blocked */ }
}

/**
 * Canvas token notices. Never blocking: a small card in the corner the student can put off
 * ("Later", for the rest of the day). An expired token's card opens Settings → Canvas, where
 * the new token is pasted; an expiring one can also be renewed here in a dialog that closes.
 */

export default function CanvasTokenExpiredBanner() {
  const router = useRouter()
  const [expiredConnections, setExpiredConnections] = useState<CanvasConnectionInfo[]>([])
  // Tokens still working but expiring within WARN_DAYS, and the one being renewed early.
  const [expiringSoon, setExpiringSoon] = useState<CanvasConnectionInfo[]>([])
  const [renewing, setRenewing] = useState<CanvasConnectionInfo | null>(null)
  const [, setSnoozeTick] = useState(0)
  const [token, setToken] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const checkStatus = useCallback(async () => {
    try {
      const status = await api.canvasStatus()
      const expired = status.connections.filter(isExpired)
      setExpiredConnections(expired)
      setExpiringSoon(status.connections.filter(c => {
        if (isExpired(c)) return false
        const ms = msLeft(c)
        return ms !== null && ms > 0 && ms <= WARN_DAYS * DAY_MS
      }))
    } catch {
      // silently fail — don't interrupt the user
    }
  }, [])

  useEffect(() => {
    checkStatus()
    const interval = setInterval(checkStatus, 60_000)
    return () => clearInterval(interval)
  }, [checkStatus])

  // The token the renew dialog is for (only opened on purpose, from an "expires soon" card).
  const target = renewing

  // The dialog closes with Escape.
  useEffect(() => {
    if (!renewing) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !loading) { setRenewing(null); setError(null) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [renewing, loading])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!target || !token.trim()) return
    setLoading(true)
    setError(null)
    try {
      await api.canvasRefreshToken(target.canvasInstanceUrl, token.trim())
      setToken('')
      setRenewing(null)
      await checkStatus()
    } catch (err) {
      if (err instanceof ApiError) {
        setError(
          err.code === 'INVALID_TOKEN'
            ? 'That token is invalid. Please double-check and try again.'
            : err.message ?? 'Something went wrong. Please try again.'
        )
      } else {
        setError('Network error. Please check your connection and try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  if (!target) {
    const expired = expiredConnections.find(c => !isSnoozed(c))
    if (expired) {
      return (
        <div role="status" style={{
          position: 'fixed', right: 20, bottom: 20, zIndex: 9998, maxWidth: 360,
          background: 'var(--surface)', border: '1px solid var(--border)', borderLeft: '4px solid var(--error, #EF4444)',
          borderRadius: 12, padding: '14px 16px', boxShadow: 'var(--shadow-xl)',
          display: 'flex', flexDirection: 'column', gap: 10,
        }}>
          <div>
            <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>Canvas token expired</p>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Canvas stopped syncing{expiredConnections.length > 1 ? ` for ${expiredConnections.length} accounts` : ''}. Add a new token in Settings whenever you are ready.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button
              type="button" className="ns-btn-ghost" style={{ height: 34, padding: '0 12px', fontSize: 13 }}
              onClick={() => { expiredConnections.forEach(snooze); setSnoozeTick(t => t + 1) }}
            >Later</button>
            <button
              type="button" className="ns-btn-primary" style={{ height: 34, padding: '0 14px', fontSize: 13 }}
              onClick={() => { expiredConnections.forEach(snooze); setSnoozeTick(t => t + 1); router.push('/settings#canvas') }}
            >Add</button>
          </div>
        </div>
      )
    }
    const soon = expiringSoon.find(c => !isSnoozed(c))
    if (!soon) return null
    const ms = msLeft(soon) ?? 0
    return (
      <div role="status" style={{
        position: 'fixed', right: 20, bottom: 20, zIndex: 9998, maxWidth: 360,
        background: 'var(--surface)', border: '1px solid var(--border)', borderLeft: '4px solid var(--warning, #F59E0B)',
        borderRadius: 12, padding: '14px 16px', boxShadow: 'var(--shadow-xl)',
        display: 'flex', flexDirection: 'column', gap: 10,
      }}>
        <div>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>
            Canvas token {soon.tokenExpiryEstimated ? 'probably expires' : 'expires'} {whenText(ms)}
          </p>
          <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            Make a new one now so {soon.canvasInstanceUrl} keeps syncing.
            {soon.tokenExpiryEstimated ? ' Canvas did not report the exact date, so this assumes the 30-day maximum.' : ''}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button
            type="button" className="ns-btn-ghost" style={{ height: 34, padding: '0 12px', fontSize: 13 }}
            onClick={() => { snooze(soon); setSnoozeTick(t => t + 1) }}
          >Later</button>
          <button
            type="button" className="ns-btn-primary" style={{ height: 34, padding: '0 14px', fontSize: 13 }}
            onClick={() => { setError(null); setToken(''); setRenewing(soon) }}
          >Renew token</button>
        </div>
      </div>
    )
  }

  const earlyMs = msLeft(target)
  const close = () => { if (!loading) { setRenewing(null); setError(null) } }

  return (
    <div role="dialog" aria-modal="true" aria-label="Renew Canvas token" onClick={e => { if (e.target === e.currentTarget) close() }} style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0, 0, 0, 0.65)', backdropFilter: 'blur(4px)',
    }}>
      <div style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 16,
        padding: '36px 32px',
        maxWidth: 440,
        width: '90%',
        boxShadow: 'var(--shadow-xl)',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
      }}>
        {/* Icon + title */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            width: 42, height: 42, borderRadius: '50%',
            background: 'rgba(255, 80, 80, 0.12)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexShrink: 0,
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ff5050" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <line x1="12" y1="8" x2="12" y2="12"/>
              <line x1="12" y1="16" x2="12.01" y2="16"/>
            </svg>
          </div>
          <div>
            <p style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text)' }}>
              {`Canvas token expires ${earlyMs !== null ? whenText(earlyMs) : 'soon'}`}
            </p>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              {target.canvasInstanceUrl}
            </p>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Make a new Canvas access token and paste it below, so grades and assignments keep syncing without a gap.
        </p>

        {/* Instructions */}
        <div style={{
          fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6,
          background: 'var(--surface-2)', borderRadius: 8, padding: '10px 12px',
          border: '1px solid var(--border)',
        }}>
          Canvas → Profile → Settings → Approved Integrations → New Access Token
          <br />
          <span style={{ color: 'var(--text-muted)' }}>Set the expiry to <strong style={{ color: 'var(--text-secondary)' }}>30 days</strong> (the most Canvas allows)</span>
        </div>

        <form onSubmit={e => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input
            type="password"
            className="ns-input"
            placeholder="Paste new Canvas access token…"
            value={token}
            onChange={e => { setToken(e.target.value); setError(null) }}
            disabled={loading}
            autoFocus
            style={{ fontSize: 13 }}
          />
          {error && (
            <p style={{ margin: 0, fontSize: 12, color: 'var(--error)' }}>{error}</p>
          )}
          <button
            type="submit"
            className="ns-btn-primary"
            style={{ height: 42, opacity: loading || !token.trim() ? 0.5 : 1 }}
            disabled={loading || !token.trim()}
          >
            {loading ? 'Verifying…' : 'Update Token'}
          </button>
          <button type="button" className="ns-btn-ghost" style={{ height: 36 }} onClick={close} disabled={loading}>
            Not now
          </button>
        </form>

      </div>
    </div>
  )
}
