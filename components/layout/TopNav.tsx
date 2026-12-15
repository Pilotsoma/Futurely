'use client'

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import NotificationBell from '@/components/ui/NotificationBell'
import { useAiEnabled } from '@/components/providers/SiteModeProvider'
import {
  GearIcon7, SignOutIcon7, UserIcon7, ShieldIcon7, TodayIcon7, ClassesIcon7, PlanIcon7, FutureIcon7, ChatIcon7,
  CalcIcon7, ToolsIcon7,
} from '@/components/v7/icons'

/** `ai` items are left out on the school site (myfuturely.app), which has no AI features. */
export interface NavItem { href: string; label: string; tab: string; match: string[]; Icon: React.ComponentType; ai?: boolean }

// `tab` is the shorter label on the phone tab bar.
const NAV: NavItem[] = [
  { href: '/dashboard', label: 'Today', tab: 'Today', match: ['/dashboard'], Icon: TodayIcon7 },
  { href: '/grades', label: 'Classes', tab: 'Classes', match: ['/grades'], Icon: ClassesIcon7 },
  { href: '/planner', label: 'Plan', tab: 'Plan', match: ['/planner'], Icon: PlanIcon7 },
  { href: '/colleges', label: 'My Future', tab: 'My Future', match: ['/colleges', '/roadmap'], Icon: FutureIcon7 },
  { href: '/ai', label: 'Futurely AI', tab: 'AI', match: ['/ai'], Icon: ChatIcon7, ai: true },
]

// The school site (myfuturely.app) has no school portal, so Classes becomes the
// grade calculators, and Tools takes the place of the AI tab.
const SCHOOL_NAV: NavItem[] = [
  { href: '/dashboard', label: 'Today', tab: 'Today', match: ['/dashboard'], Icon: TodayIcon7 },
  { href: '/grades', label: 'Grades', tab: 'Grades', match: ['/grades'], Icon: CalcIcon7 },
  { href: '/planner', label: 'Plan', tab: 'Plan', match: ['/planner'], Icon: PlanIcon7 },
  { href: '/colleges', label: 'My Future', tab: 'My Future', match: ['/colleges', '/roadmap'], Icon: FutureIcon7 },
  { href: '/tools', label: 'Tools', tab: 'Tools', match: ['/tools'], Icon: ToolsIcon7 },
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
  onLogout: () => void
  /** Called each time the account menu opens, so the shell can load details lazily. */
  onMenuOpen?: () => void
  /** The parent portal passes its own tabs, home and settings. Defaults are the student app's. */
  nav?: NavItem[]
  homeHref?: string
  settingsHref?: string
  /** False where Settings is already a tab, or there are no notifications. */
  showGear?: boolean
  showBell?: boolean
}

function isActive(pathname: string, match: string[]): boolean {
  return match.some(m => pathname === m || pathname.startsWith(m + '/'))
}

export default function TopNav({
  pathname, fullName, initials, gradeLine, updatedLabel, updatedTitle, connLine, statusTone,
  isAdmin, isDev, onLogout, onMenuOpen,
  nav: navProp, homeHref = '/dashboard', settingsHref = '/settings', showGear = true, showBell = true,
}: TopNavProps) {
  const aiEnabled = useAiEnabled()
  const allNav = navProp ?? (aiEnabled ? NAV : SCHOOL_NAV)
  const nav = aiEnabled ? allNav : allNav.filter(n => !n.ai)
  const [menuOpen, setMenuOpen] = useState(false)
  const [showHidden, setShowHidden] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const avbRef = useRef<HTMLButtonElement>(null)

  // Sliding active tile behind the nav links.
  const linksRef = useRef<HTMLElement>(null)
  const linkEls = useRef<Array<HTMLAnchorElement | null>>([])
  const [mark, setMark] = useState<{ left: number; width: number } | null>(null)
  const [ready, setReady] = useState(false)
  const activeIdx = nav.findIndex(n => isActive(pathname, n.match))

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

  // The light nav gets its blur and hairline only once the page has scrolled (v7.css, data-scrolled).
  const navwRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onScroll = () => navwRef.current?.toggleAttribute('data-scrolled', window.scrollY > 4)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const settingsOn = pathname === settingsHref || pathname.startsWith(settingsHref + '/')

  return (
    <div className="t7-navw" ref={navwRef}>
      <header className="t7-nav">
        <Link href={homeHref} className="t7-brand" aria-label="myFuturely home">
          <span className="t7-lm"><Image src="/logo.png" alt="" width={31} height={31} priority /></span>
          <span className="t7-wm">myFuturely</span>
          {/* The school site (myfuturely.app) says so, quietly, next to the name. */}
          {!aiEnabled && <span className="t7-school" title="School version of myFuturely">School</span>}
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
          {nav.map((n, i) => {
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
          {showBell && <NotificationBell variant="nav" showToasts />}
          {showGear && (
            <Link href={settingsHref} className={`t7-ib gear${settingsOn ? ' on' : ''}`} aria-label="Settings" title="Settings">
              <GearIcon7 />
            </Link>
          )}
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
              <Link href={settingsHref} role="menuitem"><UserIcon7 />Profile</Link>
              <Link href={settingsHref} role="menuitem"><GearIcon7 />Settings</Link>
              {connLine && (
                <>
                  <hr />
                  <div className={`t7-src${statusTone === 'warn' ? ' warn' : statusTone === 'off' ? ' off' : ''}`}>
                    <i /><span>{connLine}</span>
                  </div>
                </>
              )}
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

      </header>

      <nav className="t7-tbar" aria-label="Main">
        {nav.map(({ href, tab, match, Icon }) => {
          const on = isActive(pathname, match)
          return (
            <Link key={href} href={href} className={on ? 'on' : undefined} aria-current={on ? 'page' : undefined}>
              <Icon />{tab}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
