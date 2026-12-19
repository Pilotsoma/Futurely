'use client'

// Roadmap tab, sky look only (Settings → Appearance; lib/uiLook.ts). The classic look keeps RoadmapTab.tsx.
// Same data as the classic tab (api.roadmap, the profile, saved colleges) plus the transcript for the
// per-year numbers. Styles: future-sky.css (mfs- classes).

import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { api, type CollegeListItem, type RoadmapData, type StudentData } from '@/lib/api'
import { getSemester } from '@/components/v7/Throughline'
import { CheckIcon7, WarnIcon7 } from '@/components/v7/icons'
import { ORD, fmtGpa, fmtNum, fmtShort } from './shared'
import { useAiEnabled, useIsSchoolSite } from '@/components/providers/SiteModeProvider'
import { gpaNumber, useMyGpa, UNWEIGHTED_MAX } from '@/lib/myGpa'
import { avgToLetter, detectLevel } from '../grades/gpa-math'

// Same plan as RoadmapTab.tsx (see the note there): the minimums of the standard 26-credit plan.
const CATEGORY_PLAN: Array<{ key: string; label: string; short: string; min: number }> = [
  { key: 'English', label: 'English', short: 'English', min: 4 },
  { key: 'Math', label: 'Math', short: 'Math', min: 4 },
  { key: 'Science', label: 'Science', short: 'Science', min: 4 },
  { key: 'Social Studies', label: 'Social studies', short: 'Social studies', min: 3 },
  { key: 'Language', label: 'Languages', short: 'Languages', min: 2 },
  { key: 'PE / Health', label: 'PE and health', short: 'PE', min: 1 },
  { key: 'Fine Arts', label: 'Fine arts', short: 'Fine arts', min: 1 },
]
const PLAN_MIN_TOTAL = CATEGORY_PLAN.reduce((sum, c) => sum + c.min, 0)

const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }
const FINALS = /\b(final|finals|midterm|exam|eoc|semester test)\b/i
const BIG_WORK = /\b(test|exam|final|essay|project|paper|presentation|lab report)\b/i
const COLLEGE_DEADLINE = /\b(application|apply|early action|early decision|common app|fafsa|css profile|scholarship|deadline)\b/i
const POINTS: Record<string, number> = { A: 4, B: 3, C: 2, D: 1, F: 0 }

interface Props {
  me: StudentData | null
  colleges: CollegeListItem[] | null
  onOpenColleges: () => void
}

type TranscriptSemester = { year: string; semester: string; courses: Array<{ name: string; grade: string; credits: string }> }
interface YearStats { credits: number; gpa: number | null; advanced: number; courses: number }
interface KeyDate { key: string; date: Date; text: string; tag: string }
interface ActionRow { key: string; title: string; sub: string; label: string; href?: string; onClick?: () => void }

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function dueLabel(iso: string, today: Date): string {
  const due = new Date(iso)
  const days = Math.round((startOfDay(due).getTime() - startOfDay(today).getTime()) / 86_400_000)
  if (days <= 0) return 'Due today'
  if (days === 1) return 'Due tomorrow'
  if (days < 7) return `Due ${due.toLocaleDateString([], { weekday: 'long' })}`
  return `Due ${fmtShort(due)}`
}

/** "2025-2026" → 2026, the year the school year ends. */
function endYear(label: string): number | null {
  const m = /(\d{4})\D+(\d{2,4})/.exec(label)
  if (m) {
    const a = Number(m[1])
    return m[2].length === 2 ? Math.floor(a / 100) * 100 + Number(m[2]) : Number(m[2])
  }
  const one = /(\d{4})/.exec(label)
  return one ? Number(one[1]) : null
}

/** A transcript grade ("93", "A-", "P") as regular 4.0-scale points, or null when it is not graded. */
function gradePoints(raw: string): number | null {
  const t = (raw ?? '').trim().toUpperCase()
  if (!t) return null
  const n = parseFloat(t)
  if (Number.isFinite(n)) return POINTS[avgToLetter(n)] ?? null
  const l = t[0]
  return l in POINTS ? POINTS[l] : null
}

