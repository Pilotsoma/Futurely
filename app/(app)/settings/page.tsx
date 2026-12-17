'use client'

import React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import './settings.css'
import { api, type StudentData, type CanvasStatus, type GoogleCalendarStatus } from '../../../lib/api'
import { clearWebAuth } from '../../../lib/authState'
import { SORTED_ISD_LIST, isCollegeIsd } from '../../../lib/isds'
import { CHANGELOG, CURRENT_VERSION } from '../../../lib/changelog'
import { setReducedMotionEnabled, usePerformanceMode } from '../../../lib/performanceMode'
import { setUiLook, useUiLook } from '../../../lib/uiLook'
import { ChevIcon7 } from '../../../components/v7/icons'
import { Section, Row, Switch } from './parts'
import { useAiEnabled, useIsSchoolSite } from '../../../components/providers/SiteModeProvider'
import { applyTheme, readThemePref, THEME_KEY, type ThemePref } from '../../../lib/theme'

type SystemType = 'HAC' | 'PowerSchool'
interface PortalStatus { connected: boolean; systemType: string | null; districtUrl: string | null; sessionExpiresIn: number; lastSynced: string | null }
type Isd = (typeof SORTED_ISD_LIST)[0]

// The default grade colours for each look: the same as --gc-* in globals.css (light theme).
// Both looks: green, blue, amber, orange, red.
const CLASSIC_GRADE_COLORS = { A: '#10B981', B: '#2979FF', C: '#F59E0B', D: '#F97316', F: '#EF4444' }
const SKY_GRADE_COLORS = CLASSIC_GRADE_COLORS
const SUPPORT_EMAIL = 'support@myfuturely.ai'
const FUTURE_PLANS = ['Four-year college', 'Community college', 'Trade or technical school', 'Work', 'Military', 'Not sure yet']
// Older stored values can be enum-style ("COLLEGE"); show them as words, keep the stored value.
const planLabel = (v: string) => v === v.toUpperCase() ? v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ') : v

// `ai` and `integration` sections are left out on the school site (myfuturely.app),
// which has no AI features and connects to no school portal or Canvas.
const SECTIONS: { id: string; label: string; dev?: boolean; ai?: boolean; integration?: boolean }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'academic', label: 'Academic info' },
  { id: 'portal', label: 'School portal', integration: true },
  { id: 'canvas', label: 'Canvas', integration: true },
  { id: 'google-calendar', label: 'Google Calendar', integration: true },
  { id: 'appearance', label: 'Appearance' },
  { id: 'checkins', label: 'AI check-ins', dev: true, ai: true },
  { id: 'support', label: 'Support' },
  { id: 'changelog', label: 'Changelog' },
  { id: 'dev', label: 'Developer', dev: true },
  { id: 'danger', label: 'Danger zone' },
]

const GCAL_REASON_MESSAGES: Record<string, string> = {
  no_refresh_token: 'Google did not grant ongoing access. Remove myFuturely at myaccount.google.com/permissions and connect again.',
  missing_scope: 'Please allow access to both Google Calendar and Google Tasks to connect.',
  not_configured: 'Google Calendar is not configured. Contact support.',
  token_exchange_failed: 'Could not complete the connection. Please try again.',
  invalid_callback: 'The connection was interrupted. Please try again.',
  invalid_state: 'The connection was interrupted. Please try again.',
  missing_nonce: 'The connection was interrupted. Please try again.',
  nonce_mismatch: 'The connection was interrupted. Please try again.',
  user_mismatch: 'Your Google account does not match the one on file. Try disconnecting first.',
  unexpected: 'An unexpected error occurred. Please try again.',
}

function parseHacName(raw: string | null | undefined): string {
  if (!raw) return ''
  const cap = (s: string) => s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : ''
  if (raw.includes(',')) {
    const [rawLast, rawRest = ''] = raw.split(',')
    const first = cap(rawRest.trim().split(' ')[0])
    const last = cap(rawLast.trim())
    return `${first} ${last}`.trim()
  }
  return raw
}

const ORD: Record<number, string> = { 9: '9th', 10: '10th', 11: '11th', 12: '12th' }

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** "today at 4:42 PM" or "on Dec 1 at 4:42 PM". */
function whenPhrase(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return sameDay(d, new Date()) ? `today at ${time}` : `on ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${time}`
}

function formatRelativeTime(isoString: string | null): string {
  if (!isoString) return 'Never'
  const diffMs = Date.now() - new Date(isoString).getTime()
  const diffMin = Math.floor(diffMs / 60000)
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  return `${Math.floor(diffHr / 24)}d ago`
}

const ChevDown = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
)

// ── Delete account ───────────────────────────────────────────────────────────

