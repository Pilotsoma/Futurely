'use client'

import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { api, type CollegeListItem, type RoadmapData, type StudentData } from '@/lib/api'
import { getSemester } from '@/components/v7/Throughline'
import { CheckIcon7, WarnIcon7 } from '@/components/v7/icons'
import { MON, ORD, STAGE, fmtGpa, fmtNum, fmtShort, noDash } from './shared'
import { useAiEnabled, useIsSchoolSite } from '@/components/providers/SiteModeProvider'
import { gpaNumber, useMyGpa, UNWEIGHTED_MAX } from '@/lib/myGpa'

// ponytail: the API returns earned credits per category but not what each
// category needs, and HAC shows only the plan's name (e.g. "FHSPE - Foundation
// HS Program w/ Endorsement"), not its requirements. These are the minimums of
// that plan, Texas's standard 26-credit plan, the
// same numbers the backend uses for its own gap labels (roadmapInsights.ts,
// CATEGORY_MINIMUMS). Electives take whatever is left of creditsRequired.
// Replace with the district graduation plan when the API exposes one.
const CATEGORY_PLAN: Array<{ key: string; label: string; min: number }> = [
  { key: 'English', label: 'English', min: 4 },
  { key: 'Math', label: 'Math', min: 4 },
  { key: 'Science', label: 'Science', min: 4 },
  { key: 'Social Studies', label: 'Social studies', min: 3 },
  { key: 'Language', label: 'Languages', min: 2 },
  { key: 'PE / Health', label: 'PE and health', min: 1 },
  { key: 'Fine Arts', label: 'Fine arts', min: 1 },
]
const PLAN_MIN_TOTAL = CATEGORY_PLAN.reduce((sum, c) => sum + c.min, 0)

interface Props {
  me: StudentData | null
  colleges: CollegeListItem[] | null
  onOpenColleges: () => void
}

interface Station {
  key: string
  kind: 'past' | 'cur' | 'nx' | 'end'
  label: string
  theme: string
  goal?: string
  /** Graduation only: credits required, shown as "26 credits" with the number in Geist. */
  credits?: string
  /** True when the year is behind the student (done = grade < gradeLevel). */
  complete?: boolean
  fr: number
}

interface MilestoneRow { key: string; date: Date; text: string; done: boolean }
interface ActionRow { key: string; title: string; sub: string; label: string; href?: string; onClick?: () => void }

