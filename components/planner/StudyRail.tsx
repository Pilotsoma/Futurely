'use client'

import React, { useState } from 'react'
import dynamic from 'next/dynamic'
import type { PlannerItem } from '../../lib/api'
import CalPopover, { useCalPopover } from './CalPopover'
import TaskRow from './TaskRow'
import { useAiEnabled } from '../providers/SiteModeProvider'
import { calendarOrder, fmtHoursMinutes, type StudyBlock, type StudyPlan } from './planUtils'

const AgentPanel = dynamic(() => import('../agent/AgentPanel'))

const MAX_UNSCHEDULED = 6
const SUGGESTIONS = ['Plan my week before finals', 'What should I do first tonight?']

interface StudyRailProps {
  /** Study blocks only show on the week grid, so their controls only show there too. */
  showStudyBlocks: boolean
  plan: StudyPlan | null
  loading: boolean
  error: string | null
  hidden: boolean
  /** Blocks the student has not removed. */
  blocks: StudyBlock[]
  acceptedKeys: ReadonlySet<string>
  /** Open work due in the next seven days. */
  upcoming: PlannerItem[]
  /** The subset of `upcoming` that no study block covers. */
  uncovered: PlannerItem[]
  /** Tasks with no due date. */
  undated: PlannerItem[]
  now: Date
  onGenerate: () => void
  onAcceptAll: () => void
  onHide: () => void
  onShow: () => void
  onToggle: (id: number, completed: boolean) => void
  onDelete: (id: number) => void
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8h9.5M8.5 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Study blocks for the week grid: generate, accept, regenerate or hide them. */
function StudyBlocks(p: StudyRailProps) {
  const { plan, loading, error, hidden, blocks, acceptedKeys } = p
  const suggested = blocks.filter(b => !acceptedKeys.has(b.key)).length
  const added = blocks.length - suggested

  let line: React.ReactNode
  let actions: React.ReactNode = null
  if (loading) {
    line = <span className="pl-wait"><span className="pl-spin" />Building study blocks. This can take up to a minute.</span>
  } else if (hidden) {
    line = 'Study blocks are hidden.'
    actions = <button type="button" className="pl-link" onClick={p.onShow}>Show</button>
  } else if (!plan) {
    line = 'Let Futurely AI place study time around your deadlines.'
    actions = <button type="button" className="t7-btn sm" onClick={p.onGenerate}>{error ? 'Try again' : 'Generate study blocks'}</button>
  } else {
    line = blocks.length === 0
      ? 'No study sessions needed. You are caught up.'
      : suggested > 0
        ? `${suggested} suggested ${plural(suggested, 'block', 'blocks')}${added ? `, ${added} added` : ''}. Dashed on the week until you accept them.`
        : `${added} ${plural(added, 'block', 'blocks')} added to your week.`
    actions = (
      <>
        {suggested > 0 && <button type="button" className="t7-btn pri sm" onClick={p.onAcceptAll}>Accept all</button>}
        <button type="button" className="t7-btn sm" onClick={p.onGenerate}>Regenerate</button>
        <button type="button" className="pl-link" onClick={p.onHide}>Hide</button>
      </>
    )
  }

  return (
    <div className="pl-ai-sb" aria-busy={loading || undefined}>
      <h3>Study blocks</h3>
      <p>{line}</p>
      {error && !loading && <p className="pl-err" role="alert">{error}</p>}
      {actions && <div className="pl-acts">{actions}</div>}
      {plan && !hidden && !loading && <p className="pl-gen-note">Made by Futurely AI from your deadlines. It can be wrong.</p>}
    </div>
  )
}

/** Two quiet facts about study time: deadlines with no session, and time already planned. */
function studyLines({ upcoming, uncovered, blocks, acceptedKeys, plan }: StudyRailProps): Array<{ key: string; text: string; warn?: boolean }> {
  const added = blocks.filter(b => acceptedKeys.has(b.key))
  const minutes = added.reduce((n, b) => n + (b.endMin - b.startMin), 0)
  const lines: Array<{ key: string; text: string; warn?: boolean }> = []
  if (uncovered.length > 0) {
    const n = uncovered.length
    lines.push({
      key: 'gap',
      warn: true,
      text: `${n} of ${upcoming.length} ${plural(upcoming.length, 'deadline', 'deadlines')} in the next 7 days ${plural(n, 'has', 'have')} no study session`,
    })
  } else if (upcoming.length > 0 && plan) {
    lines.push({ key: 'gap', text: 'Every deadline in the next 7 days has a study session' })
  }
  if (added.length > 0) {
    lines.push({ key: 'time', text: `${added.length} ${plural(added.length, 'session', 'sessions')}, ${fmtHoursMinutes(minutes)} of study time planned` })
  }
  return lines
}

function StudyLines({ lines }: { lines: ReturnType<typeof studyLines> }) {
  if (lines.length === 0) return null
  return (
    <ul className="pl-ai-ln">
      {lines.map(l => <li key={l.key} className={l.warn ? 'warn' : undefined}>{l.text}</li>)}
    </ul>
  )
}

export default function StudyRail(p: StudyRailProps) {
  const { wrapRef, pop, open, close, swap } = useCalPopover<HTMLElement>()
  // The agent and study blocks are AI features, which the school site (myfuturely.app)
  // does not have. The study-time lines stay, in a plain card.
  const aiEnabled = useAiEnabled()
  const lines = studyLines(p)
  const [draft, setDraft] = useState('')
  const [ask, setAsk] = useState<{ id: number; text: string } | null>(null)

  function send(text: string) {
    const q = text.trim()
    if (!q) return
    setAsk(prev => ({ id: (prev?.id ?? 0) + 1, text: q }))
    setDraft('')
  }

  const undated = [...p.undated].sort(calendarOrder)
  const openUndated = undated.filter(i => !i.completed)
  const doneUndated = undated.filter(i => i.completed)
  const rows = openUndated.slice(0, MAX_UNSCHEDULED)

  return (
    <aside className="pl-rail" ref={wrapRef} aria-label="Plan sidebar">
      {!aiEnabled && lines.length > 0 && (
        <section className="t7-panel pl-rc" aria-labelledby="pl-st-h">
          <h2 id="pl-st-h">Study time</h2>
          <StudyLines lines={lines} />
        </section>
      )}

      {aiEnabled && <section className="t7-panel pl-rc pl-ai" aria-labelledby="pl-ai-h">
        <h2 id="pl-ai-h">Plan with Futurely AI</h2>
        <p>Plan, move or reschedule tasks in plain words.</p>
        <form className="pl-ai-f" onSubmit={e => { e.preventDefault(); send(draft) }}>
          <input
            className="pl-ai-in"
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder="Push my math homework to Friday"
            aria-label="Ask Futurely AI about your plan"
          />
          <button type="submit" className="pl-ai-go" aria-label="Ask Futurely AI" disabled={!draft.trim()}>
            <ArrowIcon />
          </button>
        </form>
        <div className="pl-ai-s">
          {SUGGESTIONS.map(s => (
            <button key={s} type="button" onClick={() => send(s)}>
              <span>{s}</span>
              <ArrowIcon />
            </button>
          ))}
        </div>
        <StudyLines lines={lines} />
        {p.showStudyBlocks && <StudyBlocks {...p} />}
        <AgentPanel module="PLANNER" hideTrigger request={ask} inputPlaceholder="e.g. Reschedule all math assignments to next week" />
      </section>}

      {undated.length > 0 && (
        <section className="t7-panel pl-rc pl-us" aria-labelledby="pl-us-h">
          <div className="pl-rc-h">
            <h2 id="pl-us-h">Unscheduled</h2>
            {openUndated.length > 0 && <em className="pl-count">{openUndated.length}</em>}
          </div>
          <p>No due date yet.</p>
          {rows.length > 0 && (
            <div className="pl-us-l">
              {rows.map(item => (
                <TaskRow key={item.id} item={item} onOpen={e => open(e, `r${item.id}`, { kind: 'item', item })} />
              ))}
            </div>
          )}
          <div className="pl-us-f">
            {openUndated.length > rows.length && (
              <button
                type="button"
                className="pl-more"
                data-pl-pop
                aria-haspopup="dialog"
                onClick={e => open(e, 'r-all', { kind: 'list', title: 'Unscheduled', sub: `${openUndated.length} with no due date`, items: openUndated })}
              >
                +{openUndated.length - rows.length} more
              </button>
            )}
            {doneUndated.length > 0 && (
              <button
                type="button"
                className="pl-done"
                data-pl-pop
                aria-haspopup="dialog"
                onClick={e => open(e, 'r-done', { kind: 'list', title: 'Unscheduled, done', sub: `${doneUndated.length} done`, items: doneUndated })}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                {doneUndated.length} done
              </button>
            )}
          </div>
        </section>
      )}

      {pop && (
        <CalPopover
          pop={pop}
          now={p.now}
          onClose={close}
          onToggle={p.onToggle}
          onDelete={p.onDelete}
          onPick={item => swap(`r${item.id}`, { kind: 'item', item })}
        />
      )}
    </aside>
  )
}