function DeleteAccountModal({ onClose, hasPassword }: { onClose: () => void; hasPassword: boolean }) {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    function onKeyDown(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown); opener?.focus?.() }
  }, [onClose])

  async function handleDelete() {
    if (confirm !== 'DELETE') { setError('Type DELETE to confirm'); return }
    if (hasPassword && !password) { setError('Password required'); return }
    setLoading(true); setError(null)
    try {
      await api.deleteAccount(hasPassword ? password : undefined)
      clearWebAuth()
      localStorage.removeItem('ns_user')
      router.push('/login')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete account')
      setLoading(false)
    }
  }

  return (
    <div className="st-scrim">
      <div className="st-modal" role="dialog" aria-modal="true" aria-labelledby="st-del-title">
        <h2 id="st-del-title">Delete account</h2>
        <p>This permanently deletes your account, posts, grades, and all data. There is no undo. The only way back is to create a new account.</p>
        <form className="st-form" onSubmit={e => { e.preventDefault(); void handleDelete() }}>
          {hasPassword && (
            <label className="t7-fd">
              <span>Current password</span>
              <input type="password" className="t7-in" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" autoFocus />
            </label>
          )}
          <label className="t7-fd">
            <span>Type DELETE to confirm</span>
            <input type="text" className="t7-in" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="DELETE" autoComplete="off" autoFocus={!hasPassword} />
          </label>
          {error && <p className="st-bad" role="alert">{error}</p>}
          <div className="st-btns">
            <button type="button" className="t7-btn" onClick={onClose} disabled={loading}>Cancel</button>
            <button type="submit" className="t7-btn st-solid" disabled={loading}>{loading ? 'Deleting' : 'Delete forever'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function SettingsPage() {
  const router = useRouter()
  const reduced = usePerformanceMode()
  const [theme, setTheme]                   = useState<ThemePref>('auto')
  const [reduceMotion, setReduceMotion]     = useState(false)

  const uiLook = useUiLook()
  const defaultGradeColors: Record<string, string> = uiLook === 'sky' ? SKY_GRADE_COLORS : CLASSIC_GRADE_COLORS
  // The student's own colours (ns_grade_colors_v2), or null for the look's defaults.
  const [customGradeColors, setCustomGradeColors] = useState<Record<string, string> | null>(null)
  const gradeColors = customGradeColors ?? defaultGradeColors
  const [data, setData]                     = useState<StudentData | null>(null)
  const [portalStatus, setPortalStatus]     = useState<PortalStatus | null>(null)
  const [portalLoading, setPortalLoading]   = useState(true)
  const [portalSystem, setPortalSystem]     = useState<SystemType>('HAC')
  const [portalUrl, setPortalUrl]           = useState('')
  const [portalUsername, setPortalUsername] = useState('')
  const [portalPassword, setPortalPassword] = useState('')
  const [portalConnecting, setPortalConnecting] = useState(false)
  const [portalError, setPortalError]       = useState<string | null>(null)
  const [portalIsdSearch, setPortalIsdSearch]   = useState('')
  const [portalIsdOpen, setPortalIsdOpen]       = useState(false)
  const [portalSelectedIsd, setPortalSelectedIsd] = useState<Isd | null>(null)
  const [portalCustomUrl, setPortalCustomUrl]   = useState(false)
  const portalIsdRef = useRef<HTMLDivElement>(null)
  const [syncing, setSyncing]             = useState(false)
  const [syncMsg, setSyncMsg]             = useState<string | null>(null)

  // Editable academic fields
  const [satScore, setSatScore]         = useState('')
  const [actScore, setActScore]         = useState('')
  const [futurePlan, setFuturePlan]     = useState('')
  const [saving, setSaving]             = useState(false)
  const [saveMsg, setSaveMsg]           = useState<string | null>(null)
  const [dirty, setDirty]               = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [avatarUrl, setAvatarUrl]             = useState('')
  const [meError, setMeError]                 = useState(false)

  // Canvas state
  const [canvasStatus, setCanvasStatus]       = useState<CanvasStatus | null>(null)
  const [canvasChecked, setCanvasChecked]     = useState(false)
  const [canvasLoading, setCanvasLoading]     = useState(false)
  const [showCanvasForm, setShowCanvasForm]   = useState(false)
  // An expired Canvas token being replaced: which connection, and the pasted token.
  const [renewFor, setRenewFor]               = useState<string | null>(null)
  const [renewToken, setRenewToken]           = useState('')
  const [canvasUrl, setCanvasUrl]             = useState('')
  const [canvasToken, setCanvasToken]         = useState('')
  const [canvasError, setCanvasError]         = useState<string | null>(null)
  const [districtSearch, setDistrictSearch]   = useState('')
  const [districtOpen, setDistrictOpen]       = useState(false)
  const [selectedDistrict, setSelectedDistrict] = useState<string | null>(null)
  const districtRef = useRef<HTMLDivElement>(null)
  const [avatarSaving, setAvatarSaving]       = useState(false)
  const [avatarMsg, setAvatarMsg]             = useState<string | null>(null)
  const [showAllChangelog, setShowAllChangelog] = useState(false)
  const [hideGpa, setHideGpa]                 = useState(false)

  // Google Calendar state
  const [gcalStatus, setGcalStatus]           = useState<GoogleCalendarStatus | null>(null)
  const [gcalChecked, setGcalChecked]         = useState(false)
  const [gcalSyncing, setGcalSyncing]         = useState(false)
  const [gcalError, setGcalError]             = useState<string | null>(null)
  const [gcalToast, setGcalToast]             = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null)
  const [gcalDisconnecting, setGcalDisconnecting] = useState(false)
  const [gcalConfirmDisconnect, setGcalConfirmDisconnect] = useState(false)
  const [idleLogoutEnabled, setIdleLogoutEnabled] = useState(true)
  const [devStats, setDevStats]               = useState<{ totalUsers: number; activeUsers: number; liveUsers: number } | null>(null)
  const [devStatsLoading, setDevStatsLoading] = useState(false)
  const [active, setActive]                   = useState('profile')
  const lockUntil = useRef(0)

  const isDev = data?.role === 'DEV' || data?.role === 'ADMIN'
  const aiEnabled = useAiEnabled()
  const schoolSite = useIsSchoolSite()
  const sections = useMemo(
    () => SECTIONS.filter(s => (!s.dev || isDev) && (!s.ai || aiEnabled) && (!s.integration || !schoolSite)),
    [isDev, aiEnabled, schoolSite],
  )
  const sectionKey = sections.map(s => s.id).join(',')

  async function handleSaveAvatar() {
    setAvatarSaving(true); setAvatarMsg(null)
    try {
      await api.updateAvatarUrl(avatarUrl.trim() || null)
      setAvatarMsg('Saved')
    } catch {
      setAvatarMsg('Failed to save')
    } finally {
      setAvatarSaving(false)
      setTimeout(() => setAvatarMsg(null), 2000)
    }
  }

  useEffect(() => {
    setTheme(readThemePref())
    setHideGpa(localStorage.getItem('ns_hide_gpa') === '1')
    setReduceMotion(localStorage.getItem('rm') === '1')
    setIdleLogoutEnabled(localStorage.getItem('ns_idle_logout_enabled') !== '0')
    try {
      const saved = localStorage.getItem('ns_grade_colors_v2')
      if (saved) {
        const colors = JSON.parse(saved) as Record<string, string>
        setCustomGradeColors(colors)
        applyGradeColors(colors)
      }
    } catch {}
  }, [])

  function applyGradeColors(colors: Record<string, string>) {
    const root = document.documentElement
    root.style.setProperty('--gc-a', colors.A)
    root.style.setProperty('--gc-b', colors.B)
    root.style.setProperty('--gc-c', colors.C)
    root.style.setProperty('--gc-d', colors.D)
    root.style.setProperty('--gc-f', colors.F)
  }

  function handleGradeColorChange(grade: string, color: string) {
    const next = { ...gradeColors, [grade]: color }
    setCustomGradeColors(next)
    localStorage.setItem('ns_grade_colors_v2', JSON.stringify(next))
    applyGradeColors(next)
  }

  function handleResetGradeColors() {
    setCustomGradeColors(null)
    localStorage.removeItem('ns_grade_colors_v2')
    // Drop the inline colours so globals.css's defaults apply, which differ by theme (light and Navy).
    const root = document.documentElement
    for (const g of ['a', 'b', 'c', 'd', 'f']) root.style.removeProperty(`--gc-${g}`)
  }

  function chooseTheme(next: ThemePref) {
    setTheme(next)
    localStorage.setItem(THEME_KEY, next)
    applyTheme(next)
  }

  const isDefaultGradeColors = Object.entries(gradeColors).every(
    ([g, c]) => c === defaultGradeColors[g]
  )

  function loadMeData() {
    setMeError(false)
    api.me().then(d => {
      setData(d)
      setSatScore(d.profile?.satScore?.toString() ?? '')
      setActScore(d.profile?.actScore?.toString() ?? '')
      setFuturePlan(d.profile?.futureDecision ?? '')
      if (d.role === 'DEV' || d.role === 'ADMIN') {
        setDevStatsLoading(true)
        api.adminStats().then(setDevStats).catch(() => null).finally(() => setDevStatsLoading(false))
      }
    }).catch(() => setMeError(true))
  }

  useEffect(() => {
    loadMeData()
    // The school site has no school portal or Canvas section, so it never asks for their status.
    if (schoolSite) {
      setPortalLoading(false)
      return
    }
    api.portalStatus().then(status => {
      setPortalStatus(status)
      if (!status.connected) {
        const saved = localStorage.getItem('ns_hac_url')
        if (saved) setPortalUrl(saved)
      }
      setPortalLoading(false)
    }).catch(() => setPortalLoading(false))
    api.canvasStatus().then(setCanvasStatus).catch(() => null).finally(() => setCanvasChecked(true))
    api.googleCalendarStatus().then(setGcalStatus).catch(() => null).finally(() => setGcalChecked(true))
  }, [schoolSite])

  // Strip ?google_calendar=...&reason=... after OAuth redirect and show a one-time banner.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const result = params.get('google_calendar')
    if (!result) return
    const reason = params.get('reason') ?? ''
    params.delete('google_calendar')
    params.delete('reason')
    const rest = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`)
    if (result === 'connected') {
      setGcalToast({ msg: 'Google Calendar connected.', kind: 'ok' })
      api.googleCalendarStatus().then(setGcalStatus).catch(() => null)
    } else if (result === 'denied') {
      setGcalToast({ msg: 'Google Calendar was not connected.', kind: 'err' })
    } else {
      const msg = GCAL_REASON_MESSAGES[reason] ?? 'Could not connect Google Calendar. Please try again.'
      setGcalToast({ msg, kind: 'err' })
    }
    const t = setTimeout(() => setGcalToast(null), 8000)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (districtRef.current && !districtRef.current.contains(e.target as Node)) {
        setDistrictOpen(false)
      }
      if (portalIsdRef.current && !portalIsdRef.current.contains(e.target as Node)) {
        setPortalIsdOpen(false)
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  // Index: highlight the section nearest the top while scrolling.
  useEffect(() => {
    const ids = sectionKey.split(',')
    let raf = 0
    function compute() {
      raf = 0
      if (performance.now() < lockUntil.current) return
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      let cur = ids[0]
      if (atBottom) cur = ids[ids.length - 1]
      else for (const id of ids) {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= 150) cur = id
      }
      setActive(cur)
    }
    function onScroll() { if (!raf) raf = requestAnimationFrame(compute) }
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    compute()
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [sectionKey])

  // Land on a section when the URL carries one, for example /settings#canvas.
  useEffect(() => {
    const id = window.location.hash.slice(1)
    if (!id) return
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 200)
    return () => clearTimeout(t)
  }, [])

  const goTo = useCallback((id: string, e: React.MouseEvent) => {
    e.preventDefault()
    const el = document.getElementById(id)
    if (!el) return
    setActive(id)
    lockUntil.current = performance.now() + 800
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
    window.history.replaceState(null, '', `#${id}`)
  }, [reduced])

  function closeCanvasForm() {
    setShowCanvasForm(false); setCanvasUrl(''); setCanvasToken('')
    setCanvasError(null); setSelectedDistrict(null)
    setDistrictSearch(''); setDistrictOpen(false)
  }

  async function handleCanvasConnect(e: React.FormEvent) {
    e.preventDefault()
    setCanvasLoading(true); setCanvasError(null)
    try {
      await api.canvasConnect(canvasUrl.trim(), canvasToken.trim())
      await api.canvasSync()
      const fresh = await api.canvasStatus()
      setCanvasStatus(fresh)
      closeCanvasForm()
    } catch (err) {
      setCanvasError(err instanceof Error ? err.message : 'Failed to connect Canvas')
    } finally { setCanvasLoading(false) }
  }

  async function handleCanvasRenew(e: React.FormEvent) {
    e.preventDefault()
    if (!renewFor || !renewToken.trim()) return
    setCanvasLoading(true); setCanvasError(null)
    try {
      await api.canvasRefreshToken(renewFor, renewToken.trim())
      await api.canvasSync().catch(() => null)
      setCanvasStatus(await api.canvasStatus())
      setRenewFor(null); setRenewToken('')
    } catch (err) {
      setCanvasError(err instanceof Error ? err.message : 'That token did not work. Check it and try again.')
    } finally { setCanvasLoading(false) }
  }

  async function handleCanvasSync() {
    setCanvasLoading(true); setCanvasError(null)
    try {
      await api.canvasSync()
      const fresh = await api.canvasStatus()
      setCanvasStatus(fresh)
    } catch (err) {
      setCanvasError(err instanceof Error ? err.message : 'Sync failed')
    } finally { setCanvasLoading(false) }
  }

  // ── Google Calendar handlers ───────────────────────────────────────────────

  function handleGcalConnect() {
    window.location.href = '/api/auth/oauth/google-calendar'
  }

  async function handleGcalSync() {
    setGcalSyncing(true); setGcalError(null)
    try {
      await api.googleCalendarSync()
      const fresh = await api.googleCalendarStatus()
      setGcalStatus(fresh)
      setGcalToast({ msg: 'Synced successfully.', kind: 'ok' })
      setTimeout(() => setGcalToast(null), 4000)
    } catch (err) {
      const e = err instanceof Error ? err : new Error('Sync failed')
      const isRevoked = (err as { code?: string }).code === 'TOKEN_REVOKED'
      if (isRevoked) {
        const fresh = await api.googleCalendarStatus().catch(() => null)
        if (fresh) setGcalStatus(fresh)
        setGcalError('Your Google account access was revoked. Please reconnect.')
      } else {
        setGcalError(e.message)
      }
    } finally { setGcalSyncing(false) }
  }

  async function handleGcalDisconnect() {
    setGcalDisconnecting(true); setGcalError(null); setGcalConfirmDisconnect(false)
    try {
      await api.googleCalendarDisconnect()
      setGcalStatus({ connected: false, googleAccountEmail: null, lastSynced: null, syncStatus: null, syncError: null, tokenInvalid: false })
    } catch (err) {
      setGcalError(err instanceof Error ? err.message : 'Failed to disconnect')
    } finally { setGcalDisconnecting(false) }
  }

  async function handleCanvasDisconnect(instanceUrl?: string) {
    setCanvasLoading(true); setCanvasError(null)
    try {
      await api.canvasDisconnect(instanceUrl)
      const fresh = await api.canvasStatus()
      setCanvasStatus(fresh)
    } catch (err) {
      setCanvasError(err instanceof Error ? err.message : 'Failed to disconnect')
    } finally { setCanvasLoading(false) }
  }

  function handleLogout() {
    api.logout().catch(() => null)
    clearWebAuth()
    localStorage.removeItem('ns_user')
    router.push('/login')
  }

  const isPortalClasslink = !!(portalSelectedIsd?.classlinkId && !portalSelectedIsd?.hacUrl)

  async function handleConnect() {
    if (!portalUsername || !portalPassword) { setPortalError('Please enter your username and password.'); return }
    const needsUrl = !isPortalClasslink && (portalCustomUrl || !portalSelectedIsd)
    if (needsUrl && !portalUrl) { setPortalError('Please select your school district or enter a portal URL.'); return }
    if (!isPortalClasslink && !portalCustomUrl && !portalSelectedIsd) { setPortalError('Please select your school district.'); return }
    setPortalConnecting(true); setPortalError(null)
    try {
      if (isPortalClasslink && portalSelectedIsd?.classlinkId) {
        await api.classlinkConnect(portalSelectedIsd.classlinkId, portalUsername, portalPassword)
      } else if (portalSystem === 'HAC') {
        await api.portalLoginHAC(portalUrl, portalUsername, portalPassword)
      } else {
        await api.portalLoginPS(portalUrl, portalUsername, portalPassword)
      }
      setPortalPassword(''); setPortalUsername('')
      const [status, fresh] = await Promise.all([api.portalStatus(), api.me()])
      setPortalStatus(status)
      setData(fresh)
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Connection failed')
    } finally { setPortalConnecting(false) }
  }

  async function handleDisconnect() {
    setPortalConnecting(true)
    try {
      await api.portalDisconnect()
      setPortalStatus({ connected: false, systemType: null, districtUrl: null, sessionExpiresIn: 0, lastSynced: null })
    } catch { /* ignore */ }
    finally { setPortalConnecting(false) }
  }

  async function handleSyncProfile() {
    setSyncing(true); setSyncMsg(null)
    try {
      await api.portalSyncProfile()
      setSyncMsg('Profile synced from your school portal.')
      // Refresh the user data to reflect the updated profile
      const fresh = await api.me()
      setData(fresh)
      setSatScore(fresh.profile?.satScore?.toString() ?? '')
      setActScore(fresh.profile?.actScore?.toString() ?? '')
      setFuturePlan(fresh.profile?.futureDecision ?? '')
    } catch (err) {
      setSyncMsg(err instanceof Error ? err.message : 'Sync failed')
    } finally {
      setSyncing(false)
      setTimeout(() => setSyncMsg(null), 4000)
    }
  }

  // Inline score checks, matching the backend limits (SAT 400 to 1600, ACT 1 to 36).
  function scoreError(raw: string, min: number, max: number): string | null {
    const v = raw.trim()
    if (!v) return null
    const n = Number(v)
    return Number.isInteger(n) && n >= min && n <= max ? null : `Enter a whole number from ${min} to ${max}.`
  }
  const satError = scoreError(satScore, 400, 1600)
  const actError = scoreError(actScore, 1, 36)

  async function handleSaveScores() {
    if (satError || actError) return
    setSaving(true); setSaveMsg(null)
    const sat = satScore.trim() ? parseInt(satScore.trim(), 10) : null
    const act = actScore.trim() ? parseInt(actScore.trim(), 10) : null
    try {
      await api.updateProfile({
        satScore: sat,
        actScore: act,
        futureDecision: futurePlan.trim() || null,
      })
      setSaveMsg('Saved')
      setDirty(false)
      const fresh = await api.me()
      setData(fresh)
    } catch {
      setSaveMsg('Failed to save')
    } finally { setSaving(false); setTimeout(() => setSaveMsg(null), 3000) }
  }

  const profile = data?.profile ?? null

  const canvasDistricts = SORTED_ISD_LIST.filter(d => d.canvasUrl)
  const filteredDistricts = canvasDistricts.filter(d =>
    d.name.toLowerCase().includes(districtSearch.toLowerCase()) ||
    d.state.toLowerCase().includes(districtSearch.toLowerCase())
  )
  const canvasConnections = canvasStatus?.connections?.length
    ? canvasStatus.connections
    : canvasStatus?.canvasInstanceUrl
      ? [{ canvasInstanceUrl: canvasStatus.canvasInstanceUrl, canvasUserName: canvasStatus.canvasUserName, lastSynced: canvasStatus.lastSynced, syncStatus: canvasStatus.syncStatus, syncError: canvasStatus.syncError }]
      : []

  const gradeLine = [
    profile?.gradeLevel ? (ORD[profile.gradeLevel] ? `${ORD[profile.gradeLevel]} grade` : `Grade ${profile.gradeLevel}`) : '',
    profile?.graduationYear ? `Class of ${profile.graduationYear}` : '',
  ].filter(Boolean).join(', ')

  const portalName = portalStatus?.systemType === 'HAC' ? 'Home Access Center' : portalStatus?.systemType === 'InfiniteCampus' ? 'Infinite Campus' : (portalStatus?.systemType ?? 'School portal')
  const portalSynced = whenPhrase(portalStatus?.lastSynced ?? null)
  const savedLabel = (m: string | null) => m && (
    <span className={`st-msg${m === 'Saved' || m === 'Cleared' ? '' : ' bad'}`} role="status">{m}</span>
  )
  const shownChangelog = showAllChangelog ? CHANGELOG : CHANGELOG.slice(0, 3)

  return (
    <div className="st-page">
      <div className="t7-ph"><div><h1>Settings</h1></div></div>

      <div className="st-grid">
        <nav className="t7-panel st-ix" aria-label="Settings sections">
          {sections.map(s => (
            <a key={s.id} href={`#${s.id}`} className={active === s.id ? 'on' : ''} aria-current={active === s.id ? 'location' : undefined} onClick={e => goTo(s.id, e)}>{s.label}</a>
          ))}
        </nav>

        <div className="st-col">
          {/* Profile load error: shown when api.me() fails (network error, expired session) */}
          {meError && (
            <div className="st-err" role="alert">
              <span>Couldn&apos;t load your settings. Check your connection and try again.</span>
              <button type="button" className="t7-btn sm" onClick={loadMeData}>Retry</button>
            </div>
          )}

          {/* Profile */}
          <Section id="profile" title="Profile">
            {!data && !meError ? (
              <div className="st-row"><div className="st-rl"><div className="st-sk" /><div className="st-sk s" /></div></div>
            ) : (
              <>
                <Row title={parseHacName(data?.name) || 'Student'} desc={data?.email} />
                {gradeLine && <Row title="Grade"><span className="st-val">{gradeLine}</span></Row>}
                {data?.id != null && <Row title="myFuturely ID" desc="Share this with support if you need help."><span className="st-mono">{data.id}</span></Row>}
              </>
            )}
            <Row title="Sign out" desc="Ends your session on this device.">
              <button type="button" className="t7-btn" onClick={handleLogout}>Sign out</button>
            </Row>
          </Section>

          {/* Academic info */}
          <Section id="academic" title="Academic info" desc={schoolSite ? 'Your SAT is used for college chances on My Future.' : 'College scores on My Future use these.'}>
            <Row title="SAT" htmlFor="st-sat" desc={satError ?? 'Out of 1600'} descBad={!!satError}>
              <input
                id="st-sat" className="t7-in n" type="number" inputMode="numeric" min={400} max={1600} placeholder="Add"
                value={satScore} disabled={!data} aria-invalid={!!satError}
                onChange={e => { setSatScore(e.target.value); setDirty(true) }}
              />
            </Row>
            <Row title="ACT" htmlFor="st-act" desc={actError ?? 'Out of 36'} descBad={!!actError}>
              <input
                id="st-act" className="t7-in n" type="number" inputMode="numeric" min={1} max={36} placeholder="Add"
                value={actScore} disabled={!data} aria-invalid={!!actError}
                onChange={e => { setActScore(e.target.value); setDirty(true) }}
              />
            </Row>
            <Row title="Future plan" htmlFor="st-plan" desc="Shapes the goals on your roadmap">
              <select
                id="st-plan" className="t7-in" value={futurePlan} disabled={!data}
                onChange={e => { setFuturePlan(e.target.value); setDirty(true) }}
              >
                <option value="">Not set</option>
                {futurePlan && !FUTURE_PLANS.includes(futurePlan) && <option value={futurePlan}>{planLabel(futurePlan)}</option>}
                {FUTURE_PLANS.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </Row>
            {/* The counselor only ever comes from the school portal, which the school site does not have. */}
            {!schoolSite && (
              <Row title="Counselor" desc={profile?.counselorName ? 'From your school portal' : undefined}>
                <span className="st-val">{profile?.counselorName ?? 'Unassigned'}</span>
              </Row>
            )}
            <Row title="Graduation year" desc={profile?.graduationYear && !schoolSite ? 'From your school portal' : undefined}>
              <span className="st-val">{profile?.graduationYear?.toString() ?? 'Not set'}</span>
            </Row>
            <div className="st-foot">
              {savedLabel(saveMsg)}
              <button type="button" className="t7-btn pri" onClick={handleSaveScores} disabled={saving || !dirty || !!satError || !!actError}>
                {saving ? 'Saving' : 'Save'}
              </button>
            </div>
          </Section>

          {/* School portal (not on the school site, myfuturely.app) */}
          {!schoolSite && (
            <Section id="portal" title="School portal" desc="Grades, attendance, schedule and transcript come from your school portal.">
              {portalLoading ? (
                <div className="st-row"><div className="st-rl"><div className="st-sk" /><div className="st-sk s" /></div></div>
              ) : portalStatus?.connected ? (
                <>
                  <Row
                    title={portalName}
                    desc={<>{portalSynced ? `Grades updated ${portalSynced}` : 'Not synced yet'}{portalStatus.systemType === 'HAC' ? '. Re-sync also refreshes your counselor and graduation year.' : ''}</>}
                  >
                    <span className="st-ok"><i />Connected</span>
                    {portalStatus.systemType === 'HAC' && (
                      <button type="button" className="t7-btn" onClick={handleSyncProfile} disabled={syncing}>{syncing ? 'Syncing' : 'Re-sync'}</button>
                    )}
                    <button type="button" className="t7-btn" onClick={handleDisconnect} disabled={portalConnecting}>{portalConnecting ? 'Disconnecting' : 'Disconnect'}</button>
                  </Row>
                  {portalStatus.districtUrl && <Row title="Portal address"><span className="st-val">{portalStatus.districtUrl}</span></Row>}
                  {syncMsg && <div className="st-foot" style={{ justifyContent: 'flex-start' }}><span className={`st-msg${/fail|error/i.test(syncMsg) ? ' bad' : ''}`} role="status">{syncMsg}</span></div>}
                  {data?.isDemoAccount && (
                    <p className="st-note">This is sample data for the demo account. There is no real school portal behind it.</p>
                  )}
                </>
              ) : (
                <form className="st-form" onSubmit={e => { e.preventDefault(); void handleConnect() }} noValidate>
                  {/* District picker */}
                  <div className="t7-fd">
                    <span id="st-isd-l">School district</span>
                    <div className="st-dd" ref={portalIsdRef}>
                      <button
                        type="button"
                        className={`t7-in st-ddb${portalSelectedIsd || portalCustomUrl ? '' : ' ph'}`}
                        aria-haspopup="listbox" aria-expanded={portalIsdOpen} aria-labelledby="st-isd-l"
                        onClick={() => { setPortalIsdOpen(v => !v); setPortalIsdSearch('') }}
                      >
                        <span>
                          {portalSelectedIsd
                            ? `${portalSelectedIsd.name} (${portalSelectedIsd.state})`
                            : portalCustomUrl ? 'Other / Not listed'
                            : 'Search for your school district'}
                        </span>
                        <ChevDown />
                      </button>
                      {portalIsdOpen && (
                        <div className="st-ddp" onKeyDown={e => { if (e.key === 'Escape') setPortalIsdOpen(false) }}>
                          <div className="st-dds">
                            <input
                              autoFocus type="text" className="t7-in" value={portalIsdSearch}
                              onChange={e => setPortalIsdSearch(e.target.value)}
                              placeholder="Type to search" aria-label="Search school districts"
                            />
                          </div>
                          <div className="st-ddl" role="listbox" aria-labelledby="st-isd-l">
                            {SORTED_ISD_LIST
                              .filter(isd => (isd.hacUrl || isd.classlinkId) && (
                                isd.name.toLowerCase().includes(portalIsdSearch.toLowerCase()) ||
                                isd.state.toLowerCase().includes(portalIsdSearch.toLowerCase())
                              ))
                              .map(isd => (
                                <button
                                  key={isd.hacUrl ?? isd.classlinkId ?? isd.name} type="button" role="option"
                                  aria-selected={portalSelectedIsd === isd}
                                  className={`st-ddi${portalSelectedIsd === isd ? ' on' : ''}`}
                                  onClick={() => {
                                    setPortalSelectedIsd(isd)
                                    setPortalUrl(isd.hacUrl ?? '')
                                    setPortalCustomUrl(false)
                                    setPortalIsdOpen(false)
                                    // Reset system toggle: ClassLink districts skip HAC/PS entirely
                                    if (!isd.classlinkId) setPortalSystem('HAC')
                                    setPortalError(null)
                                  }}
                                >
                                  <span>{isd.name}</span>
                                  <small>{isd.state}{isd.classlinkId ? ', ClassLink' : ''}</small>
                                </button>
                              ))}
                            <div className="st-ddsep" />
                            <button
                              type="button" role="option" aria-selected={portalCustomUrl}
                              className={`st-ddi alt${portalCustomUrl ? ' on' : ''}`}
                              onClick={() => { setPortalSelectedIsd(null); setPortalCustomUrl(true); setPortalUrl(''); setPortalIsdOpen(false); setPortalError(null) }}
                            >
                              Other. My district is not listed
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* HAC / PowerSchool toggle, only for non-ClassLink districts */}
                  {!isPortalClasslink && (
                    <div className="t7-vs" role="group" aria-label="Portal system">
                      {(['HAC', 'PowerSchool'] as SystemType[]).map(s => (
                        <button
                          key={s} type="button" className={portalSystem === s ? 'on' : ''} aria-pressed={portalSystem === s}
                          onClick={() => { setPortalSystem(s); setPortalError(null) }}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Custom portal URL, only when "Other" is selected */}
                  {portalCustomUrl && !isPortalClasslink && (
                    <label className="t7-fd">
                      <span>Portal URL</span>
                      <input className="t7-in" type="url" value={portalUrl} onChange={e => setPortalUrl(e.target.value)} placeholder="https://homeaccess.yourdistrict.org/" disabled={portalConnecting} />
                    </label>
                  )}

                  <label className="t7-fd">
                    <span>{isPortalClasslink ? 'ClassLink username' : 'Username'}</span>
                    <input
                      className="t7-in" type="text" value={portalUsername} onChange={e => setPortalUsername(e.target.value)}
                      placeholder={isPortalClasslink ? 'Your ClassLink username' : 'Your school username'}
                      disabled={portalConnecting} autoComplete="username"
                    />
                  </label>
                  <label className="t7-fd">
                    <span>{isPortalClasslink ? 'ClassLink password' : 'Password'}</span>
                    <input
                      className="t7-in" type="password" value={portalPassword} onChange={e => setPortalPassword(e.target.value)}
                      placeholder={isPortalClasslink ? 'Your ClassLink password' : 'Your school password'}
                      disabled={portalConnecting} autoComplete="current-password"
                    />
                  </label>

                  {portalError && <p className="st-bad" role="alert">{portalError}</p>}
                  <div className="st-btns">
                    <button type="submit" className="t7-btn pri" disabled={portalConnecting}>{portalConnecting ? 'Connecting' : 'Connect portal'}</button>
                  </div>
                </form>
              )}
            </Section>
          )}

          {/* Canvas (not on the school site, myfuturely.app) */}
          {!schoolSite && (
            <Section id="canvas" title="Canvas" desc="Canvas assignments show in Plan beside your school deadlines.">
              {showCanvasForm ? (
                <form className="st-form" onSubmit={e => void handleCanvasConnect(e)}>
                  <p className="st-hint">Get your token: Canvas → Profile → Settings → Approved Integrations → New Access Token</p>
                  <p className="st-hint">When you create the token, set the expiry to <strong>30 days</strong> (the most Canvas allows). myFuturely will remind you 3 days before it expires so you can make a new one.</p>
                  <div className="t7-fd">
                    <span id="st-cd-l">School district</span>
                    <div className="st-dd" ref={districtRef}>
                      <input
                        type="text" className="t7-in" autoComplete="off" aria-labelledby="st-cd-l"
                        placeholder="Search your school district"
                        value={districtOpen ? districtSearch : (selectedDistrict ?? districtSearch)}
                        onChange={e => { setDistrictSearch(e.target.value); setDistrictOpen(true); setSelectedDistrict(null) }}
                        onFocus={() => { setDistrictOpen(true); setDistrictSearch('') }}
                        onKeyDown={e => { if (e.key === 'Escape') setDistrictOpen(false) }}
                      />
                      {districtOpen && (
                        <div className="st-ddp">
                          <div className="st-ddl">
                            {filteredDistricts.length === 0 ? (
                              <div className="st-ddempty">No districts found. Enter your Canvas URL below.</div>
                            ) : filteredDistricts.map(d => (
                              <button
                                key={d.canvasUrl} type="button" className="st-ddi"
                                onClick={() => { setSelectedDistrict(`${d.name} (${d.state})`); setCanvasUrl(d.canvasUrl!); setDistrictOpen(false); setDistrictSearch('') }}
                              >
                                <span>{d.name}</span><small>{d.state}</small>
                              </button>
                            ))}
                            <div className="st-ddsep" />
                            <button
                              type="button" className="st-ddi alt"
                              onClick={() => { setSelectedDistrict('Other'); setCanvasUrl(''); setDistrictOpen(false) }}
                            >
                              Other. Enter the URL manually
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <label className="t7-fd">
                    <span>Canvas address</span>
                    <input type="text" className="t7-in" placeholder="yourschool.instructure.com" value={canvasUrl} onChange={e => setCanvasUrl(e.target.value)} required />
                  </label>
                  <label className="t7-fd">
                    <span>Access token</span>
                    <input type="password" className="t7-in" placeholder="Canvas personal access token" value={canvasToken} onChange={e => setCanvasToken(e.target.value)} required autoComplete="off" />
                  </label>
                  {canvasError && <p className="st-bad" role="alert">{canvasError}</p>}
                  <div className="st-btns">
                    <button type="submit" className="t7-btn pri" disabled={canvasLoading || !canvasUrl.trim() || !canvasToken.trim()}>
                      {canvasLoading ? 'Connecting' : 'Connect Canvas'}
                    </button>
                    <button type="button" className="t7-btn" onClick={closeCanvasForm}>Cancel</button>
                  </div>
                </form>
              ) : !canvasChecked ? (
                <div className="st-row"><div className="st-rl"><div className="st-sk" /><div className="st-sk s" /></div></div>
              ) : canvasStatus?.connected ? (
                <>
                  {canvasConnections.map(conn => {
                    const isCollege = isCollegeIsd(conn.canvasInstanceUrl)
                    const revoked = conn.syncError === 'TOKEN_REVOKED' || ('tokenInvalid' in conn && conn.tokenInvalid)
                    const renewing = renewFor === conn.canvasInstanceUrl
                    return (
                      <React.Fragment key={conn.canvasInstanceUrl}>
                      <Row
                        title={conn.canvasUserName ?? conn.canvasInstanceUrl}
                        desc={`${isCollege ? 'College' : 'High school'}. ${revoked ? 'Your token expired. Add a new one to keep syncing.' : conn.lastSynced ? `Synced ${formatRelativeTime(conn.lastSynced)}` : 'Not synced yet'}`}
                      >
                        {revoked ? <span className="st-ok warn"><i />Token expired</span> : <span className="st-ok"><i />Connected</span>}
                        {revoked && !renewing && (
                          <button type="button" className="t7-btn pri" onClick={() => { setRenewFor(conn.canvasInstanceUrl); setRenewToken(''); setCanvasError(null) }} disabled={canvasLoading}>Add new token</button>
                        )}
                        {canvasConnections.length === 1 && (
                          <button type="button" className="t7-btn" onClick={() => void handleCanvasSync()} disabled={canvasLoading}>{canvasLoading ? 'Syncing' : 'Sync now'}</button>
                        )}
                        <button type="button" className="t7-btn" onClick={() => void handleCanvasDisconnect(conn.canvasInstanceUrl)} disabled={canvasLoading}>Disconnect</button>
                      </Row>
                      {renewing && (
                        <form className="st-form" onSubmit={e => void handleCanvasRenew(e)}>
                          <p className="st-hint">Get it in Canvas → Profile → Settings → Approved Integrations → New Access Token. Set the expiry to 30 days, the most Canvas allows.</p>
                          <label className="t7-fd">
                            <span>New access token</span>
                            <input type="password" className="t7-in" placeholder="Paste the new Canvas token" value={renewToken} onChange={e => setRenewToken(e.target.value)} autoComplete="off" autoFocus />
                          </label>
                          <div className="st-btns">
                            <button type="submit" className="t7-btn pri" disabled={canvasLoading || !renewToken.trim()}>{canvasLoading ? 'Checking' : 'Save token'}</button>
                            <button type="button" className="t7-btn" onClick={() => { setRenewFor(null); setRenewToken('') }}>Cancel</button>
                          </div>
                        </form>
                      )}
                      </React.Fragment>
                    )
                  })}
                  {canvasConnections.length > 1 && (
                    <Row title="All Canvas accounts" desc="Pull the latest assignments from every connection.">
                      <button type="button" className="t7-btn" onClick={() => void handleCanvasSync()} disabled={canvasLoading}>{canvasLoading ? 'Syncing' : 'Sync all'}</button>
                    </Row>
                  )}
                  {canvasConnections.length < 2 && (
                    <Row title="Add another Canvas account" desc="For example a college or a second school.">
                      <button type="button" className="t7-btn" onClick={() => setShowCanvasForm(true)} disabled={canvasLoading}>Add Canvas</button>
                    </Row>
                  )}
                  {canvasError && <div className="st-foot" style={{ justifyContent: 'flex-start' }}><p className="st-bad" role="alert">{canvasError}</p></div>}
                </>
              ) : (
                <Row title="Canvas" desc="Link your Canvas account to bring assignments into Plan automatically.">
                  <span className="st-no">Not connected</span>
                  <button type="button" className="t7-btn" onClick={() => setShowCanvasForm(true)}>Connect</button>
                </Row>
              )}
            </Section>
          )}

          {/* Google Calendar */}
          {!schoolSite && (
            <Section id="google-calendar" title="Google Calendar" desc="Read-only. Your Google events show on your planner; Google Tasks become to-dos.">
              {gcalToast && (
                <div className={`st-${gcalToast.kind === 'ok' ? 'good' : 'err'}`} role="status">
                  {gcalToast.msg}
                </div>
              )}
              {!gcalChecked ? (
                <div className="st-row"><div className="st-rl"><div className="st-sk" /><div className="st-sk s" /></div></div>
              ) : gcalStatus?.connected ? (
                <>
                  {gcalStatus.tokenInvalid && (
                    <p className="st-note" role="alert">
                      Your Google account access was revoked. Reconnect to resume syncing.
                    </p>
                  )}
                  <Row
                    title={gcalStatus.googleAccountEmail ?? 'Connected'}
                    desc={gcalStatus.tokenInvalid ? 'Access revoked. Click Reconnect to restore access.' : gcalStatus.lastSynced ? `Last synced ${formatRelativeTime(gcalStatus.lastSynced)}` : 'Not synced yet'}
                  >
                    {gcalStatus.tokenInvalid ? (
                      <span className="st-ok warn"><i />Access revoked</span>
                    ) : (
                      <span className="st-ok"><i />Connected</span>
                    )}
                    {gcalStatus.tokenInvalid ? (
                      <button type="button" className="t7-btn pri" onClick={handleGcalConnect}>Reconnect</button>
                    ) : (
                      <button
                        type="button" className="t7-btn"
                        onClick={() => void handleGcalSync()} disabled={gcalSyncing || gcalStatus.syncStatus === 'syncing'}
                      >
                        {gcalSyncing || gcalStatus.syncStatus === 'syncing' ? 'Syncing' : 'Sync now'}
                      </button>
                    )}
                    {!gcalConfirmDisconnect ? (
                      <button type="button" className="t7-btn" onClick={() => setGcalConfirmDisconnect(true)} disabled={gcalDisconnecting}>Disconnect</button>
                    ) : (
                      <>
                        <button type="button" className="t7-btn st-danger" onClick={() => void handleGcalDisconnect()} disabled={gcalDisconnecting}>
                          {gcalDisconnecting ? 'Disconnecting' : 'Confirm disconnect'}
                        </button>
                        <button type="button" className="t7-btn" onClick={() => setGcalConfirmDisconnect(false)} disabled={gcalDisconnecting}>Cancel</button>
                      </>
                    )}
                  </Row>
                  {gcalConfirmDisconnect && !gcalDisconnecting && (
                    <p className="st-note">Synced calendar events and Google Tasks will be removed from myFuturely. Your Google account is unaffected.</p>
                  )}
                  {gcalError && <div className="st-foot" style={{ justifyContent: 'flex-start' }}><p className="st-bad" role="alert">{gcalError}</p></div>}
                </>
              ) : (
                <Row title="Google Calendar" desc="Sync calendar events and Google Tasks into myFuturely.">
                  <span className="st-no">Not connected</span>
                  <button type="button" className="t7-btn" onClick={handleGcalConnect}>Connect Google Calendar</button>
                </Row>
              )}
            </Section>
          )}

          {/* Appearance */}
          <Section id="appearance" title="Appearance">
            <Row title="Theme" desc="Auto switches to Navy at 5 PM and back to Light at 6 AM. It applies everywhere.">
              <div className="st-themes" role="group" aria-label="Theme">
                {([['auto', 'Auto'], ['light', 'Light'], ['dark', 'Navy']] as const).map(([value, name]) => (
                  <button
                    key={value} type="button" className={`st-th ${value === 'dark' ? 'navy' : value}${theme === value ? ' on' : ''}`}
                    aria-pressed={theme === value} onClick={() => chooseTheme(value)}
                  >
                    <span className="pv" aria-hidden="true"><u /><span className="c"><i /><i /><i /><i /></span><span className="p" /></span>
                    <span className="nm"><i aria-hidden="true" />{name}</span>
                  </button>
                ))}
              </div>
            </Row>
            <Row title="Sky look" desc="Try the new look: a sky photo that follows the time of day on Today and Classes, and a lighter nav. Off keeps the classic look.">
              <Switch checked={uiLook === 'sky'} label="Sky look" onChange={next => setUiLook(next ? 'sky' : 'classic')} />
            </Row>
            <Row title="Reduce motion" desc="Turn off the line draw, count up and sliding panels. Helps on slower computers.">
              <Switch
                checked={reduceMotion} label="Reduce motion"
                onChange={next => { setReduceMotion(next); setReducedMotionEnabled(next) }}
              />
            </Row>
            <Row title="Hide GPA" desc="Blur GPA numbers until you tap the eye">
              <Switch
                checked={hideGpa} label="Hide GPA"
                onChange={next => { setHideGpa(next); localStorage.setItem('ns_hide_gpa', next ? '1' : '0') }}
              />
            </Row>
            <Row title="Log out when idle" desc="For shared or school computers. After 15 minutes with no activity, tapping the idle screen logs you out.">
              <Switch
                checked={idleLogoutEnabled} label="Log out when idle"
                onChange={next => { setIdleLogoutEnabled(next); localStorage.setItem('ns_idle_logout_enabled', next ? '1' : '0') }}
              />
            </Row>
            <Row title="Grade colours" desc="Pick a colour for each letter grade">
              <div className="st-gcs">
                {(['A', 'B', 'C', 'D', 'F'] as const).map(grade => (
                  <label key={grade} className="st-gc">
                    <span className="sw" style={{ background: gradeColors[grade] }}>
                      <input type="color" value={gradeColors[grade]} aria-label={`Colour for grade ${grade}`} onChange={e => handleGradeColorChange(grade, e.target.value)} />
                    </span>
                    {grade}
                  </label>
                ))}
                {!isDefaultGradeColors && <button type="button" className="t7-btn sm" onClick={handleResetGradeColors}>Reset</button>}
              </div>
            </Row>
          </Section>

          {/* Agentic and autonomous AI features: DEV and ADMIN only until a premium tier
              exists (see backend requirePremiumAiAccess). Hidden for everyone else rather
              than shown locked, since there is nothing a regular user can do with them yet. */}
          {isDev && aiEnabled && (
            <Section id="checkins" title="AI check-ins" desc="Automatic check-ins need your consent. Every action the AI takes is logged in AI Activity.">
              <Row title="Automatic AI check-ins" desc="Manage automatic AI activity on your account">
                <Link href="/settings/ai-features" className="t7-btn">Manage<ChevIcon7 /></Link>
              </Row>
              <Row title="AI Activity" desc="See every AI Agent session run on your account">
                <Link href="/ai/activity" className="t7-btn">Open<ChevIcon7 /></Link>
              </Row>
            </Section>
          )}

          {/* Support */}
          <Section id="support" title="Support">
            {!aiEnabled && (
              <Row title="School version" desc="You're on myfuturely.app, the version of myFuturely made for school networks." />
            )}
            <Row title="Contact support" desc={SUPPORT_EMAIL}>
              <a className="t7-btn" href={`mailto:${SUPPORT_EMAIL}`}>Send an email</a>
            </Row>
            <Row title="Report a problem" desc="Tell us what went wrong and on which screen">
              <a className="t7-btn" href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Problem report')}`}>Report</a>
            </Row>
            <Row title="Version"><span className="st-val">v{CURRENT_VERSION}</span></Row>
          </Section>

          {/* Changelog */}
          <Section id="changelog" title="Changelog" desc="Every update to myFuturely, explained in plain English.">
            <div className="st-list">
              {shownChangelog.map(entry => (
                <div className="st-cl" key={entry.version}>
                  <time>{entry.date}</time>
                  <div>
                    <b>{entry.title}</b><span className="v">v{entry.version}</span>
                    <ul>
                      {entry.changes.map((c, ci) => (
                        <li key={ci}>{c.headline}<span>{c.detail}</span></li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
            {CHANGELOG.length > 3 && (
              <div className="st-more">
                <button type="button" className="t7-btn sm" onClick={() => setShowAllChangelog(v => !v)}>{showAllChangelog ? 'Show fewer' : 'Show older updates'}</button>
              </div>
            )}
          </Section>

          {/* DEV only: platform stats and avatar URL */}
          {isDev && (
            <Section id="dev" title="Developer" desc="Only DEV and ADMIN accounts see this.">
              {devStatsLoading ? (
                <div className="st-row"><div className="st-rl"><div className="st-sk" /><div className="st-sk s" /></div></div>
              ) : devStats ? (
                <>
                  {([
                    { label: 'Total users', value: devStats.totalUsers.toLocaleString(), desc: 'All accounts created' },
                    { label: 'Active users', value: devStats.activeUsers.toLocaleString(), desc: 'Active in the last 3 days' },
                    { label: 'Live users', value: devStats.liveUsers.toLocaleString(), desc: 'Active in the last 10 minutes' },
                  ]).map(r => (
                    <Row key={r.label} title={r.label} desc={r.desc}><span className="st-num">{r.value}</span></Row>
                  ))}
                  <div className="st-foot">
                    <button
                      type="button" className="t7-btn sm"
                      onClick={() => {
                        setDevStatsLoading(true)
                        api.adminStats().then(setDevStats).catch(() => null).finally(() => setDevStatsLoading(false))
                      }}
                    >
                      Refresh
                    </button>
                  </div>
                </>
              ) : (
                <Row title="Platform stats" desc="Failed to load stats" descBad />
              )}
              {data?.role === 'ADMIN' && (
                <Row title="Avatar image URL" htmlFor="st-avatar">
                  <input id="st-avatar" className="t7-in" type="url" placeholder="https://..." value={avatarUrl} onChange={e => setAvatarUrl(e.target.value)} />
                  <button type="button" className="t7-btn pri" onClick={handleSaveAvatar} disabled={avatarSaving}>{avatarSaving ? 'Saving' : 'Set avatar'}</button>
                  <button
                    type="button" className="t7-btn" disabled={avatarSaving}
                    onClick={() => { setAvatarUrl(''); api.updateAvatarUrl(null).then(() => setAvatarMsg('Cleared')).catch(() => null) }}
                  >
                    Clear
                  </button>
                  {savedLabel(avatarMsg)}
                </Row>
              )}
            </Section>
          )}

          {/* Danger zone */}
          <Section id="danger" title="Danger zone">
            <Row title="Delete account" desc="Permanently deletes your account and everything linked to it. This cannot be undone.">
              <button type="button" className="t7-btn st-danger" onClick={() => setShowDeleteModal(true)}>Delete account</button>
            </Row>
          </Section>
        </div>
      </div>

      {showDeleteModal && <DeleteAccountModal onClose={() => setShowDeleteModal(false)} hasPassword={data?.hasPassword ?? true} />}
    </div>
  )
}
