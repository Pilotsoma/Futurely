'use client'

import React, { useMemo } from 'react'
import type { GoogleCalendarEvent, PlannerItem } from '../../../lib/api'
import { DownIcon, FlagIcon, TrashIcon7 } from '../icons'
import { ChevIcon7 } from '../../v7/icons'
import { useIsSchoolSite } from '../../providers/SiteModeProvider'
import CalPopover, { activate, useCalPopover } from './CalPopover'
import {
  addDays, classKeyOf, classLabel, fmtClock, fmtMonthDay, fmtShort, isHigh, priorityRank, startOfDay,
} from './planUtils'

type GroupKey = 'Overdue' | 'Today' | 'Tomorrow' | 'This week' | 'Later'
type GcalGroupKey = 'Today' | 'Tomorrow' | 'This week' | 'Later'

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

/** Assign a GCal event to its agenda group bucket, or null for past events. */
function gcalGroupKey(ev: GoogleCalendarEvent, today: Date, tomorrow: Date, dayAfter: Date, weekEnd: Date): GcalGroupKey | null {
  let startDate: Date
  if (ev.isAllDay) {
    // All-day: startAt is midnight UTC; map UTC date components to a local midnight Date for comparison
    const utc = new Date(ev.startAt)
    startDate = new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate())
  } else {
    startDate = startOfDay(new Date(ev.startAt))
  }
  if (startDate < today) return null
  if (startDate < tomorrow) return 'Today'
  if (startDate < dayAfter) return 'Tomorrow'
  if (startDate < weekEnd) return 'This week'
  return 'Later'
}

interface AgendaViewProps {
  items: PlannerItem[]
  gcalEvents?: GoogleCalendarEvent[]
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

function sourceLabel(item: PlannerItem): string {
  if (item.source === 'CANVAS') return ' · from Canvas'
  if (item.source === 'GOOGLE_TASKS') return ' · Google Tasks'
  return ''
}

function subjectDisplay(item: PlannerItem): string {
  const subj = item.subject
  if (!subj) return 'Other'
  // Google Tasks subjects may be "Google Tasks" or "Google Tasks:suffix" — display as "Google Tasks"
  if (item.source === 'GOOGLE_TASKS') return 'Google Tasks'
  return classLabel(subj)
}

function AgendaRow({ item, group, toggling, onToggle, onDelete }: RowProps) {
  const done = item.completed
  const when = done
    ? `Done ${fmtMonthDay(new Date(item.completedAt ?? item.dueDate))}`
    : dueText(item, group as GroupKey)
  const hot = !done && (group === 'Today' || group === 'Overdue')
  const isGoogleTasks = item.source === 'GOOGLE_TASKS'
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
        <div className="s">{subjectDisplay(item)}{sourceLabel(item)}</div>
      </div>
      {isHigh(item) && !done ? <span className="pl-fl"><FlagIcon />High</span> : <span />}
      <div className={`pl-w${hot ? ' hot' : ''}${done ? ' num' : ''}`}>{when}</div>
      {isGoogleTasks ? (
        <span className="pl-del-ext" title="Remove it in Google Tasks" aria-label="Managed in Google Tasks">
          <TrashIcon7 />
        </span>
      ) : (
        <button type="button" className="t7-x pl-del" aria-label={`Delete ${item.title}`} onClick={() => onDelete(item.id)}>
          <TrashIcon7 />
        </button>
      )}
    </div>
  )
}

function CalIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M3 9h18M8 2v4M16 2v4" />
    </svg>
  )
}

function gcalRowTimeText(ev: GoogleCalendarEvent): string {
  if (ev.isAllDay) return 'All day'
  return fmtClock(new Date(ev.startAt))
}

interface GcalRowProps {
  event: GoogleCalendarEvent
  onOpen: (e: React.SyntheticEvent<HTMLElement>) => void
}

function GcalAgendaRow({ event, onOpen }: GcalRowProps) {
  const timeText = gcalRowTimeText(event)
  return (
    <div
      role="button"
      tabIndex={0}
      data-pl-pop
      aria-haspopup="dialog"
      aria-label={`Google Calendar: ${event.title}, ${timeText}`}
      className="pl-row pl-gcal-row"
      onClick={onOpen}
      onKeyDown={activate(onOpen)}
    >
      <span className="pl-gcal-cal-icon"><CalIcon /></span>
      <i className="pl-gcal-dot" />
      <div className="pl-rt">
        <div className="t">{event.title}</div>
        <div className="s">Google Calendar</div>
      </div>
      <span />
      <div className="pl-w">{timeText}</div>
      <span />
    </div>
  )
}

