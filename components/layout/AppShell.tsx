'use client'

import React from 'react'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import dynamic from 'next/dynamic'
import { motion, AnimatePresence } from 'framer-motion'
import { api, type GradesSyncStatus } from '@/lib/api'
import { BanIcon } from '@/components/icons'
import { initWebAuth, clearWebAuth } from '@/lib/authState'
import { startStudentPrefetch } from '@/lib/prefetch'
import UpdatePopup from '@/components/ui/UpdatePopup'
import ForcedLogoutWatcher from '@/components/ui/ForcedLogoutWatcher'
import InactivityWatcher from '@/components/ui/InactivityWatcher'
import ExternalLinkGuard from '@/components/ui/ExternalLinkGuard'
import CanvasTokenExpiredBanner from '@/components/ui/CanvasTokenExpiredBanner'
import LagDetector from '@/components/ui/LagDetector'
import { AiChatProvider } from '@/components/providers/AiChatProvider'
import TopNav, { type StatusTone } from '@/components/layout/TopNav'
import SyncBanner, { type BannerKind } from '@/components/layout/SyncBanner'
import AiPanel from '@/components/layout/AiPanel'

// Rare-path full-screen states (COPPA/DOB gates) are not needed until the auth
// check resolves to one of these statuses, so they are split out of the
// eagerly-loaded shell bundle that every in-app route pays for.
const FixBirthdayBlockScreen = dynamic(() => import('@/components/ui/FixBirthdayBlockScreen'))
const AccessRestrictedScreen = dynamic(() => import('@/components/ui/AccessRestrictedScreen'))

const ORD: Record<number, string> = { 9: '9th', 10: '10th', 11: '11th', 12: '12th' }
const STATUS_POLL_MS = 60_000

interface PortalInfo { connected: boolean; systemType: string | null; lastSynced: string | null }

/** "Last, First Middle" (portal format) or "First Last" to "First Last", title-cased. */
function displayName(raw: string | null | undefined): string {
  if (!raw) return 'Student'
  const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
  const parts = raw.includes(',')
    ? [...raw.split(',')[1].trim().split(/\s+/), raw.split(',')[0].trim()]
    : raw.trim().split(/\s+/)
  const clean = parts.filter(Boolean)
  if (clean.length === 0) return 'Student'
  // Portal middle names would crowd the menu: keep first and last.
  const trimmed = clean.length > 2 ? [clean[0], clean[clean.length - 1]] : clean
  return trimmed.map(title).join(' ')
}

function initialsOf(name: string): string {
  const w = name.split(/\s+/).filter(Boolean)
  if (w.length === 0) return 'S'
  if (w.length === 1) return w[0].charAt(0).toUpperCase()
  return (w[0].charAt(0) + w[w.length - 1].charAt(0)).toUpperCase()
}

function systemNameOf(type: string | null | undefined): string {
  if (!type) return 'your school portal'
  if (type === 'HAC') return 'Home Access Center'
  if (type.toUpperCase().includes('POWER')) return 'PowerSchool'
  return type
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}
const timeOf = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const dateOf = (d: Date) => d.toLocaleDateString([], { month: 'short', day: 'numeric' })

