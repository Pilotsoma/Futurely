'use client'

import React from 'react'
import dynamic from 'next/dynamic'
import type { PlannerItem } from '../../../lib/api'
import {
  classKeyOf, classLabel, fmtHoursMinutes, fmtMinSpan, fmtShort,
  type StudyBlock, type StudyPlan,
} from './planUtils'

const AgentPanel = dynamic(() => import('../../agent/AgentPanel'))
import { useAiEnabled } from '../../providers/SiteModeProvider'

const MAX_ROWS = 6

interface StudyRailProps {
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
  onGenerate: () => void
  onAcceptAll: () => void
  onHide: () => void
  onShow: () => void
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}

function StudyCard(p: StudyRailProps) {
  const { plan, loading, error, hidden, blocks, acceptedKeys, uncovered } = p
  const suggested = blocks.filter(b => !acceptedKeys.has(b.key))
  const added = blocks.length - suggested.length
  const sorted = [...blocks].sort((a, b) => a.day.getTime() - b.day.getTime() || a.startMin - b.startMin)

  if (hidden && !loading) {
    return (
      <div className="t7-panel pl-rc">
        <div className="pl-rc-h"><h2>Study plan</h2><button type="button" className="pl-link" onClick={p.onShow}>Show</button></div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="t7-panel pl-rc" aria-busy="true">
        <h2>Study plan</h2>
        <p className="pl-wait"><span className="pl-spin" />Building your study plan. This can take up to a minute.</p>
      </div>
    )
  }

  if (!plan) {
    const n = uncovered.length
    return (
      <div className="t7-panel pl-rc">
        <h2>Study plan</h2>
        <p>
          {n > 0
            ? `Futurely AI can place study blocks for the ${n} ${plural(n, 'deadline that has', 'deadlines that have')} no session yet.`
            : 'Futurely AI can plan study time around your deadlines.'}
        </p>
        {error && <p className="pl-err" role="alert">{error}</p>}
        <div className="pl-acts">
          <button type="button" className="t7-btn pri sm pl-gen" onClick={p.onGenerate}>{error ? 'Try again' : 'Generate'}</button>
          <button type="button" className="pl-link" onClick={p.onHide}>Hide</button>
        </div>
      </div>
    )
  }

  return (
    <div className="t7-panel pl-rc">
      <h2>Study plan</h2>
      {plan.overview && <p>{plan.overview}</p>}
      {blocks.length === 0 ? (
        <p className="pl-quiet">No sessions needed. You are all caught up.</p>
      ) : (
        <>
          <p className="pl-quiet">
            {suggested.length > 0
              ? `${suggested.length} suggested ${plural(suggested.length, 'block', 'blocks')}${added > 0 ? `, ${added} added` : ''}. Suggestions stay dashed on the week until you accept them.`
              : `${added} ${plural(added, 'block', 'blocks')} added to your week.`}
          </p>
          <div className="pl-brows">
            {sorted.slice(0, MAX_ROWS).map(b => (
              <div key={b.key} className="pl-rr">
                <i className={`t7-mk ${classKeyOf(b.subject)}`} />
                <div>
                  <div className="t">{b.title}</div>
                  <div className="s">{fmtShort(b.day)}, {fmtMinSpan(b.startMin, b.endMin)}</div>
                  <div className="s">{classLabel(b.subject)}</div>
                </div>
              </div>
            ))}
            {sorted.length > MAX_ROWS && <p className="pl-quiet">and {sorted.length - MAX_ROWS} more</p>}
          </div>
        </>
      )}
      {error && <p className="pl-err" role="alert">{error}</p>}
      <div className="pl-acts">
        {suggested.length > 0 && <button type="button" className="t7-btn pri sm" onClick={p.onAcceptAll}>Accept all</button>}
        <button type="button" className="t7-btn sm" onClick={p.onGenerate}>Regenerate</button>
        <button type="button" className="pl-link" onClick={p.onHide}>Hide</button>
      </div>
      <p className="pl-gen-note">Made by Futurely AI from your deadlines. It can be wrong.</p>
    </div>
  )
}

export default function StudyRail(p: StudyRailProps) {
  const { upcoming, uncovered, blocks, plan, acceptedKeys } = p
  const added = blocks.filter(b => acceptedKeys.has(b.key))
  const planned = added.reduce((n, b) => n + (b.endMin - b.startMin), 0)
  // The study plan generator and the agent are AI features, which the school
  // site (myfuturely.app) does not have. The deadline summaries stay.
  const aiEnabled = useAiEnabled()

  return (
    <div className="pl-rail">
      {aiEnabled && <StudyCard {...p} />}

      {upcoming.length > 0 && uncovered.length > 0 && (
        <div className="t7-panel pl-rc">
          <h2>{uncovered.length} {plural(uncovered.length, 'deadline has', 'deadlines have')} no session</h2>
          <p>{upcoming.length} due in the next 7 days; {uncovered.length === 1 ? 'this one has' : `these ${uncovered.length} have`} no study time yet.</p>
          <div className="pl-brows">
            {uncovered.slice(0, 4).map(item => (
              <div key={item.id} className="pl-rr">
                <i className={`t7-mk ${classKeyOf(item.subject)}`} />
                <div>
                  <div className="t">{item.title}</div>
                  <div className="s">{classLabel(item.subject)}</div>
                  <div className="s">Due {fmtShort(new Date(item.dueDate))}</div>
                </div>
                {aiEnabled && !plan && <button type="button" className="pl-link" onClick={p.onGenerate} disabled={p.loading}>Schedule</button>}
              </div>
            ))}
            {uncovered.length > 4 && <p className="pl-quiet">and {uncovered.length - 4} more</p>}
          </div>
        </div>
      )}

      {upcoming.length > 0 && uncovered.length === 0 && plan && (
        <div className="t7-panel pl-rc">
          <h2>Every deadline has a session</h2>
          <p>{upcoming.length} due in the next 7 days, all with study time.</p>
        </div>
      )}

      {added.length > 0 && (
        <div className="t7-panel pl-rc">
          <h2>Planned study time</h2>
          <p>{added.length} {plural(added.length, 'session', 'sessions')}, {fmtHoursMinutes(planned)} planned.</p>
        </div>
      )}

      {aiEnabled && <div className="t7-panel pl-rc">
        <h2>Ask Futurely AI</h2>
        <p>Move or reschedule tasks in plain words, like &quot;push my math homework to Friday&quot;.</p>
        <div className="pl-agent">
          <AgentPanel module="PLANNER" buttonLabel="Ask AI Agent" inputPlaceholder="e.g. Reschedule all math assignments to next week" />
        </div>
      </div>}
    </div>
  )
}
