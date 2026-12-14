'use client'

import React, { useMemo } from 'react'
import type { PlannerItem } from '../../lib/api'
import { DownIcon, FlagIcon, TrashIcon7 } from './icons'
import { ChevIcon7 } from '../v7/icons'
import { useIsSchoolSite } from '../providers/SiteModeProvider'
import {
  addDays, classKeyOf, classLabel, fmtClock, fmtMonthDay, fmtShort, isHigh, priorityRank, startOfDay,
} from './planUtils'

type GroupKey = 'Overdue' | 'Today' | 'Tomorrow' | 'This week' | 'Later'

interface Group { key: GroupKey; sub: string; items: PlannerItem[] }

const END_OF_DAY = '11:59 PM'

function byDue(a: PlannerItem, b: PlannerItem): number {
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
}

function buildGroups(items: PlannerItem[], now: Date, prio: boolean): { groups: Group[]; completed: PlannerItem[] } {
  const today = startOfDay(now)
  const tomorrow = addDays(today, 1)
  const dayAfter = addDays(today, 2)
  const weekEnd = addDays(today, 7)

  const groups: Group[] = [
    { key: 'Overdue', sub: '', items: [] },
    { key: 'Today', sub: fmtShort(today), items: [] },
    { key: 'Tomorrow', sub: fmtShort(tomorrow), items: [] },
    { key: 'This week', sub: `${fmtShort(dayAfter)} to ${fmtShort(addDays(today, 6))}`, items: [] },
    { key: 'Later', sub: `After ${fmtMonthDay(addDays(today, 6))}`, items: [] },
  ]
  const completed: PlannerItem[] = []

  for (const item of items) {
    if (item.completed) { completed.push(item); continue }
    const due = new Date(item.dueDate)
    const idx = due < today ? 0 : due < tomorrow ? 1 : due < dayAfter ? 2 : due < weekEnd ? 3 : 4
    groups[idx].items.push(item)
  }

  for (const g of groups) {
    g.items.sort(prio ? (a, b) => priorityRank(a) - priorityRank(b) || byDue(a, b) : byDue)
  }
  completed.sort((a, b) => new Date(b.completedAt ?? b.dueDate).getTime() - new Date(a.completedAt ?? a.dueDate).getTime())
  return { groups, completed }
}

interface AgendaViewProps {
  items: PlannerItem[]
  now: Date
  prioritySort: boolean
  showCompleted: boolean
  toggling: ReadonlySet<number>
  onToggleCompleted: () => void
  onToggle: (id: number, completed: boolean) => void
  onDelete: (id: number) => void
  onAdd: () => void
}

function dueText(item: PlannerItem, group: GroupKey): string {
  if (item.noDueDate) return 'No due date'
  const due = new Date(item.dueDate)
  const time = fmtClock(due)
  if (group === 'Today') return time
  const day = fmtShort(due)
  return time === END_OF_DAY ? day : `${day}, ${time}`
}

interface RowProps {
  item: PlannerItem
  group: GroupKey | 'Completed'
  toggling: boolean
  onToggle: (id: number, completed: boolean) => void
  onDelete: (id: number) => void
}

function AgendaRow({ item, group, toggling, onToggle, onDelete }: RowProps) {
  const done = item.completed
  const when = done
    ? `Done ${fmtMonthDay(new Date(item.completedAt ?? item.dueDate))}`
    : dueText(item, group as GroupKey)
  const hot = !done && (group === 'Today' || group === 'Overdue')
  return (
    <div className={`pl-row${done ? ' dn' : ''}`}>
      <button
        type="button"
        role="checkbox"
        aria-checked={item.completed}
        aria-label={`${done ? 'Mark not done' : 'Mark done'}: ${item.title}`}
        className="pl-cbw"
        disabled={toggling}
        onClick={() => onToggle(item.id, !item.completed)}
      >
        <span className={`pl-cb${done ? ' on' : ''}`} />
      </button>
      <i className={`t7-mk ${classKeyOf(item.subject)}`} />
      <div className="pl-rt">
        <div className="t">{item.title}</div>
        <div className="s">{classLabel(item.subject)}{item.source === 'CANVAS' ? ' · from Canvas' : ''}</div>
      </div>
      {isHigh(item) && !done ? <span className="pl-fl"><FlagIcon />High</span> : <span />}
      <div className={`pl-w${hot ? ' hot' : ''}${done ? ' num' : ''}`}>{when}</div>
      <button type="button" className="t7-x pl-del" aria-label={`Delete ${item.title}`} onClick={() => onDelete(item.id)}>
        <TrashIcon7 />
      </button>
    </div>
  )
}

export default function AgendaView({
  items, now, prioritySort, showCompleted, toggling, onToggleCompleted, onToggle, onDelete, onAdd,
}: AgendaViewProps) {
  // The school site (myfuturely.app) has no Canvas to link.
  const schoolSite = useIsSchoolSite()
  const { groups, completed } = useMemo(() => buildGroups(items, now, prioritySort), [items, now, prioritySort])
  const activeCount = groups.reduce((n, g) => n + g.items.length, 0)

  if (items.length === 0) {
    return (
      <section className="t7-panel pl-state" aria-live="polite">
        <h2>No tasks yet</h2>
        <p>{schoolSite ? 'Add your first assignment, test or project.' : 'Add your first assignment, or link Canvas from the Canvas menu to bring them in.'}</p>
        <button type="button" className="t7-btn pri" onClick={onAdd}>Add task</button>
      </section>
    )
  }

  return (
    <section className="t7-panel pl-ag">
      {activeCount === 0 && (
        <div className="pl-caught">
          <b>All caught up</b>
          <span>Every task is done.</span>
        </div>
      )}
      {groups.map(g => {
        if (g.items.length === 0 && g.key !== 'Overdue' && g.key !== 'Today') return null
        return (
          <React.Fragment key={g.key}>
            <div className="pl-gh">
              <b>{g.key}</b>
              {g.sub && <span>{g.sub}</span>}
              <em>{g.items.length}</em>
            </div>
            {g.items.length === 0 && <p className="pl-none">{g.key === 'Overdue' ? 'Nothing overdue.' : 'Nothing due today.'}</p>}
            {g.items.map(item => (
              <AgendaRow key={item.id} item={item} group={g.key} toggling={toggling.has(item.id)} onToggle={onToggle} onDelete={onDelete} />
            ))}
          </React.Fragment>
        )
      })}
      {completed.length > 0 && (
        <>
          <div className="pl-gh">
            <button type="button" aria-expanded={showCompleted} onClick={onToggleCompleted}>
              <b>Completed</b>
              {showCompleted ? <DownIcon /> : <ChevIcon7 />}
            </button>
            <em>{completed.length}</em>
          </div>
          {showCompleted && completed.map(item => (
            <AgendaRow key={item.id} item={item} group="Completed" toggling={toggling.has(item.id)} onToggle={onToggle} onDelete={onDelete} />
          ))}
        </>
      )}
    </section>
  )
}