/** Credits, unweighted GPA and AP/honors count per grade (9 to 12), from the transcript. */
function statsByGrade(semesters: TranscriptSemester[], gradeLevel: number, curEnd: number): Record<number, YearStats> {
  const out: Record<number, YearStats> = {}
  const acc: Record<number, { credits: number; pts: number; ptsCr: number; adv: Set<string>; names: Set<string> }> = {}
  for (const s of semesters) {
    const e = endYear(s.year)
    if (e === null) continue
    const g = gradeLevel - (curEnd - e)
    if (g < 9 || g > 12) continue
    const a = (acc[g] ??= { credits: 0, pts: 0, ptsCr: 0, adv: new Set(), names: new Set() })
    for (const c of s.courses) {
      const cr = parseFloat(c.credits)
      const credits = Number.isFinite(cr) && cr > 0 ? cr : 0
      a.credits += credits
      const p = gradePoints(c.grade)
      if (p !== null) {
        const w = credits > 0 ? credits : 0.5
        a.pts += p * w
        a.ptsCr += w
      }
      const name = c.name.trim()
      a.names.add(name)
      if (detectLevel(name) !== 'Regular') a.adv.add(name)
    }
  }
  for (const [g, a] of Object.entries(acc)) {
    out[Number(g)] = { credits: a.credits, gpa: a.ptsCr > 0 ? a.pts / a.ptsCr : null, advanced: a.adv.size, courses: a.names.size }
  }
  return out
}

function Arrow(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8h9M9 4.5 12.5 8 9 11.5" />
    </svg>
  )
}

function Skeleton(): React.JSX.Element {
  return (
    <>
      <div className="mfs-card mfs-sum" aria-hidden="true">
        <div className="mfs-sum-top">
          <div className="mfs-sk" style={{ width: 116, height: 116, borderRadius: '50%' }} />
          <div style={{ display: 'grid', gap: 10, flex: 1 }}>
            <div className="mfs-sk" style={{ width: '50%', height: 22 }} />
            <div className="mfs-sk" style={{ width: '35%', height: 14 }} />
          </div>
        </div>
        <div className="mfs-crg">
          {[0, 1, 2, 3, 4, 5, 6, 7].map(i => <div key={i} className="mfs-sk" style={{ height: 12 }} />)}
        </div>
      </div>
      <div className="mfs-card mfs-yrs" aria-hidden="true">
        <div className="mfs-sk" style={{ width: 140, height: 18, marginBottom: 40 }} />
        <div className="mfs-sk" style={{ height: 110 }} />
      </div>
    </>
  )
}

