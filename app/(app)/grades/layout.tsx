'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { api } from '@/lib/api'
import { useIsSchoolSite } from '@/components/providers/SiteModeProvider'
import { getSemester } from '@/components/v7/Throughline'
import { EyeIcon7, EyeOffIcon7 } from '@/components/v7/icons'
import { ClSafe, ClSeg, GpaHide, HANDOFF_MS, SlideMark, handOff } from './cl-motion'
import { ClError } from './cl-shared'
import {
  ClassesProvider, EMPTY_INFO, readInfoCache, writeInfoCache, type ClassesInfo,
} from './classes-context'
import '../ink-tokens.css'
import './classes.css'
import SkyHeader from '../sky/SkyHeader'
import ClassicClassesLayout from './_classic/ClassesLayout'
import { useUiLook } from '@/lib/uiLook'

type TabKey = 'grades' | 'whatif' | 'reports' | 'schedule' | 'attendance' | 'transcript' | 'teachers'

const TABS: Array<{ key: TabKey; label: string; href: string; match: string[] }> = [
  { key: 'grades',     label: 'Grades',     href: '/grades',             match: ['/grades', '/grades/classwork'] },
  { key: 'whatif',     label: 'What-If',    href: '/grades/what-if',     match: ['/grades/what-if'] },
  { key: 'reports',    label: 'Reports',    href: '/grades/progress', match: ['/grades/progress', '/grades/report-card'] },
  { key: 'schedule',   label: 'Schedule',   href: '/grades/schedule',    match: ['/grades/schedule'] },
  { key: 'attendance', label: 'Attendance', href: '/grades/attendance',  match: ['/grades/attendance'] },
  { key: 'transcript', label: 'Transcript', href: '/grades/transcript',  match: ['/grades/transcript'] },
  { key: 'teachers',   label: 'Teachers',   href: '/grades/contact',     match: ['/grades/contact'] },
]

/** Tabs whose page puts a control (switch or picker) at the right of the tab row. */
const HAS_CONTROL: TabKey[] = ['grades', 'whatif', 'reports', 'schedule']

const ORD: Record<number, string> = { 9: '9th', 10: '10th', 11: '11th', 12: '12th' }
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']

/**
 * The tab click that led here. AppShell remounts the page on every route change,
 * so the next frame reads this to slide its content in from the new tab's side.
 */
let tabNav: { from: number; to: TabKey; at: number } | null = null

function tabFor(pathname: string): TabKey | null {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return TABS.find(t => t.match.includes(p))?.key ?? null
}

