'use client'

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import NotificationBell from '@/components/ui/NotificationBell'
import { GearIcon7, MenuIcon7, CloseIcon7, SignOutIcon7, UserIcon7, ShieldIcon7 } from '@/components/v7/icons'

const NAV = [
  { href: '/dashboard', label: 'Today', match: ['/dashboard'] },
  { href: '/grades', label: 'Classes', match: ['/grades'] },
  { href: '/planner', label: 'Plan', match: ['/planner'] },
  { href: '/colleges', label: 'My Future', match: ['/colleges', '/roadmap'] },
]

// Features hidden from regular users, shown only to DEV through the menu toggle.
const HIDDEN_NAV = [
  { href: '/classroom', label: 'Classroom' },
  { href: '/sets', label: 'Study Sets' },
  { href: '/play', label: 'Play' },
]

export type StatusTone = 'ok' | 'warn' | 'off'

export interface TopNavProps {
  pathname: string
  fullName: string
  initials: string
  /** "12th grade" or null while unknown. */
  gradeLine: string | null
  /** "Updated 4:42 PM", or null when there is nothing to say. */
  updatedLabel: string | null
  updatedTitle: string | null
  /** The school connection line in the account menu. */
  connLine: string
  statusTone: StatusTone
  isAdmin: boolean
  isDev: boolean
  mobileNavOpen: boolean
  onToggleMobileNav: () => void
  onLogout: () => void
  /** Called each time the account menu opens, so the shell can load details lazily. */
  onMenuOpen?: () => void
  hamburgerRef: React.RefObject<HTMLButtonElement | null>
  drawerRef: React.RefObject<HTMLDivElement | null>
}

function isActive(pathname: string, match: string[]): boolean {
  return match.some(m => pathname === m || pathname.startsWith(m + '/'))
}

export default function TopNav({
  pathname, fullName, initials, gradeLine, updatedLabel, updatedTitle, connLine, statusTone,
  isAdmin, isDev, mobileNavOpen, onToggleMobileNav, onLogout, onMenuOpen, hamburgerRef, drawerRef,
}: TopNavProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [showHidden, setShowHidden] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const avbRef = useRef<HTMLButtonElement>(null)

  // Sliding active tile behind the nav links.
  const linksRef = useRef<HTMLElement>(null)
  const linkEls = useRef<Array<HTMLAnchorElement | null>>([])
  const [mark, setMark] = useState<{ left: number; width: number } | null>(null)
  const [ready, setReady] = useState(false)
  const activeIdx = NAV.findIndex(n => isActive(pathname, n.match))

  const measure = useCallback(() => {
    const el = activeIdx >= 0 ? linkEls.current[activeIdx] : null
    setMark(el ? { left: el.offsetLeft, width: el.offsetWidth } : null)
  }, [activeIdx])

  useLayoutEffect(() => { measure() }, [measure])
  useEffect(() => {
    // No slide on the first paint, only on route changes after it.
    const t = requestAnimationFrame(() => setReady(true))
    window.addEventListener('resize', measure)
    if (document.fonts?.ready) void document.fonts.ready.then(measure)
    return () => { cancelAnimationFrame(t); window.removeEventListener('resize', measure) }
  }, [measure])

  // Close the account menu on route change, outside click and Escape.
  useEffect(() => { setMenuOpen(false) }, [pathname])
  useEffect(() => {
    if (!menuOpen) return
    function onDown(e: MouseEvent) {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || avbRef.current?.contains(t)) return
      setMenuOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { setMenuOpen(false); avbRef.current?.focus() }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [menuOpen])

  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>('a, button')?.focus()
  }, [menuOpen])

  const settingsOn = pathname === '/settings' || pathname.startsWith('/settings/')

  return (
    <div className="t7-navw">
      <header className="t7-nav">
        <Link href="/dashboard" className="t7-brand" aria-label="myFuturely home">
          <span className="t7-lm"><Image src="/logo.png" alt="" width={31} height={31} priority /></span>
          <span className="t7-wm">myFuturely</span>
        </Link>

        <nav className="t7-links" ref={linksRef} aria-label="Main">
          <i
            className="t7-nmk"
            aria-hidden="true"
            style={{
              display: mark ? undefined : 'none',
              width: mark?.width,
              transform: `translateX(${mark?.left ?? 0}px)`,
              transition: ready ? undefined : 'none',
            }}
          />
          {NAV.map((n, i) => {
            const on = i === activeIdx
            return (
              <Link
                key={n.href}
                href={n.href}
                ref={el => { linkEls.current[i] = el }}
                className={on ? 'on' : undefined}
                aria-current={on ? 'page' : undefined}
              >
                {n.label}
              </Link>
            )
          })}
        </nav>

        <div className="t7-r">
          {updatedLabel ? (
            <span className={`t7-upd${statusTone === 'warn' ? ' warn' : ''}`} title={updatedTitle ?? undefined}>
              <i />{updatedLabel}
            </span>
          ) : null}
          <NotificationBell variant="nav" showToasts />
          <Link href="/settings" className={`t7-ib gear${settingsOn ? ' on' : ''}`} aria-label="Settings" title="Settings">
            <GearIcon7 />
          </Link>
          <button
            ref={avbRef}
            type="button"
            className="t7-avb"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Account menu"
            onClick={() => { if (!menuOpen) onMenuOpen?.(); setMenuOpen(o => !o) }}
          >
            <span className="t7-ava">{initials}</span>
          </button>
          <button
            ref={hamburgerRef}
            type="button"
            className="t7-ham"
            aria-label={mobileNavOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={mobileNavOpen}
            onClick={onToggleMobileNav}
          >
            {mobileNavOpen ? <CloseIcon7 /> : <MenuIcon7 />}
          </button>

          {menuOpen && (
            <div className="t7-menu" ref={menuRef} role="menu" aria-label="Account">
              <div className="t7-who">
                <span className="t7-ava">{initials}</span>
                <div>
                  <b>{fullName}</b>
                  <small>{gradeLine ?? 'Student'}</small>
                </div>
              </div>
              <hr />
              <Link href="/settings" role="menuitem"><UserIcon7 />Profile</Link>
              <Link href="/settings" role="menuitem"><GearIcon7 />Settings</Link>
              <hr />
              <div className={`t7-src${statusTone === 'warn' ? ' warn' : statusTone === 'off' ? ' off' : ''}`}>
                <i /><span>{connLine}</span>
              </div>
              {isAdmin && (
                <>
                  <hr />
                  <Link href="/admin/educator-requests" role="menuitem"><ShieldIcon7 />Educator requests</Link>
                </>
              )}
              {isDev && (
                <>
                  <hr />
                  <button
                    type="button"
                    className="t7-sw"
                    role="switch"
                    aria-checked={showHidden}
                    onClick={() => setShowHidden(s => !s)}
                  >
                    Show hidden features<i />
                  </button>
                  {showHidden && HIDDEN_NAV.map(h => (
                    <Link key={h.href} href={h.href} role="menuitem" className="t7-sub">{h.label}</Link>
                  ))}
                </>
              )}
              <hr />
              <button type="button" className="t7-mi" role="menuitem" onClick={onLogout}><SignOutIcon7 />Sign out</button>
            </div>
          )}
        </div>

        {mobileNavOpen && (
          <div className="t7-drawer" ref={drawerRef} id="t7-drawer">
            {NAV.map((n, i) => (
              <Link key={n.href} href={n.href} className={i === activeIdx ? 'on' : undefined} aria-current={i === activeIdx ? 'page' : undefined}>
                {n.label}
              </Link>
            ))}
          </div>
        )}
      </header>
    </div>
  )
}