export default function SkyRoadmapTab({ me, colleges, onOpenColleges }: Props): React.JSX.Element {
  const [data, setData] = useState<RoadmapData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [semesters, setSemesters] = useState<TranscriptSemester[] | null>(null)
  const [transcriptDone, setTranscriptDone] = useState(false)

  const aiEnabled = useAiEnabled()
  const schoolSite = useIsSchoolSite()
  const [myGpa] = useMyGpa()
  const hasOwnGpa = gpaNumber(myGpa.unweighted, UNWEIGHTED_MAX) !== null

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    api.roadmap()
      .then(d => { if (alive) setData(d) })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : 'Failed to load roadmap') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [attempt])

  useEffect(() => {
    if (schoolSite) { setTranscriptDone(true); return }
    let alive = true
    api.portalTranscript()
      .then(r => { if (alive) setSemesters(r.transcript.semesters ?? []) })
      .catch(() => {})
      .finally(() => { if (alive) setTranscriptDone(true) })
    return () => { alive = false }
  }, [schoolSite])

  const today = useMemo(() => new Date(), [])
  const sem = useMemo(() => getSemester(today), [today])
  const midnight = startOfDay(today)
  // The school year that is on now, by the year it ends (summer counts as the next one).
  const curEnd = today.getMonth() > 4 || (today.getMonth() === 4 && today.getDate() > 30) ? today.getFullYear() + 1 : today.getFullYear()
  const yearStart = new Date(curEnd - 1, 7, 15)
  const yearEnd = new Date(curEnd, 4, 30)
  const yearFrac = Math.min(0.98, Math.max(0.02, (today.getTime() - yearStart.getTime()) / (yearEnd.getTime() - yearStart.getTime())))

  const grade = data ? Math.min(12, Math.max(9, data.gradeLevel)) : 12
  const gradYear = data?.graduationYear ?? me?.profile?.graduationYear ?? null
  const byGrade = useMemo(
    () => (data && semesters ? statsByGrade(semesters, Math.min(12, Math.max(9, data.gradeLevel)), curEnd) : {}),
    [data, semesters, curEnd],
  )

  const assignments = me?.assignments

  // Key dates ahead this semester: finals, college deadlines, big work, then the semester end.
  const keyDates = useMemo<KeyDate[]>(() => {
    const upcoming = (assignments ?? []).filter(a => !a.completed && new Date(a.dueDate) >= midnight)
    const tagOf = (title: string): string | null =>
      COLLEGE_DEADLINE.test(title) ? 'College' : FINALS.test(title) ? 'Final' : null
    const deadlines = upcoming
      .filter(a => tagOf(a.title) !== null && (COLLEGE_DEADLINE.test(a.title) || new Date(a.dueDate) <= sem.end))
      .map(a => ({ key: `k${a.id}`, date: new Date(a.dueDate), text: a.title, tag: tagOf(a.title) as string }))
    const taken = new Set(deadlines.map(d => d.key))
    const big = upcoming
      .filter(a => !taken.has(`k${a.id}`) && new Date(a.dueDate) <= sem.end && (a.priority === 'HIGH' || BIG_WORK.test(a.title)))
      .map(a => ({ key: `k${a.id}`, date: new Date(a.dueDate), text: a.title, tag: 'Due' }))
    const rows = [...deadlines, ...big].sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, 4)
    if (sem.end >= midnight) rows.push({ key: 'end', date: sem.end, text: `${sem.term} semester ends`, tag: 'School' })
    return rows
  }, [assignments, sem, midnight])

  const actions = useMemo<ActionRow[]>(() => {
    const out: ActionRow[] = []
    const nextWork = (assignments ?? [])
      .filter(a => !a.completed && new Date(a.dueDate) >= midnight)
      .sort((a, b) => {
        const byDay = startOfDay(new Date(a.dueDate)).getTime() - startOfDay(new Date(b.dueDate)).getTime()
        if (byDay !== 0) return byDay
        return (PRIORITY_RANK[(a.priority ?? '').toUpperCase()] ?? 3) - (PRIORITY_RANK[(b.priority ?? '').toUpperCase()] ?? 3)
      })[0]
    if (nextWork) {
      out.push({ key: 'work', title: `Next due: ${nextWork.title}`, sub: `${nextWork.subject}. ${dueLabel(nextWork.dueDate, today)}.`, label: 'Open Plan', href: '/planner' })
    }
    const graded = schoolSite ? [] : (me?.courses ?? []).filter(c => c.grade && c.grade.percentage > 0)
    const lowest = [...graded].sort((a, b) => (a.grade?.percentage ?? 0) - (b.grade?.percentage ?? 0))[0]
    if (lowest?.grade && lowest.grade.percentage < 90) {
      out.push({ key: 'class', title: `Bring ${lowest.name} up from ${Math.round(lowest.grade.percentage)}%`, sub: 'Your lowest class right now. Try scores in What-If.', label: 'Open What-If', href: '/grades/what-if' })
    }
    if (colleges) {
      if (colleges.length === 0) {
        out.push({ key: 'college', title: 'Save the colleges you want to apply to', sub: 'Your list is empty. Search by name and add a few.', label: 'Open Colleges', onClick: onOpenColleges })
      } else if (schoolSite && !hasOwnGpa && !me?.profile?.satScore) {
        out.push({ key: 'nums', title: 'Add your GPA and SAT', sub: 'Your chances at each saved college come from them.', label: 'Open Colleges', onClick: onOpenColleges })
      } else if (!schoolSite && !me?.profile?.satScore) {
        out.push({ key: 'sat', title: 'Add your SAT score', sub: 'Scores for your saved colleges use your SAT once you add it.', label: 'Open Settings', href: '/settings#academic' })
      } else {
        const reach = colleges.filter(c => c.label === 'Reach' || c.label === 'Far Reach').length
        out.push({
          key: 'college', title: 'Review your college list',
          sub: `${colleges.length} saved${reach > 0 ? `, ${reach} ${reach === 1 ? 'is a reach' : 'are reaches'}` : ''}.${aiEnabled ? ' Open a college for its action steps.' : ''}`,
          label: 'Open Colleges', onClick: onOpenColleges,
        })
      }
    }
    return out
  }, [assignments, me, colleges, midnight, today, onOpenColleges, aiEnabled, schoolSite, hasOwnGpa])

  if (loading) return <div className="mfs"><Skeleton /></div>

  if (error || !data) {
    return (
      <div className="mfs">
        <div className="mfs-note warn" role="alert">
          <WarnIcon7 /><span>We could not load your roadmap.</span>
          <button type="button" className="t7-btn sm mfs-pill" onClick={() => setAttempt(n => n + 1)}>Try again</button>
        </div>
      </div>
    )
  }

  const { percentComplete, creditsCompleted, creditsRequired, creditsByCategory } = data
  const weighted = fmtGpa(data.weightedGpa)
  const unweighted = fmtGpa(data.unweightedGpa)
  const hasNoCredits = creditsCompleted === 0 && Object.values(creditsByCategory).every(v => v === 0)
  const creditsLeft = Math.max(0, creditsRequired - creditsCompleted)

  const R = 50
  const CI = 2 * Math.PI * R
  const pct = Math.min(Math.max(percentComplete, 0), 100)

  // Credits by category, the same split as the classic tab.
  const electivesNeeded = Math.max(0, creditsRequired - PLAN_MIN_TOTAL)
  const planKeys = new Set(CATEGORY_PLAN.map(c => c.key))
  const overflow = CATEGORY_PLAN.reduce((sum, c) => sum + Math.max(0, (creditsByCategory[c.key] ?? 0) - c.min), 0)
  const extraEarned = Object.entries(creditsByCategory).filter(([k]) => !planKeys.has(k)).reduce((sum, [, v]) => sum + v, overflow)
  const rows: Array<{ label: string; short: string; earned: number; need: number | null }> = CATEGORY_PLAN.map(c => ({
    label: c.label, short: c.short, earned: Math.min(creditsByCategory[c.key] ?? 0, c.min), need: c.min,
  }))
  if (electivesNeeded > 0 || extraEarned > 0) {
    rows.push({ label: 'Electives', short: 'Electives', earned: electivesNeeded > 0 ? Math.min(extraEarned, electivesNeeded) : extraEarned, need: electivesNeeded > 0 ? electivesNeeded : null })
  }
  const remaining = rows
    .filter(r => r.need !== null && r.need - r.earned > 0.001)
    .map(r => ({ label: r.short, left: (r.need as number) - r.earned }))

  // Four years
  const years = [9, 10, 11, 12].map(g => ({
    g,
    kind: g < grade ? 'past' : g === grade ? 'cur' : 'next',
    label: `${curEnd - (grade - g) - 1}-${String(curEnd - (grade - g)).slice(2)}`,
    stats: byGrade[g] as YearStats | undefined,
  }))

  return (
    <div className="mfs">
      {!schoolSite && (
        <section className="mfs-card mfs-sum" aria-label="Progress toward graduation">
          <div className="mfs-sum-top">
            <div className="mfs-ring" role="img" aria-label={`${pct} percent of the way to graduation`}>
              <svg viewBox="0 0 116 116" aria-hidden="true">
                <circle cx="58" cy="58" r={R} fill="none" stroke="var(--b100)" strokeWidth="10" />
                {pct > 0 ? (
                  <circle className="arc" cx="58" cy="58" r={R} fill="none" stroke="var(--blue)" strokeWidth="10"
                    strokeLinecap="round" strokeDasharray={`${((CI * pct) / 100).toFixed(1)} ${CI.toFixed(1)}`} />
                ) : null}
              </svg>
              <b className="mfs-n">{pct}<small>%</small></b>
            </div>
            <div className="mfs-sum-txt">
              <h2>
                <span className="mfs-n">{pct}%</span> to graduation
                {!hasNoCredits ? (
                  <>
                    <span className="mfs-dot" aria-hidden="true">·</span>
                    {creditsLeft > 0 ? <><span className="mfs-n">{fmtNum(creditsLeft)}</span> {creditsLeft === 1 ? 'credit' : 'credits'} left</> : 'all credits earned'}
                  </>
                ) : null}
              </h2>
              <p><span className="mfs-n">{fmtNum(creditsCompleted)}</span> of <span className="mfs-n">{fmtNum(creditsRequired)}</span> credits earned{gradYear ? `. Class of ${gradYear}` : ''}.</p>
              {!hasNoCredits && remaining.length > 0 ? (
                <ul className="mfs-left" aria-label="Credits still needed">
                  {remaining.map(r => <li key={r.label}>{r.label} <span className="mfs-n">{fmtNum(r.left)}</span></li>)}
                </ul>
              ) : null}
            </div>
            {weighted !== null || unweighted !== null ? (
              <dl className="mfs-gpa">
                {unweighted !== null ? <div><dt>Unweighted GPA</dt><dd className="mfs-n">{unweighted}</dd></div> : null}
                {weighted !== null ? <div><dt>Weighted GPA</dt><dd className="mfs-n">{weighted}</dd></div> : null}
              </dl>
            ) : null}
          </div>

          {hasNoCredits ? (
            <p className="mfs-fine">Connect your school account in <Link href="/settings">Settings</Link> to see your credits here.</p>
          ) : (
            <div>
              <div className="mfs-sub-h"><h3>Credits by category</h3><span>Each block is one credit</span></div>
              <div className="mfs-crg">
                {rows.map(r => {
                  const open = r.need !== null && r.need - r.earned > 0.001
                  const units = r.need === null ? Math.max(1, Math.ceil(r.earned)) : Math.max(1, Math.ceil(r.need))
                  return (
                    <div className={`mfs-cb${open ? ' open' : ' done'}`} key={r.label}>
                      <span className="mfs-cb-l">
                        {open ? null : <CheckIcon7 />}{r.label}
                      </span>
                      <div className="tr" style={{ '--u': units } as React.CSSProperties} aria-hidden="true">
                        {Array.from({ length: units }, (_, i) => <i key={i} style={{ '--f': Math.min(1, Math.max(0, r.earned - i)) } as React.CSSProperties} />)}
                      </div>
                      <span className="mfs-cb-n mfs-n">
                        {fmtNum(r.earned)}{r.need !== null ? <span> / {fmtNum(r.need)}</span> : null}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </section>
      )}

      <section className="mfs-card mfs-yrs" aria-labelledby="mfs-yrs-h">
        <div className="mfs-sub-h">
          <h2 id="mfs-yrs-h">Your four years</h2>
          {!schoolSite ? <span>From your transcript</span> : null}
        </div>

        <ol className="mfs-tl" style={{ '--now': `${yearFrac * 100}%` } as React.CSSProperties}>
          {years.map(y => (
            <li key={y.g} className={`mfs-yr ${y.kind}`}>
              <span className="mfs-yr-line" aria-hidden="true">{y.kind === 'cur' ? <i className="fill" /> : null}</span>
              <span className="mfs-yr-dot" aria-hidden="true" />
              {y.kind === 'cur' ? (
                <span className="mfs-now" aria-hidden="true"><i /><b>Today, {fmtShort(today)}</b></span>
              ) : null}
              <div className="mfs-yr-h">
                <b>{ORD[y.g]}</b>
                <span className="mfs-n">{y.label}</span>
              </div>
              {y.kind === 'cur' ? <p className="mfs-yr-now">{sem.term}, week <span className="mfs-n">{sem.current}</span> of <span className="mfs-n">{sem.weeks}</span></p> : null}
              {y.kind === 'next' ? (
                <p className="mfs-yr-none">Ahead</p>
              ) : !transcriptDone ? (
                <div className="mfs-yr-sk" aria-hidden="true"><div className="mfs-sk" style={{ height: 12, width: '70%' }} /><div className="mfs-sk" style={{ height: 12, width: '55%' }} /></div>
              ) : y.stats ? (
                <dl className="mfs-yr-st">
                  <div><dt>Credits</dt><dd className="mfs-n">{fmtNum(Math.round(y.stats.credits * 100) / 100)}</dd></div>
                  {y.stats.gpa !== null ? (
                    <div><dt title="Unweighted, from this year's transcript grades">GPA</dt><dd className="mfs-n">{y.stats.gpa.toFixed(2)}</dd></div>
                  ) : null}
                  <div><dt>AP / honors</dt><dd className="mfs-n">{y.stats.advanced}</dd></div>
                </dl>
              ) : (
                <p className="mfs-yr-none">{y.kind === 'cur' ? 'Nothing on your transcript yet' : 'No transcript data'}</p>
              )}
              {y.kind === 'past' && y.stats ? <span className="mfs-yr-done"><CheckIcon7 />Complete</span> : null}
            </li>
          ))}
          <li className="mfs-yr end">
            <span className="mfs-yr-dot" aria-hidden="true" />
            <div className="mfs-yr-h">
              <b>Graduation</b>
              {gradYear ? <span>June <span className="mfs-n">{gradYear}</span></span> : null}
            </div>
            {creditsRequired ? <p className="mfs-yr-none"><span className="mfs-n">{fmtNum(creditsRequired)}</span> credits needed</p> : null}
          </li>
        </ol>
      </section>

      <section className="mfs-card mfs-ahead" aria-labelledby="mfs-ahead-h">
        <div className="mfs-sub-h">
          <h2 id="mfs-ahead-h">{ORD[grade]} grade, {sem.term.toLowerCase()}: what is ahead</h2>
          <span><span className="mfs-n">{sem.daysLeft}</span> {sem.daysLeft === 1 ? 'day' : 'days'} left in the semester</span>
        </div>
        <div className="mfs-ahead-g">
          <div>
            <h3>Key dates</h3>
            <ul className="mfs-kd">
              {keyDates.map(k => (
                <li key={k.key}>
                  <time className="mfs-n" dateTime={k.date.toISOString()}>{fmtShort(k.date)}</time>
                  <span className="mfs-kd-t">{k.text}</span>
                  <span className={`mfs-tag t-${k.tag.toLowerCase()}`}>{k.tag}</span>
                </li>
              ))}
            </ul>
            {keyDates.length <= 1 ? <p className="mfs-fine">No finals or college deadlines on your list yet. They show here once they are in Plan.</p> : null}
          </div>
          <div>
            <h3>Next actions</h3>
            {actions.length > 0 ? (
              <ul className="mfs-na">
                {actions.map(a => (
                  <li key={a.key}>
                    <div><b>{a.title}</b><span>{a.sub}</span></div>
                    {a.href
                      ? <Link href={a.href} className="t7-btn sm mfs-pill">{a.label}<Arrow /></Link>
                      : <button type="button" className="t7-btn sm mfs-pill" onClick={a.onClick}>{a.label}<Arrow /></button>}
                  </li>
                ))}
              </ul>
            ) : <p className="mfs-fine">Nothing needs you right now.</p>}
          </div>
        </div>
      </section>
    </div>
  )
}