const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }
const BIG_WORK = /\b(test|exam|final|essay|project|paper|presentation|lab report)\b/i

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function dueLabel(iso: string, today: Date): string {
  const due = new Date(iso)
  const days = Math.round((startOfDay(due).getTime() - startOfDay(today).getTime()) / 86_400_000)
  if (days <= 0) return `Due today at ${due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  if (days === 1) return 'Due tomorrow'
  if (days < 7) return `Due ${due.toLocaleDateString([], { weekday: 'long' })}`
  return `Due ${fmtShort(due)}`
}

function SkeletonPanels(): React.JSX.Element {
  return (
    <>
      <div className="t7-panel mf-gb" aria-hidden="true">
        <div className="mf-rg">
          <div className="mf-sk" style={{ width: 132, height: 132, borderRadius: '50%' }} />
          <div style={{ display: 'grid', gap: 10 }}>
            <div className="mf-sk" style={{ width: 200, height: 22 }} />
            <div className="mf-sk" style={{ width: 160, height: 14 }} />
          </div>
        </div>
        <div className="mf-gp">
          <div className="mf-sk" style={{ width: 90, height: 48 }} />
          <div className="mf-sk" style={{ width: 90, height: 48 }} />
        </div>
        <div style={{ display: 'grid', gap: 12 }}>
          {[0, 1, 2, 3].map(i => <div key={i} className="mf-sk" style={{ height: 12 }} />)}
        </div>
      </div>
      <div className="t7-panel mf-tl" aria-hidden="true">
        <div className="mf-sk" style={{ width: 140, height: 20, marginBottom: 56 }} />
        <div className="mf-sk" style={{ height: 120 }} />
      </div>
    </>
  )
}

export default function RoadmapTab({ me, colleges, onOpenColleges }: Props): React.JSX.Element {
  const [data, setData] = useState<RoadmapData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  // Personalized goals load separately from the fast structured-data fetch, so
  // the tab renders at once with the standard goals and swaps in the AI ones a
  // few seconds later.
  const [personalized, setPersonalized] = useState<RoadmapData['milestones'] | null>(null)
  const [personalizing, setPersonalizing] = useState(false)
  // The school site (myfuturely.app) has no AI features: it keeps the standard goals.
  const aiEnabled = useAiEnabled()
  // The school site has no school portal either: no credits, GPA or class
  // averages from it. College chances there use the student's own numbers.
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
    if (!data || !aiEnabled) return
    let alive = true
    setPersonalizing(true)
    api.roadmapInsights()
      .then(({ milestones }) => { if (alive) setPersonalized(milestones) })
      .catch(() => {}) // best effort: keep the standard goals on failure
      .finally(() => { if (alive) setPersonalizing(false) })
    return () => { alive = false }
  }, [data, aiEnabled])

  const today = useMemo(() => new Date(), [])
  const sem = useMemo(() => getSemester(today), [today])

  const grade = data ? Math.min(12, Math.max(9, data.gradeLevel)) : 12
  const gradYear = data?.graduationYear ?? me?.profile?.graduationYear ?? null
  const milestones = personalized ?? data?.milestones ?? []
  const goalFor = (g: number): string | undefined => {
    const label = milestones.find(m => m.grade === g)?.label
    return label ? noDash(label) : undefined
  }

  // Four years: past grades, this semester, the rest of the grades, graduation.
  const stations = useMemo<Station[]>(() => {
    if (!data) return []
    const out: Station[] = []
    for (let g = 9; g < grade; g++) {
      out.push({ key: `g${g}`, kind: 'past', label: ORD[g], theme: STAGE[g], goal: goalFor(g), complete: true, fr: 1 })
    }
    const springTag = grade === 12 ? 'Decide' : STAGE[grade]
    if (sem.term === 'Spring') out.push({ key: 'fall', kind: 'past', label: 'Fall', theme: STAGE[grade], fr: 0.95 })
    out.push({
      key: 'cur', kind: 'cur', fr: 3.5,
      label: `${ORD[grade]}, ${sem.term.toLowerCase()}`,
      theme: `${sem.term === 'Fall' ? STAGE[grade] : springTag}. Week ${sem.current} of ${sem.weeks}.`,
      goal: goalFor(grade),
    })
    if (sem.term === 'Fall') out.push({ key: 'spring', kind: 'nx', label: 'Spring', theme: springTag, fr: 0.95 })
    for (let g = grade + 1; g <= 12; g++) {
      out.push({ key: `g${g}`, kind: 'nx', label: ORD[g], theme: STAGE[g], goal: goalFor(g), fr: 1 })
    }
    out.push({
      key: 'end', kind: 'end', fr: 0.7, label: 'Graduation',
      theme: gradYear ? `June ${gradYear}` : '',
      credits: data.creditsRequired ? fmtNum(data.creditsRequired) : undefined,
    })
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, grade, gradYear, sem, personalized])

  const assignments = me?.assignments
  const midnight = startOfDay(today)

  // This semester: recent turned-in work, big work coming up, the semester end.
  const milestoneRows = useMemo<MilestoneRow[]>(() => {
    if (!assignments) return []
    const done: MilestoneRow[] = assignments
      .filter(a => a.completed && a.completedAt && new Date(a.completedAt) >= sem.start && new Date(a.completedAt) <= today)
      .sort((a, b) => new Date(b.completedAt as string).getTime() - new Date(a.completedAt as string).getTime())
      .slice(0, 2)
      .map(a => ({ key: `d${a.id}`, date: new Date(a.completedAt as string), text: `Turned in ${a.title}`, done: true }))
      .reverse()
    const upcoming: MilestoneRow[] = assignments
      .filter(a => !a.completed && new Date(a.dueDate) >= midnight && new Date(a.dueDate) <= sem.end
        && (a.priority === 'HIGH' || BIG_WORK.test(a.title)))
      .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime())
      .slice(0, 3)
      .map(a => ({ key: `u${a.id}`, date: new Date(a.dueDate), text: a.title, done: false }))
    return [...done, ...upcoming]
  }, [assignments, sem, today, midnight])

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
      out.push({
        key: 'work', title: `Next due: ${nextWork.title}`,
        sub: `${nextWork.subject}. ${dueLabel(nextWork.dueDate, today)}.`,
        label: 'Open Plan', href: '/planner',
      })
    }

    const graded = schoolSite ? [] : (me?.courses ?? []).filter(c => c.grade && c.grade.percentage > 0)
    const lowest = graded.sort((a, b) => (a.grade?.percentage ?? 0) - (b.grade?.percentage ?? 0))[0]
    if (lowest?.grade && lowest.grade.percentage < 90) {
      out.push({
        key: 'class', title: `Bring ${lowest.name} up from ${Math.round(lowest.grade.percentage)}%`,
        sub: 'Your lowest class right now. Try scores in What-If.',
        label: 'Open What-If', href: '/grades/what-if',
      })
    }

    if (colleges) {
      if (colleges.length === 0) {
        out.push({
          key: 'college', title: 'Save the colleges you want to apply to',
          sub: 'Your list is empty. Search by name and add a few.',
          label: 'Open Colleges', onClick: onOpenColleges,
        })
      } else if (schoolSite && !hasOwnGpa && !me?.profile?.satScore) {
        out.push({
          key: 'nums', title: 'Add your GPA and SAT',
          sub: 'Your chances at each saved college come from them.',
          label: 'Open Colleges', onClick: onOpenColleges,
        })
      } else if (!schoolSite && !me?.profile?.satScore) {
        out.push({
          key: 'sat', title: 'Add your SAT score in Settings',
          sub: 'Scores for your saved colleges use your SAT once you add it.',
          label: 'Open Settings', href: '/settings',
        })
      } else {
        const reach = colleges.filter(c => c.label === 'Reach' || c.label === 'Far Reach').length
        out.push({
          key: 'college', title: 'Review your college list',
          sub: `${colleges.length} saved${reach > 0 ? `, ${reach} ${reach === 1 ? 'is a reach' : 'are reaches'}` : ''}.${aiEnabled ? ' Open insights for action steps.' : ''}`,
          label: 'Open Colleges', onClick: onOpenColleges,
        })
      }
    }
    return out
  }, [assignments, me, colleges, midnight, today, onOpenColleges, aiEnabled, schoolSite, hasOwnGpa])

  if (loading) return <SkeletonPanels />

  if (error || !data) {
    return (
      <div className="mf-msg" role="alert">
        <WarnIcon7 />
        <span>We could not load your roadmap.</span>
        <button type="button" className="t7-btn sm" onClick={() => setAttempt(n => n + 1)}>Try again</button>
      </div>
    )
  }

  const { percentComplete, creditsCompleted, creditsRequired, creditsByCategory } = data
  const weighted = fmtGpa(data.weightedGpa)
  const unweighted = fmtGpa(data.unweightedGpa)
  const hasGpa = weighted !== null || unweighted !== null
  const hasNoCredits = creditsCompleted === 0 && Object.values(creditsByCategory).every(v => v === 0)

  // Ring
  const R = 52
  const CI = 2 * Math.PI * R
  const pct = Math.min(Math.max(percentComplete, 0), 100)

  // Credits by category
  const electivesNeeded = Math.max(0, creditsRequired - PLAN_MIN_TOTAL)
  const planKeys = new Set(CATEGORY_PLAN.map(c => c.key))
  // Credits past a subject's requirement count as electives, as the graduation
  // plan counts them (a fifth language credit is an elective credit).
  const overflow = CATEGORY_PLAN.reduce((sum, c) => sum + Math.max(0, (creditsByCategory[c.key] ?? 0) - c.min), 0)
  const extraEarned = Object.entries(creditsByCategory)
    .filter(([k]) => !planKeys.has(k))
    .reduce((sum, [, v]) => sum + v, overflow)
  const rows: Array<{ label: string; earned: number; need: number | null }> = CATEGORY_PLAN.map(c => ({
    label: c.label, earned: Math.min(creditsByCategory[c.key] ?? 0, c.min), need: c.min,
  }))
  if (electivesNeeded > 0 || extraEarned > 0) {
    rows.push({ label: 'Electives', earned: electivesNeeded > 0 ? Math.min(extraEarned, electivesNeeded) : extraEarned, need: electivesNeeded > 0 ? electivesNeeded : null })
  }

  // Stations: column widths and the today position inside this semester
  // The graduation column never shrinks below its own text.
  const cols = stations.map(s => (s.kind === 'end' ? `minmax(112px, ${s.fr}fr)` : `${s.fr}fr`)).join(' ')
  const frTotal = stations.reduce((sum, s) => sum + s.fr, 0)
  const curIndex = stations.findIndex(s => s.kind === 'cur')
  const frBefore = stations.slice(0, curIndex).reduce((sum, s) => sum + s.fr, 0)
  const progress = Math.min(98, Math.max(2, ((sem.current - 1 + sem.frac) / sem.weeks) * 100))
  const todayTag = `Today, ${fmtShort(today)}`

  const milestoneRowsAll: MilestoneRow[] = [
    ...milestoneRows,
    { key: 'end', date: sem.end, text: 'Semester ends', done: false },
  ]
  const showMilestones = milestoneRows.length > 0
  const showActions = actions.length > 0
  const showBlock = showMilestones || showActions

  return (
    <>
      {/* Credits and GPA come from the school portal, which the school site does not have. */}
      {!schoolSite && (
        <section className={`t7-panel mf-gb${hasGpa ? '' : ' nogpa'}`} aria-label="Progress toward graduation">
          <div className="mf-rg">
            <div className="mf-ring" role="img" aria-label={`${pct} percent of the way to graduation`}>
              <svg viewBox="0 0 132 132" aria-hidden="true">
                <circle cx="66" cy="66" r={R} fill="none" stroke="var(--b100)" strokeWidth="12" />
                {pct > 0 ? (
                  <circle
                    className="arc" cx="66" cy="66" r={R} fill="none" stroke="var(--blue)" strokeWidth="12"
                    strokeLinecap="round" strokeDasharray={`${((CI * pct) / 100).toFixed(1)} ${CI.toFixed(1)}`}
                  />
                ) : null}
              </svg>
              <b>{pct}%</b>
            </div>
            <div>
              <h2>{pct}% toward graduation</h2>
              <p>
                {gradYear ? `Class of ${gradYear}. ` : ''}
                {fmtNum(creditsCompleted)} of {fmtNum(creditsRequired)} credits earned.
              </p>
            </div>
          </div>

          {hasGpa ? (
            <div className="mf-gp">
              {weighted !== null ? <div><small>Weighted GPA</small><b>{weighted}</b></div> : null}
              {unweighted !== null ? <div><small>Unweighted GPA</small><b>{unweighted}</b></div> : null}
            </div>
          ) : null}

          {hasNoCredits ? (
            <p className="mf-nocr">
              Connect your school account in <Link href="/settings">Settings</Link> to see your credits here.
            </p>
          ) : (
            <div>
              <div className="mf-crh"><b>Credits by category</b><span>Each block is one credit, filled when earned</span></div>
              <div className="mf-crg">
                {rows.map(r => {
                  const units = r.need === null ? Math.max(1, Math.ceil(r.earned)) : Math.max(4, Math.ceil(r.need))
                  const shown = r.need === null ? units : Math.max(1, Math.ceil(r.need))
                  return (
                    <div className="mf-cb" key={r.label}>
                      <span>{r.label}</span>
                      <div className="tr" style={{ '--u': units } as React.CSSProperties} aria-hidden="true">
                        {Array.from({ length: units }, (_, i) =>
                          i < shown
                            ? <i key={i} style={{ '--f': Math.min(1, Math.max(0, r.earned - i)) } as React.CSSProperties} />
                            : <span key={i} />,
                        )}
                      </div>
                      <span className="num">{fmtNum(r.earned)}{r.need !== null ? ` / ${fmtNum(r.need)}` : ''}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </section>
      )}

      <section className="t7-panel mf-tl" aria-label="Your four years">
        <div className="mf-hd">
          <h2>Your four years</h2>
          {personalizing ? (
            <span className="mf-pers" role="status">Personalizing your goals</span>
          ) : (
            <span>{personalized ? 'Goals written by Futurely AI from your grades and plan. It can be wrong.' : 'Standard goals for each year.'}</span>
          )}
        </div>

        <div className="mf-scroll">
          <div className="mf-g" style={{ gridTemplateColumns: cols }}>
            {stations.map(s => {
              if (s.kind === 'cur') {
                return (
                  <div key={s.key} className="mf-ty cur" style={{ '--tf': `${progress}%` } as React.CSSProperties}>
                    <span className="mf-fl" />
                    <i />
                    <span className="mf-nowd" />
                    <span className="t7-td">{todayTag}</span>
                    <b>{s.label}</b>
                    <span className="mf-th">{s.theme}</span>
                    {s.goal ? <p className="mf-goal">{s.goal}</p> : null}
                  </div>
                )
              }
              return (
                <div key={s.key} className={`mf-ty${s.kind === 'nx' ? ' nx' : s.kind === 'end' ? ' nx end' : ''}`}>
                  <i />
                  <b>{s.label}</b>
                  {s.theme ? <span className="mf-th">{s.theme}</span> : null}
                  {s.goal ? <p className="mf-goal">{s.goal}</p> : null}
                  {s.credits ? <p className="mf-goal"><span className="mf-n">{s.credits}</span> credits</p> : null}
                  {s.complete ? <div className="mf-res"><CheckIcon7 /><span>Year complete</span></div> : null}
                </div>
              )
            })}
          </div>

          {showBlock ? (
            <div className={`mf-curb${showMilestones && showActions ? '' : ' one'}`}>
              <i className="mf-car" style={{ left: `calc(${(frBefore / frTotal) * 100}% + 60px)` }} />
              {showMilestones ? (
                <div>
                  <h3>{`${ORD[grade]} grade, ${sem.term.toLowerCase()}: this semester`}</h3>
                  <div className="mf-mlg">
                    {milestoneRowsAll.map(m => (
                      <div key={m.key} className={`mf-ml ${m.done ? 'dn' : 'up'}`}>
                        <time dateTime={m.date.toISOString()}>{`${MON[m.date.getMonth()]} ${m.date.getDate()}`}</time>
                        <i />
                        <span>{m.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {showActions ? (
                <div>
                  <h3>Next actions</h3>
                  {actions.map(a => (
                    <div className="mf-na" key={a.key}>
                      <div><b>{a.title}</b><span>{a.sub}</span></div>
                      {a.href
                        ? <Link href={a.href} className="t7-btn">{a.label}</Link>
                        : <button type="button" className="t7-btn" onClick={a.onClick}>{a.label}</button>}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>
    </>
  )
}
