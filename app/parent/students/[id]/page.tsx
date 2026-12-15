'use client'

import React, { useEffect, useRef, useState, useCallback } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { api, type StudentData } from '../../../../lib/api'
import { AiSymbol, ChevIcon7, SendIcon7 } from '../../../../components/v7/icons'
import { useAiEnabled } from '../../../../components/providers/SiteModeProvider'
import GradeLetter from '@/components/ui/GradeLetter'

type Tab = 'overview' | 'grades' | 'assignments' | 'chat'
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'grades', label: 'Grades' },
  { id: 'assignments', label: 'Assignments' },
  { id: 'chat', label: 'Ask AI' },
]

type HacClass = NonNullable<StudentData['hacGrades']>['classes'][number]

function letterFromAvg(avg: string | null): string {
  if (!avg) return ''
  const n = parseFloat(avg)
  if (isNaN(n)) return avg.charAt(0).toUpperCase()
  if (n >= 90) return 'A'
  if (n >= 80) return 'B'
  if (n >= 70) return 'C'
  if (n >= 60) return 'D'
  return 'F'
}

const ORDINALS: Record<string, string> = { '1': '1st', '2': '2nd', '3': '3rd', '4': '4th', '5': '5th', '6': '6th', '7': '7th', '8': '8th' }
function periodLabel(p: string): string {
  if (/^\(.*\)$/.test(p)) return 'All periods'
  const ord = ORDINALS[p.trim()]
  if (ord) return `${ord} six weeks`
  return p
}

interface ChatMsg { id: string; role: 'user' | 'ai'; text: string }