export default function AppShell({ children }: { children: React.ReactNode }) {
  const router   = useRouter()
  const pathname = usePathname()
  const [checked, setChecked]           = useState(false)
  const [isDeleted]                = useState(false)
  const [accountStatus, setAccountStatus] = useState<string | null>(null)
  const [bannedUntilDate, setBannedUntilDate] = useState<string | null>(null)
  const [hasSchoolRecord, setHasSchoolRecord] = useState(false)
  const [rawName, setRawName]           = useState<string | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [isDev, setIsDev]     = useState(false)
  const [isDemoAccount, setIsDemoAccount] = useState(false)
  const [hasSchoolConnection, setHasSchoolConnection] = useState<boolean | null>(null)
  const [portal, setPortal]   = useState<PortalInfo | null>(null)
  const [sync, setSync]       = useState<GradesSyncStatus | null>(null)
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [gradeLevel, setGradeLevel] = useState<number | null>(null)

  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)

  const hamburgerRef = useRef<HTMLButtonElement>(null)
  const drawerRef    = useRef<HTMLDivElement>(null)
  const mainRef      = useRef<HTMLElement>(null)
  const didMountRef  = useRef(false)
  const gradeRequested = useRef(false)

  // Close the mobile drawer and the AI panel on route change
  useEffect(() => { setMobileNavOpen(false); setAiOpen(false) }, [pathname])

  // Close mobile nav on Escape key
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) { if (e.key === 'Escape') setMobileNavOpen(false) }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // Focus management: on open move focus into drawer; on close return it to the hamburger
  useEffect(() => {
    if (!didMountRef.current) { didMountRef.current = true; return }
    if (mobileNavOpen) {
      const first = drawerRef.current?.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
      first?.focus()
    } else {
      hamburgerRef.current?.focus()
    }
  }, [mobileNavOpen])

  // Focus trap: inert the main content while the drawer is open so Tab cannot reach it
  useEffect(() => {
    const el = mainRef.current
    if (!el) return
    if (mobileNavOpen) { el.setAttribute('inert', '') }
    else { el.removeAttribute('inert') }
  }, [mobileNavOpen])

  useEffect(() => {
    // AbortController lets us cancel the in-flight auth/prefetch sequence when
    // the component unmounts (e.g. failed refresh then navigate to /login, AppShell
    // re-mounts). Without this, every failed cycle stacks up uncancelled long-
    // timeout requests (authMe: 30 s, prefetch: 30 s) that race the next cycle.
    const controller = new AbortController()
    const { signal } = controller

    async function checkAuth() {
      // 1. Apply cached role from localStorage immediately (works across navigations).
      const cachedUser = JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { name?: string | null; role?: string } | null
      if (cachedUser?.role === 'DEV' || cachedUser?.role === 'ADMIN') setIsAdmin(true)
      if (cachedUser?.role === 'DEV') setIsDev(true)
      if (cachedUser?.name) setRawName(cachedUser.name)

      const ok = await initWebAuth()
      // Component unmounted while we were waiting: bail silently without
      // redirecting (the new mount will handle its own auth check).
      if (signal.aborted) return
      if (!ok) { router.replace('/login'); return }

      startStudentPrefetch(signal)

      // 2. Fetch live user data to get name and keep ns_user current. This is the
      // only authoritative source for role now that web holds no raw JWT.
      const freshUser = await api.authMe().catch(() => null)
      if (signal.aborted) return
      const role = freshUser?.role ?? cachedUser?.role
      const name = freshUser?.name ?? cachedUser?.name
      if (freshUser) {
        localStorage.setItem('ns_user', JSON.stringify({ ...cachedUser, ...freshUser }))
        setIsDemoAccount(freshUser.isDemoAccount === true)
        setHasSchoolConnection(freshUser.hasSchoolConnection === true)
        // COPPA account-status gate: lock out DOB-mismatched or under-13 accounts
        if (freshUser.accountStatus && freshUser.accountStatus !== 'ACTIVE') {
          setAccountStatus(freshUser.accountStatus)
          setBannedUntilDate(freshUser.bannedUntilDate ?? null)
          setHasSchoolRecord(freshUser.hasSchoolRecord)
          setChecked(true)
          return
        }
      }
      if (role === 'DEV' || role === 'ADMIN') setIsAdmin(true)
      if (role === 'DEV') setIsDev(true)
      if (name) setRawName(name)
      setChecked(true)
    }
    void checkAuth()
    return () => controller.abort()
  }, [router])

  // Portal status for the "Updated" label and the banner slot. Quiet on failure:
  // a failed status call must never block the shell.
  const refreshStatus = useCallback(async () => {
    const [ps, ss] = await Promise.all([
      api.portalStatus().catch(() => null),
      api.portalSyncStatus().catch(() => null),
    ])
    if (ps) setPortal({ connected: ps.connected, systemType: ps.systemType, lastSynced: ps.lastSynced })
    setSync(ss)
  }, [])

  useEffect(() => {
    if (!checked || accountStatus) return
    void refreshStatus()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void refreshStatus()
    }, STATUS_POLL_MS)
    return () => clearInterval(t)
  }, [checked, accountStatus, refreshStatus])

  const handleResync = useCallback(async (): Promise<boolean> => {
    try {
      const res = await api.portalSyncProfile()
      await refreshStatus()
      router.refresh()
      return res.synced !== false
    } catch {
      await refreshStatus()
      return false
    }
  }, [refreshStatus, router])

  // The grade is part of the heavy student query, so it loads only when the account menu first opens.
  const loadGrade = useCallback(() => {
    if (gradeRequested.current) return
    gradeRequested.current = true
    api.me().then(d => setGradeLevel(d.profile?.gradeLevel ?? null)).catch(() => { gradeRequested.current = false })
  }, [])

  function handleDobVerified() {
    setAccountStatus(null)
    setBannedUntilDate(null)
  }

  function handleLogout() {
    api.logout().catch(() => null)
    clearWebAuth()
    localStorage.removeItem('ns_user')
    router.push('/login')
  }

  if (!checked) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', color: 'var(--text-muted)', fontSize: 14, flexDirection: 'column', gap: 10 }}>
      <motion.div
        animate={{ rotate: 360 }}
        transition={{ duration: 0.9, repeat: Infinity, ease: 'linear' }}
        style={{ width: 24, height: 24, border: '2px solid var(--border)', borderTopColor: 'var(--primary)', borderRadius: '50%' }}
      />
      <motion.span
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.3, duration: 0.4 }}
      >
        Refreshing session…
      </motion.span>
    </div>
  )

  if (isDeleted) return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--surface)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, zIndex: 9999 }}>
      <div><BanIcon size={52}/></div>
      <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text)', margin: 0 }}>Your account has been deleted</h1>
      <p style={{ fontSize: 15, color: 'var(--text-muted)', textAlign: 'center' as const, maxWidth: 360, margin: 0, lineHeight: 1.6 }}>
        Your myFuturely account has been permanently removed by an administrator.
      </p>
      <button className="ns-btn-ghost" style={{ marginTop: 8 }} onClick={handleLogout}>Log out</button>
    </div>
  )

  if (accountStatus === 'DOB_MISMATCH_LOCKED') return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 20px', zIndex: 9999 }}>
      <FixBirthdayBlockScreen onLogout={handleLogout} onVerified={handleDobVerified} hasSchoolRecord={hasSchoolRecord} />
    </div>
  )

  if (accountStatus === 'UNDER_13_BANNED') return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 20px', zIndex: 9999 }}>
      <AccessRestrictedScreen bannedUntilDate={bannedUntilDate} onLogout={handleLogout} />
    </div>
  )

  // ── Derived display values ──────────────────────────────────────────────
  const fullName = displayName(rawName)
  const systemName = systemNameOf(portal?.systemType)
  const lastSynced = portal?.lastSynced ?? sync?.lastSyncedAt ?? null
  const syncedDate = lastSynced ? new Date(lastSynced) : null
  const syncedToday = syncedDate ? sameDay(syncedDate, new Date()) : false
  const syncedTime = syncedDate ? timeOf(syncedDate) : null

  let bannerKind: BannerKind | null = null
  if (isDemoAccount) bannerKind = 'demo'
  else if (hasSchoolConnection === false) bannerKind = 'nc'
  else if (sync?.portalDown) bannerKind = 'down'
  else if (sync?.status === 'error') bannerKind = 'fail'
  const bannerKey = bannerKind ? `${bannerKind}:${sync?.lastSyncedAt ?? ''}` : null
  const showBanner = bannerKind !== null && !((bannerKind === 'fail' || bannerKind === 'down') && dismissedKey === bannerKey)

  const trouble = bannerKind === 'down' || bannerKind === 'fail'
  const statusTone: StatusTone = hasSchoolConnection === false || isDemoAccount ? 'off' : trouble ? 'warn' : 'ok'
  const updatedLabel = hasSchoolConnection !== false && !isDemoAccount && syncedDate
    ? `Updated ${syncedToday ? syncedTime : dateOf(syncedDate)}`
    : null
  const updatedTitle = syncedDate
    ? `Grades synced from ${systemName} ${syncedToday ? 'today at' : `on ${dateOf(syncedDate)} at`} ${syncedTime}`
    : null
  let connLine: string
  if (isDemoAccount) connLine = 'Test account. No school portal is connected.'
  else if (hasSchoolConnection === false) connLine = 'No school account connected.'
  else if (hasSchoolConnection === null) connLine = 'School connection: checking.'
  else if (syncedDate) connLine = `School connection: ${systemName}. Grades updated ${syncedToday ? 'today at' : `on ${dateOf(syncedDate)} at`} ${syncedTime}.`
  else connLine = `School connection: ${systemName}. Not synced yet.`

  const showAi = !pathname.startsWith('/ai')

  return (
    <AiChatProvider>
    <div className="t7-app ns-scale-shell">
      <TopNav
        pathname={pathname}
        fullName={fullName}
        initials={initialsOf(fullName)}
        gradeLine={gradeLevel != null && ORD[gradeLevel] ? `${ORD[gradeLevel]} grade` : null}
        updatedLabel={updatedLabel}
        updatedTitle={updatedTitle}
        connLine={connLine}
        statusTone={statusTone}
        isAdmin={isAdmin}
        isDev={isDev}
        mobileNavOpen={mobileNavOpen}
        onToggleMobileNav={() => setMobileNavOpen(o => !o)}
        onLogout={handleLogout}
        onMenuOpen={loadGrade}
        hamburgerRef={hamburgerRef}
        drawerRef={drawerRef}
      />

      {showBanner && bannerKind && (
        <SyncBanner
          kind={bannerKind}
          syncedAt={syncedTime}
          systemName={systemName}
          onResync={handleResync}
          onRetry={refreshStatus}
          onDismiss={() => setDismissedKey(bannerKey)}
        />
      )}

      <UpdatePopup />
      <ForcedLogoutWatcher />
      <InactivityWatcher />
      <ExternalLinkGuard />
      <CanvasTokenExpiredBanner />
      <LagDetector />

      <main ref={mainRef} className="t7-main">
        <AnimatePresence mode="popLayout">
          <motion.div
            key={pathname}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            style={{ width: '100%' }}
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </main>

      {showAi && <AiPanel open={aiOpen} onToggle={() => setAiOpen(o => !o)} onClose={() => setAiOpen(false)} />}
    </div>
    </AiChatProvider>
  )
}