export default function AgendaView({
  items, gcalEvents, now, prioritySort, showCompleted, toggling, onToggleCompleted, onToggle, onDelete, onAdd,
}: AgendaViewProps) {
  // The school site (myfuturely.app) has no Canvas to link.
  const schoolSite = useIsSchoolSite()
  const { wrapRef, pop, open, close } = useCalPopover()

  const { groups, completed } = useMemo(() => buildGroups(items, now, prioritySort), [items, now, prioritySort])
  // activeCount counts only tasks (not gcal events) — does not affect any counts/progress/due display
  const activeCount = groups.reduce((n, g) => n + g.items.length, 0)

  // Bucket gcal events into the same date groups as tasks (past events are dropped).
  // All gcal state is kept separate from tasks so it never influences task counts.
  const gcalByGroup = useMemo((): Record<GcalGroupKey, GoogleCalendarEvent[]> => {
    const result: Record<GcalGroupKey, GoogleCalendarEvent[]> = {
      Today: [], Tomorrow: [], 'This week': [], Later: [],
    }
    if (!gcalEvents?.length) return result
    const today = startOfDay(now)
    const tomorrow = addDays(today, 1)
    const dayAfter = addDays(today, 2)
    const weekEnd = addDays(today, 7)
    for (const ev of gcalEvents) {
      const key = gcalGroupKey(ev, today, tomorrow, dayAfter, weekEnd)
      if (key) result[key].push(ev)
    }
    // Sort each bucket by start time
    for (const bucket of Object.values(result)) {
      bucket.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())
    }
    return result
  }, [gcalEvents, now])

  if (items.length === 0 && !gcalEvents?.length) {
    return (
      <section className="t7-panel pl-state" aria-live="polite">
        <h2>No tasks yet</h2>
        <p>{schoolSite ? 'Add your first assignment, test or project.' : 'Add your first assignment, or link Canvas from the Canvas menu to bring them in.'}</p>
        <button type="button" className="t7-btn pri" onClick={onAdd}>Add task</button>
      </section>
    )
  }

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <section className="t7-panel pl-ag">
        {activeCount === 0 && (
          <div className="pl-caught">
            <b>All caught up</b>
            <span>Every task is done.</span>
          </div>
        )}
        {groups.map(g => {
          // GCal events never go into Overdue — they are calendar events, not tasks
          const gcal: GoogleCalendarEvent[] = g.key !== 'Overdue'
            ? (gcalByGroup[g.key as GcalGroupKey] ?? [])
            : []

          if (g.items.length === 0 && gcal.length === 0 && g.key !== 'Overdue' && g.key !== 'Today') return null

          // Merge tasks and gcal events by time for chronological display.
          // Priority sort: tasks first (prio-ordered), gcal events appended after.
          type MergedEntry =
            | { kind: 'task'; item: PlannerItem; t: number }
            | { kind: 'gcal'; event: GoogleCalendarEvent; t: number }

          const taskEntries: MergedEntry[] = g.items.map(item => ({
            kind: 'task', item, t: new Date(item.dueDate).getTime(),
          }))
          const gcalEntries: MergedEntry[] = gcal.map(event => ({
            kind: 'gcal', event, t: new Date(event.startAt).getTime(),
          }))

          let merged: MergedEntry[]
          if (prioritySort) {
            // Respect priority ordering for tasks; gcal events appended by time
            merged = [...taskEntries, ...gcalEntries]
          } else {
            merged = [...taskEntries, ...gcalEntries].sort((a, b) => a.t - b.t)
          }

          return (
            <React.Fragment key={g.key}>
              <div className="pl-gh">
                <b>{g.key}</b>
                {g.sub && <span>{g.sub}</span>}
                {/* Count shows only tasks — gcal events are not "due" items */}
                <em>{g.items.length}</em>
              </div>
              {merged.length === 0 && (
                <p className="pl-none">{g.key === 'Overdue' ? 'Nothing overdue.' : 'Nothing due today.'}</p>
              )}
              {merged.map(entry =>
                entry.kind === 'task' ? (
                  <AgendaRow
                    key={`t${entry.item.id}`}
                    item={entry.item}
                    group={g.key}
                    toggling={toggling.has(entry.item.id)}
                    onToggle={onToggle}
                    onDelete={onDelete}
                  />
                ) : (
                  <GcalAgendaRow
                    key={`g${entry.event.id}`}
                    event={entry.event}
                    onOpen={e => open(e, `gcal-${entry.event.id}`, { kind: 'gcal', event: entry.event })}
                  />
                )
              )}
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
      {pop && (
        <CalPopover
          pop={pop}
          now={now}
          onClose={close}
          onToggle={onToggle}
          onDelete={onDelete}
        />
      )}
    </div>
  )
}