export default function ParentStudentDetailPage() {
  const { id }    = useParams<{ id: string }>()
  const studentId = parseInt(id)

  const [data, setData]       = useState<StudentData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)
  const [tab, setTab]         = useState<Tab>('overview')
  // The school site (myfuturely.app) has no AI features, so no Ask AI tab.
  const aiEnabled = useAiEnabled()
  const tabs = aiEnabled ? TABS : TABS.filter(t => t.id !== 'chat')

  // Grades tab state
  const [hacClasses, setHacClasses]             = useState<HacClass[]>([])
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([])
  const [selectedPeriod, setSelectedPeriod]     = useState('')
  const [periodLoading, setPeriodLoading]       = useState(false)
  const [expanded, setExpanded]                 = useState<Set<number>>(new Set())

  // Chat state
  const [messages, setMessages]       = useState<ChatMsg[]>([])
  const [chatInput, setChatInput]     = useState('')
  const [chatSending, setChatSending] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.parentStudentDetail(studentId)
      .then(d => {
        setData(d)
        if (d.hacGrades) {
          setHacClasses(d.hacGrades.classes)
          setAvailablePeriods(d.hacGrades.availablePeriods)
          setSelectedPeriod(d.hacGrades.currentPeriod)
        }
      })
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load student'))
      .finally(() => setLoading(false))
  }, [studentId])

  const loadPeriod = useCallback((period: string) => {
    setPeriodLoading(true)
    setExpanded(new Set())
    api.parentStudentGrades(studentId, period)
      .then(d => {
        setHacClasses(d.classes)
        if (d.availablePeriods.length > 0) setAvailablePeriods(d.availablePeriods)
        setSelectedPeriod(period)
      })
      .catch(() => {})
      .finally(() => setPeriodLoading(false))
  }, [studentId])

  function toggleRow(i: number) {
    setExpanded(prev => { const n = new Set(prev); if (n.has(i)) n.delete(i); else n.add(i); return n })
  }

  useEffect(() => {
    const el = bodyRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [messages.length, chatSending])

  async function handleChat(e?: React.FormEvent) {
    e?.preventDefault()
    const text = chatInput.trim()
    if (!text || chatSending) return
    setChatInput('')
    setMessages(prev => [...prev, { id: Date.now().toString(), role: 'user', text }])
    setChatSending(true)
    try {
      const { reply } = await api.parentStudentChat(studentId, text)
      setMessages(prev => [...prev, { id: (Date.now() + 1).toString(), role: 'ai', text: reply }])
    } catch {
      setMessages(prev => [...prev, { id: (Date.now() + 1).toString(), role: 'ai', text: 'Sorry, I had trouble connecting. Please try again.' }])
    } finally {
      setChatSending(false)
    }
  }

  if (loading) {
    return (
      <div className="t7-stack" aria-busy="true" aria-label="Opening student data">
        <div className="pa-sk" style={{ height: 60, width: 'min(420px, 80%)' }} />
        <div className="pa-sk" style={{ height: 320 }} />
      </div>
    )
  }
  if (error || !data) {
    return (
      <div className="t7-panel pad" role="alert">
        <div className="t7-sec-h"><h2>Couldn&apos;t load this student</h2></div>
        <p className="pa-note">{error ?? 'No data.'}</p>
      </div>
    )
  }

  const uGpa = (data.profile?.unweightedGpa ?? 0).toFixed(2)
  const wGpa = (data.profile?.weightedGpa ?? 0).toFixed(2)
  const displayName = data.name ?? data.email
  const firstName = data.name?.includes(',') ? data.name.split(',')[1].trim().split(' ')[0] : data.name?.split(' ')[0] ?? 'your student'

  const today = new Date()
  const dueToday = data.assignments.filter(a => {
    if (a.completed) return false
    const d = new Date(a.dueDate)
    return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()
  })

  const gradedClasses = hacClasses.filter(c => c.average != null)
  const gradeDist = gradedClasses.reduce<Record<string, number>>((acc, c) => {
    const letter = letterFromAvg(c.average)
    if (letter) acc[letter] = (acc[letter] ?? 0) + 1
    return acc
  }, {})
  const gradeLine = [data.profile?.gradeLevel ? `Grade ${data.profile.gradeLevel}` : '', data.profile?.graduationYear ? `class of ${data.profile.graduationYear}` : ''].filter(Boolean).join(', ') || 'Student'

  const stats = [
    { l: 'Courses', v: data.stats.totalCourses, attn: false },
    { l: 'Pending', v: data.stats.pendingAssignments, attn: data.stats.pendingAssignments > 3 },
    { l: 'Due today', v: data.stats.assignmentsDueToday, attn: data.stats.assignmentsDueToday > 0 },
    { l: 'Due this week', v: data.stats.assignmentsDueThisWeek, attn: false },
    { l: 'Completed', v: data.stats.completedAssignments ?? 0, attn: false },
  ]

  return (
    <div className="t7-stack">
      <Link href="/parent/dashboard" className="pa-back"><ChevIcon7 />All students</Link>

      <div className="t7-ph pa-head">
        <div className="pa-who big">
          <span className="pa-av">{displayName.charAt(0).toUpperCase()}</span>
          <div>
            <h1>{displayName}</h1>
            <p>{gradeLine}</p>
          </div>
        </div>
        <dl className="pa-nums inline">
          <div><dt>Weighted GPA</dt><dd>{wGpa}</dd></div>
          <div><dt>Unweighted</dt><dd>{uGpa}</dd></div>
        </dl>
      </div>

      <div className="t7-tabs" role="tablist" aria-label="Student report">
        {tabs.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : undefined} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <>
          <div className="t7-kpis pa-kpis">
            {stats.map(s => (
              <article key={s.l} className="t7-k">
                <div className="t7-k-l"><span>{s.l}</span></div>
                <div className={`t7-k-n${s.attn ? ' pa-attn' : ''}`}>{s.v}</div>
              </article>
            ))}
          </div>

          <div className="pa-cols">
            <section className="t7-panel pad" aria-labelledby="pa-c-h">
              <div className="t7-sec-h"><h2 id="pa-c-h">Courses</h2><span>Most recent grading period</span></div>
              {gradedClasses.length > 0 && (
                <div className="pa-dist" aria-label="Grade distribution">
                  {['A', 'B', 'C', 'D', 'F'].map(letter => (
                    <div key={letter} className={gradeDist[letter] ? undefined : 'z'}>
                      <b>{gradeDist[letter] ?? 0}</b><span>{letter}s</span>
                    </div>
                  ))}
                </div>
              )}
              {hacClasses.length === 0 ? (
                <p className="pa-note">No course data yet.</p>
              ) : hacClasses.map((c, i) => (
                <div key={i} className="pa-row">
                  <div>
                    <div className="pa-t">{c.name}</div>
                    <div className="pa-s">{c.teacher || 'No teacher listed'}, period {c.period}</div>
                  </div>
                  <div className="pa-g">
                    {c.average != null
                      ? <><b>{parseFloat(c.average).toFixed(1)}</b><GradeLetter avg={c.average} empty="" /></>
                      : <span>--</span>}
                  </div>
                </div>
              ))}
            </section>

            <section className="t7-panel pad" aria-labelledby="pa-d-h">
              <div className="t7-sec-h"><h2 id="pa-d-h">Due today</h2><span>{dueToday.length}</span></div>
              {dueToday.length === 0 ? (
                <p className="pa-note">Nothing due today.</p>
              ) : dueToday.map(a => (
                <div key={a.id} className="pa-row">
                  <div>
                    <div className="pa-t">{a.title}</div>
                    <div className="pa-s">{a.subject}</div>
                  </div>
                </div>
              ))}
            </section>
          </div>
        </>
      )}

      {tab === 'grades' && (
        <section className="t7-panel pad" aria-label="Grades">
          <div className="t7-sec-h pa-gh">
            <h2>Grades</h2>
            {availablePeriods.length > 0 && (
              <label className="pa-sel">
                Grading period
                <select className="t7-in" value={selectedPeriod} onChange={e => loadPeriod(e.target.value)} disabled={periodLoading}>
                  {availablePeriods.map(p => <option key={p} value={p}>{periodLabel(p)}</option>)}
                </select>
              </label>
            )}
          </div>

          {periodLoading ? (
            <div className="pa-skl">{[1, 2, 3, 4].map(i => <div key={i} className="pa-sk" style={{ height: 44 }} />)}</div>
          ) : hacClasses.length === 0 ? (
            <p className="pa-note">No grade data yet. The student needs to sync their grades in myFuturely first.</p>
          ) : (
            <div className="pa-tw">
              <table className="pa-tbl">
                <thead><tr><th>Course</th><th className="hide-s">Teacher</th><th className="hide-s">Period</th><th className="r">Average</th><th className="r">Grade</th></tr></thead>
                <tbody>
                  {hacClasses.map((c, i) => {
                    const open = expanded.has(i)
                    const has = c.scores.length > 0
                    return (
                      <React.Fragment key={i}>
                        <tr>
                          <td>
                            {has ? (
                              <button type="button" className={`pa-exp${open ? ' on' : ''}`} aria-expanded={open} onClick={() => toggleRow(i)}>
                                {c.name}<ChevIcon7 />
                              </button>
                            ) : c.name}
                          </td>
                          <td className="hide-s mut">{c.teacher || '--'}</td>
                          <td className="hide-s mut">{c.period || '--'}</td>
                          <td className="r num">{c.average ?? '--'}</td>
                          <td className="r"><GradeLetter avg={c.average} empty="--" /></td>
                        </tr>
                        {open && (
                          <tr className="ex">
                            <td colSpan={5}>
                              <table className="pa-tbl in">
                                <thead><tr><th>Assignment</th><th className="hide-s">Category</th><th className="hide-s">Due</th><th className="r">Score</th></tr></thead>
                                <tbody>
                                  {c.scores.map((a, j) => (
                                    <tr key={j}>
                                      <td>{a.name}</td>
                                      <td className="hide-s mut">{a.category || '--'}</td>
                                      <td className="hide-s mut">{a.dateDue || '--'}</td>
                                      <td className="r num">{a.score !== null && a.totalPoints !== null ? `${a.score}/${a.totalPoints}` : '--'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'assignments' && (
        <section className="t7-panel pad" aria-label="Assignments">
          <div className="t7-sec-h"><h2>Assignments</h2><span>{data.assignments.length}</span></div>
          {data.assignments.length === 0 ? (
            <p className="pa-note">No assignments on file.</p>
          ) : (
            <div className="pa-tw">
              <table className="pa-tbl">
                <thead><tr><th>Assignment</th><th className="hide-s">Class</th><th>Due</th><th className="r">Status</th></tr></thead>
                <tbody>
                  {data.assignments.map(a => {
                    const due = new Date(a.dueDate)
                    const late = !a.completed && due < new Date()
                    return (
                      <tr key={a.id} className={a.completed ? 'done' : undefined}>
                        <td>{a.title}<div className="pa-s show-s">{a.subject}</div></td>
                        <td className="hide-s mut">{a.subject}</td>
                        <td className={late ? 'late' : 'mut'}>{due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</td>
                        <td className={`r st${a.completed ? ' ok' : late ? ' late' : ''}`}>{a.completed ? 'Done' : late ? 'Overdue' : 'Pending'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {aiEnabled && tab === 'chat' && (
        <section className="t7-panel pa-chat" aria-label={`Ask about ${displayName}`}>
          <div className="pa-chat-b" ref={bodyRef} role="log" aria-live="polite">
            {messages.length === 0 && (
              <div className="pa-chat-e">
                <span className="pa-sym" aria-hidden="true"><AiSymbol /></span>
                <h2>Ask about {firstName}&apos;s classes</h2>
                <p>Futurely AI reads {firstName}&apos;s grades and deadlines. It can be wrong, so check a number before you act on it.</p>
              </div>
            )}
            {messages.map(m => <div key={m.id} className={`t7-msg ${m.role === 'user' ? 'u' : 'a'}`}>{m.text}</div>)}
            {chatSending && <div className="t7-msg a wait">Thinking...</div>}
          </div>
          <form className="pa-f" onSubmit={e => void handleChat(e)}>
            <input className="t7-in" value={chatInput} onChange={e => setChatInput(e.target.value)} placeholder={`Ask about ${firstName}`} disabled={chatSending} aria-label={`Ask about ${firstName}`} />
            <button type="submit" disabled={chatSending || !chatInput.trim()} aria-label="Send"><SendIcon7 /></button>
          </form>
        </section>
      )}
    </div>
  )
}
