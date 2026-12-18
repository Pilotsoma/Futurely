'use client'

import React, { useMemo, useState } from 'react'
import type { GoogleCalendarEvent, PlannerItem } from '../../../lib/api'
import CalPopover, { activate, useCalPopover } from './CalPopover'
import NoDueDateTile from './NoDueDateTile'
import { PlusIcon7 } from '../../v7/icons'
import { addDays, calendarOrder, classKeyOf, classLabel, dayDiff, isOverdue, sameDay, startOfDay } from './planUtils'

// One task per day; the rest open in a popover from "+N more".
const MAX_VISIBLE = 1
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

interface MonthViewProps {
  items: PlannerItem[]
  /** Any date in the month to show. */
  month: Date
  now: Date
  gcalEvents?: GoogleCalendarEvent[]
  onAddOn: (day: Date) => void
  onReschedule: (item: PlannerItem, newDue: Date) => void
  onToggle: (id: number, completed: boolean) => void
  onDelete: (id: number) => void
}

export default function MonthView({ items, month, now, gcalEvents = [], onAddOn, onReschedule, onToggle, onDelete }: MonthViewProps) {
  const [over, setOver] = useState<number | null>(null)
  const { wrapRef, pop, open, close, swap } = useCalPopover()
  const today = startOfDay(now)

  const year = month.getFullYear()
  const mon = month.getMonth()
  const lead = (new Date(year, mon, 1).getDay() + 6) % 7
  const count = new Date(year, mon + 1, 0).getDate()
  const trail = (7 - ((lead + count) % 7)) % 7

  const gcalByDay = useMemo(() => {
    const out = new Map<number, GoogleCalendarEvent[]>()
    for (const ev of gcalEvents) {
      if (ev.isAllDay) {
        // All-day: use UTC date parts; endAt is exclusive
        const startUtc = new Date(ev.startAt)
        const endUtc = new Date(ev.endAt)
        let cur = new Date(Date.UTC(startUtc.getUTCFullYear(), startUtc.getUTCMonth(), startUtc.getUTCDate()))
        while (cur < endUtc) {
          if (cur.getUTCFullYear() === year && cur.getUTCMonth() === mon) {
            const d = cur.getUTCDate()
            const list = out.get(d) ?? []
            list.push(ev)
            out.set(d, list)
          }
          cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate() + 1))
        }
      } else {
        const start = new Date(ev.startAt)
        if (start.getFullYear() === year && start.getMonth() === mon) {
          const d = start.getDate()
          const list = out.get(d) ?? []
          list.push(ev)
          out.set(d, list)
        }
      }
    }
    return out
  }, [gcalEvents, year, mon])

  const byDay = useMemo(() => {
    const out = new Map<number, PlannerItem[]>()
    // Done items stay on their day (dimmed, after the open ones) so the month stays complete.
    for (const item of items) {
      if (item.noDueDate) continue
      const due = new Date(item.dueDate)
      if (due.getFullYear() !== year || due.getMonth() !== mon) continue
      const list = out.get(due.getDate()) ?? []
      list.push(item)
      out.set(due.getDate(), list)
    }
    out.forEach(list => list.sort(calendarOrder))
    return out
  }, [items, year, mon])
  const undated = useMemo(() => items.filter(i => i.noDueDate), [items])

  function handleDrop(e: React.DragEvent, day: Date) {
    e.preventDefault()
    setOver(null)
    const id = e.dataTransfer.getData('text/plain')
    const item = items.find(i => String(i.id) === id)
    if (!item) return
    const oldDue = new Date(item.dueDate)
    const delta = dayDiff(oldDue, day)
    if (delta === 0) return
    onReschedule(item, addDays(oldDue, delta))
  }

  const cells: React.ReactNode[] = []
  for (let i = 0; i < lead; i++) cells.push(<div key={`l${i}`} className="pl-md x" />)
  for (let d = 1; d <= count; d++) {
    const date = new Date(year, mon, d)
    const wd = (lead + d - 1) % 7
    const list = byDay.get(d) ?? []
    const gcalList = gcalByDay.get(d) ?? []
    // Show at most MAX_VISIBLE task(s), then at most 1 gcal event in the remaining slot.
    const shown = list.slice(0, MAX_VISIBLE)
    const hiddenTasks = list.length - shown.length
    const shownGcal = gcalList.slice(0, hiddenTasks === 0 ? 1 : 0)
    const hiddenGcal = gcalList.length - shownGcal.length
    const totalHidden = hiddenTasks + hiddenGcal
    cells.push(
      <div
        key={d}
        className={`pl-md${wd > 4 ? ' we' : ''}${sameDay(date, today) ? ' now' : ''}${over === d ? ' over' : ''}`}
        onDragOver={e => { e.preventDefault(); setOver(d) }}
        onDragLeave={() => setOver(prev => (prev === d ? null : prev))}
        onDrop={e => handleDrop(e, date)}
      >
        <b>{d}</b>
        <button
          type="button"
          className="pl-md-add"
          aria-label={`Add a task on ${date.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`}
          onClick={() => onAddOn(date)}
        >
          <PlusIcon7 />
        </button>
        {shown.map(item => {
          const late = isOverdue(item, now)
          return (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              data-pl-pop
              aria-haspopup="dialog"
              className={`pl-dl${late ? ' late' : ''}${item.completed ? ' done' : ''}`}
              title={`${item.title}, ${classLabel(item.subject)}${item.completed ? ', done' : ''}`}
              draggable
              onDragStart={e => { e.dataTransfer.setData('text/plain', String(item.id)); e.dataTransfer.effectAllowed = 'move' }}
              onClick={e => open(e, `i${item.id}`, { kind: 'item', item })}
              onKeyDown={activate(e => open(e, `i${item.id}`, { kind: 'item', item }))}
            >
              <i className={`t7-mk ${classKeyOf(item.subject)}`} />
              <div>
                <b>{item.title}</b>
                <span>{late ? 'Overdue, ' : ''}{classLabel(item.subject)}</span>
              </div>
            </div>
          )
        })}
        {shownGcal.map(ev => (
          <div
            key={ev.id}
            role="button"
            tabIndex={0}
            data-pl-pop
            aria-haspopup="dialog"
            aria-label={`Google Calendar event: ${ev.title}`}
            className="pl-dl pl-gcal-ev"
            title={`${ev.title}, Google Calendar`}
            onClick={e => open(e, `gcal-${ev.id}`, { kind: 'gcal', event: ev })}
            onKeyDown={activate(e => open(e, `gcal-${ev.id}`, { kind: 'gcal', event: ev }))}
          >
            <i className="pl-gcal-dot" />
            <div>
              <b>{ev.title}</b>
              <span>{ev.isAllDay ? 'All day' : 'Calendar'}</span>
            </div>
          </div>
        ))}
        {totalHidden > 0 && (
          <button
            type="button"
            className="pl-more"
            data-pl-pop
            aria-haspopup="dialog"
            aria-expanded={pop?.id === `d${d}`}
            aria-label={`Show all ${list.length + gcalList.length} items on ${date.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`}
            onClick={e => open(e, `d${d}`, { kind: 'day', day: date, items: list, events: gcalList })}
          >
            +{totalHidden} more
          </button>
        )}
      </div>,
    )
  }
  // The "No due date" tile comes right after the last day: in the leftover squares of the
  // last week when there are at least 3, else on its own row (and always its own row on phones).
  const tileInTrail = undated.length > 0 && trail >= 3
  for (let i = 0; i < trail; i++) cells.push(<div key={`t${i}`} className={`pl-md x${tileInTrail ? ' fill' : ''}`} />)
  if (undated.length > 0) {
    cells.push(
      <NoDueDateTile
        key="nd"
        items={undated}
        onOpen={open}
        className={`in-month${tileInTrail ? ' trail' : ''}`}
        style={{ gridColumn: tileInTrail ? `span ${trail}` : '1 / -1' }}
      />,
    )
  }

  return (
    <div className="pl-calw" ref={wrapRef}>
      <div className="pl-cal t7-white">
        <div className="pl-sc">
          <div className="pl-mg">
            {WEEKDAYS.map(w => <div key={w} className="pl-mdw">{w}</div>)}
            {cells}
          </div>
        </div>
      </div>
      {pop && (
        <CalPopover
          pop={pop}
          now={now}
          onClose={close}
          onToggle={onToggle}
          onDelete={onDelete}
          onPick={item => swap(`i${item.id}`, { kind: 'item', item })}
          onPickEvent={ev => swap(`gcal-${ev.id}`, { kind: 'gcal', event: ev })}
        />
      )}
    </div>
  )
}