function syncedLabel(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const n = new Date()
  const today = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
  return today ? t : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${t}`
}

/** Classes: the classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function GradesLayout({ children }: { children: React.ReactNode }) {
  return useUiLook() === 'sky' ? <SkyGradesLayout>{children}</SkyGradesLayout> : <ClassicClassesLayout>{children}</ClassicClassesLayout>
}

function SkyGradesLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const schoolSite = useIsSchoolSite()
  const tab = tabFor(pathname)
  // Canvas and ClassLink pages keep their own full-page look and are not part of the tabs.
  // The school site (myfuturely.app) shows the grade calculators here, without the
  // Classes frame, which reads the school portal.
  if (!tab || schoolSite) return <>{children}</>
  return <ClassesFrame tab={tab} pathname={pathname}>{children}</ClassesFrame>
}

function ClassesFrame({ tab, pathname, children }: { tab: TabKey; pathname: string; children: React.ReactNode }) {
  const router = useRouter()
  const [info, setInfo] = useState<ClassesInfo>(() => readInfoCache() ?? EMPTY_INFO)
  const [hideGpa, setHideGpa] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // Content enters from the side of the tab it came to: from-r when moving right.
  const [enter] = useState(() => {
    const h = tabNav
    if (!h || h.to !== tab || Date.now() - h.at > HANDOFF_MS) return ''
    const to = TABS.findIndex(t => t.key === tab)
    return to > h.from ? ' from-r' : to < h.from ? ' from-l' : ''
  })
  useEffect(() => { tabNav = null }, [])

  useEffect(() => {
    try { setHideGpa(localStorage.getItem('ns_hide_gpa') === '1') } catch { /* storage blocked */ }
  }, [])

  useEffect(() => {
    let alive = true
    const merge = (patch: Partial<ClassesInfo>) => {
      if (!alive) return
      setInfo(prev => { const next = { ...prev, ...patch }; writeInfoCache(next); return next })
    }
    api.me()
      .then(d => merge({
        gradeLevel: d.profile?.gradeLevel ?? null,
        graduationYear: d.profile?.graduationYear ?? null,
        classCount: d.stats?.totalCourses ?? d.courses?.length ?? null,
      }))
      .catch(() => { /* header falls back to what it knows */ })
    api.portalGpa()
      .then(g => merge({ weightedGpa: g.weightedGpa, unweightedGpa: g.unweightedGpa, gpaCourseCount: g.courseCount ?? 0 }))
      .catch(() => { /* shown as a dash */ })
    api.portalStatus()
      .then(s => merge({ syncedAt: s.lastSynced }))
      .catch(() => { /* no sync line */ })
    return () => { alive = false }
  }, [])

  const sem = getSemester()
  const grade = info.gradeLevel
  const synced = syncedLabel(info.syncedAt)
  const count = info.classCount
  const parts: string[] = []
  if (count != null && count > 0) parts.push(`${count < WORDS.length ? WORDS[count] : count} ${count === 1 ? 'class' : 'classes'}`)
  if (synced) parts.push(`synced ${synced}`)
  const subline = parts.length ? `${parts.join(', ')}.` : ''
  const lower = sem.term.toLowerCase()
  const crumb = `${grade && ORD[grade] ? `${ORD[grade]} grade, ${lower}` : `${sem.term} semester`} · week ${sem.current} of ${sem.weeks}`

  const gpaText = (n: number | null) => (n == null ? '-' : n.toFixed(2))
  const hasGpa = info.weightedGpa != null || info.unweightedGpa != null
  const hasControl = HAS_CONTROL.includes(tab)
  const onReports = tab === 'reports'

  function toggleGpa() {
    const next = !hideGpa
    setHideGpa(next)
    try { localStorage.setItem('ns_hide_gpa', next ? '1' : '0') } catch { /* storage blocked */ }
  }

  return (
    <div className={`cl-page${hideGpa ? ' cl-hid' : ''}`}>
      <SkyHeader variant="compact" until=".cl-tabr" />
      <div className="cl-ph">
        <div className="cl-ph-t">
          <h1>Classes</h1>
          {/* Always there, so the page does not move down when the class count and sync time arrive. */}
          <p>{subline || '\u00a0'}</p>
          <p className="cl-crumb">{crumb}</p>
        </div>
        <div className="cl-gpa">
          <div><small>Cumulative weighted</small><GpaHide as="b" hidden={hideGpa} text={gpaText(info.weightedGpa)} /></div>
          <div><small>Cumulative unweighted</small><GpaHide as="b" hidden={hideGpa} text={gpaText(info.unweightedGpa)} /></div>
          {hasGpa ? (
            <button
              type="button"
              className="cl-eye"
              onClick={toggleGpa}
              aria-pressed={hideGpa}
              aria-label={hideGpa ? 'Show GPA' : 'Hide GPA'}
            >
              {hideGpa ? <EyeOffIcon7 /> : <EyeIcon7 />}
            </button>
          ) : null}
          {tab !== 'whatif' ? (
            <button type="button" className="cl-pill" onClick={() => router.push('/grades/what-if')}>Open what-if</button>
          ) : null}
        </div>
      </div>

      <div className="cl-tabr">
        <nav className="cl-tabs" aria-label="Classes sections">
          {TABS.map(t => (
            <Link
              key={t.key}
              href={t.href}
              className={t.key === tab ? 'on' : undefined}
              aria-current={t.key === tab ? 'page' : undefined}
              onClick={() => {
                if (t.key === tab) return
                handOff('cl-tabs')
                tabNav = { from: TABS.findIndex(x => x.key === tab), to: t.key, at: Date.now() }
              }}
            >
              {t.label}
            </Link>
          ))}
          <SlideMark group="cl-tabs" active={tab} dur="--td-dur-panel" className="cl-tabs-mk" />
        </nav>
        {hasControl ? (
          <div className="cl-ctl" ref={setSlot}>
            {onReports ? (
              <ClSeg
                group="cl-report"
                label="Report type"
                value={pathname.startsWith('/grades/progress') ? '/grades/progress' : '/grades/report-card'}
                options={[{ value: '/grades/progress', label: 'Progress' }, { value: '/grades/report-card', label: 'Report card' }]}
                onChange={href => { handOff('cl-report'); router.push(href) }}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      <ClassesProvider value={{ info, hideGpa, slot }}>
        <div className={`cl-body${enter}`}>
          {/* A tab that fails shows a retry card here; the header, tabs and the rest of the app stay up. */}
          <ClSafe name={`The ${tab} tab`} fallback={retry => <ClError message="This tab ran into a problem." onRetry={retry} />}>
            {children}
          </ClSafe>
        </div>
      </ClassesProvider>
    </div>
  )
}
