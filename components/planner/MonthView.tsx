'use client'

import React, { useEffect, useMemo, useState } from 'react'
import type { GoogleCalendarEvent, PlannerItem } from '../../lib/api'
import CalPopover, { activate, useCalPopover } from './CalPopover'
import { ClassDot } from './TaskRow'
import { PlusIcon7 } from '../v7/icons'
import { addDays, calendarOrder, classLabel, dayDiff, fmtClock, fmtShort, isOverdue, sameDay, startOfDay } from './planUtils'

// Up to three chips a day; past that, two chips and "+N more". Finished work folds into "N done".
const MAX_CHIPS = 3
const HOVER_DELAY_MS = 350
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

  // Hover card for a chip: full title, course code and due time, after a short rest.
  const [hover, setHover] = useState<{ item: PlannerItem; el: HTMLElement } | null>(null)
  const [tip, setTip] = useState<{ id: number; left: number; top: number } | null>(null)
  useEffect(() => {
    if (!hover) return
    const t = setTimeout(() => {
      const wrap = wrapRef.current
      if (!wrap || !hover.el.isConnected) return
      const w = wrap.getBoundingClientRect()
      const r = hover.el.getBoundingClientRect()
      setTip({ id: hover.item.id, left: Math.max(8, Math.min(r.left - w.left, w.width - 268)), top: r.bottom - w.top + 6 })
    }, HOVER_DELAY_MS)
    return () => clearTimeout(t)
  }, [hover, wrapRef])
  const clearTip = () => setHover(null)
  const tipItem = tip && hover && hover.item.id === tip.id ? hover.item : null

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
  const monthEmpty = useMemo(() => {
    for (const list of byDay.values()) if (list.some(i => !i.completed)) return false
    return gcalByDay.size === 0
  }, [byDay, gcalByDay])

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
    const openItems = list.filter(i => !i.completed)
    const doneItems = list.filter(i => i.completed)
    const gcalList = gcalByDay.get(d) ?? []
    const total = openItems.length + gcalList.length
    const slots = total > MAX_CHIPS ? MAX_CHIPS - 1 : MAX_CHIPS
    const shown = openItems.slice(0, slots)
    const shownGcal = gcalList.slice(0, Math.max(0, slots - shown.length))
    const hidden = total - shown.length - shownGcal.length
    const dayLabel = date.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
    const isPast = date < today
    cells.push(
      <div
        key={d}
        className={`pl-md${wd > 4 ? ' we' : ''}${isPast ? ' past' : ''}${sameDay(date, today) ? ' now' : ''}${over === d ? ' over' : ''}`}
        onDragOver={e => { e.preventDefault(); setOver(d) }}
        onDragLeave={() => setOver(prev => (prev === d ? null : prev))}
        onDrop={e => handleDrop(e, date)}
      >
        <b>{d}</b>
        <button
          type="button"
          className="pl-md-add"
          aria-label={`Add a task on ${dayLabel}`}
          onClick={() => onAddOn(date)}
        >
          <PlusIcon7 />
        </button>
        {shown.map(item => {
          const late = isOverdue(item, now)
          const due = new Date(item.dueDate)
          return (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              data-pl-pop
              aria-haspopup="dialog"
              aria-label={`${item.title}, ${classLabel(item.subject)}, ${late ? 'overdue, was due' : 'due'} ${fmtClock(due)}`}
              className={`pl-chip${late ? ' late' : ''}`}
              draggable
              onDragStart={e => { clearTip(); e.dataTransfer.setData('text/plain', String(item.id)); e.dataTransfer.effectAllowed = 'move' }}
              onMouseEnter={e => setHover({ item, el: e.currentTarget })}
              onMouseLeave={() => clearTip()}
              onClick={e => { clearTip(); open(e, `i${item.id}`, { kind: 'item', item }) }}
              onKeyDown={activate(e => { clearTip(); open(e, `i${item.id}`, { kind: 'item', item }) })}
            >
              <ClassDot subject={item.subject} />
              <span>{item.title}</span>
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
            className="pl-chip gc"
            title={`${ev.title}, Google Calendar${ev.isAllDay ? ', all day' : `, ${fmtClock(new Date(ev.startAt))}`}`}
            onClick={e => open(e, `gcal-${ev.id}`, { kind: 'gcal', event: ev })}
            onKeyDown={activate(e => open(e, `gcal-${ev.id}`, { kind: 'gcal', event: ev }))}
          >
            <i className="pl-dot gc" aria-hidden="true" />
            <span>{ev.title}</span>
          </div>
        ))}
        {hidden > 0 && (
          <button
            type="button"
            className="pl-more"
            data-pl-pop
            aria-haspopup="dialog"
            aria-expanded={pop?.id === `d${d}`}
            aria-label={`Show all ${total} on ${dayLabel}`}
            onClick={e => open(e, `d${d}`, { kind: 'day', day: date, items: openItems, events: gcalList })}
          >
            +{hidden} more
          </button>
        )}
        {doneItems.length > 0 && (
          <button
            type="button"
            className="pl-done"
            data-pl-pop
            aria-haspopup="dialog"
            aria-expanded={pop?.id === `dd${d}`}
            aria-label={`${doneItems.length} done on ${dayLabel}, show them`}
            onClick={e => open(e, `dd${d}`, { kind: 'list', title: date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }), sub: `${doneItems.length} done`, items: doneItems })}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {doneItems.length} done
          </button>
        )}
      </div>,
    )
  }
  for (let i = 0; i < trail; i++) cells.push(<div key={`t${i}`} className="pl-md x" />)

  return (
    <div className="pl-calw" ref={wrapRef}>
      <div className="pl-cal t7-white">
        <div className="pl-sc">
          <div className="pl-mg">
            {WEEKDAYS.map(w => <div key={w} className="pl-mdw">{w}</div>)}
            {cells}
          </div>
        </div>
        {monthEmpty && (
          <div className="pl-empty" role="status">
            <div><b>Nothing due this month.</b><span>Enjoy it.</span></div>
          </div>
        )}
      </div>
      {tip && tipItem && !pop && (
        <div className="pl-tip t7-white" role="tooltip" style={{ left: tip.left, top: tip.top }}>
          <b>{tipItem.title}</b>
          <span className="pl-tip-c"><ClassDot subject={tipItem.subject} /><span>{classLabel(tipItem.subject)}</span></span>
          <small className={isOverdue(tipItem, now) ? 'late' : undefined}>
            {isOverdue(tipItem, now) ? 'Overdue, was due ' : 'Due '}{fmtShort(new Date(tipItem.dueDate))}, {fmtClock(new Date(tipItem.dueDate))}
          </small>
        </div>
      )}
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
