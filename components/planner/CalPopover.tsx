'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { GoogleCalendarEvent, PlannerItem } from '../../lib/api'
import {
  classLabel, fmtClock, fmtMinSpan, fmtShort, isOverdue,
  type StudyBlock,
} from './planUtils'
import TaskRow, { ClassDot } from './TaskRow'

const POP_W = 300

export type PopTarget =
  | { kind: 'item'; item: PlannerItem }
  | { kind: 'block'; block: StudyBlock }
  | { kind: 'day'; day: Date; items: PlannerItem[]; events?: GoogleCalendarEvent[] }
  /** A titled list, e.g. "Later this week" from Up next or a day's finished tasks. */
  | { kind: 'list'; title: string; sub: string; items: PlannerItem[] }
  | { kind: 'gcal'; event: GoogleCalendarEvent }

export interface PopState { id: string; target: PopTarget; left: number; top: number }

/** Anchors a detail popover under the clicked card, inside the calendar wrapper. */
export function useCalPopover<T extends HTMLElement = HTMLDivElement>() {
  const wrapRef = useRef<T>(null)
  const [pop, setPop] = useState<PopState | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)

  const close = useCallback(() => setPop(null), [])

  const open = useCallback((e: React.SyntheticEvent<HTMLElement>, id: string, target: PopTarget) => {
    triggerRef.current = e.currentTarget
    const wrap = wrapRef.current
    if (!wrap) return
    const w = wrap.getBoundingClientRect()
    const r = e.currentTarget.getBoundingClientRect()
    const left = Math.max(8, Math.min(r.left - w.left, w.width - POP_W - 8))
    setPop(prev => (prev?.id === id ? null : { id, target, left, top: r.bottom - w.top + 6 }))
  }, [])

  useEffect(() => {
    if (!pop) return
    function onDown(e: MouseEvent) {
      const t = e.target as HTMLElement
      if (t.closest('.pl-pop') || t.closest('[data-pl-pop]')) return
      setPop(null)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setPop(null)
        // Return focus to the element that opened the popover so keyboard users
        // can continue navigating from their last position.
        setTimeout(() => { triggerRef.current?.focus() }, 0)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [pop])

  /** Swaps what an open popover shows, keeping its place (a day's list to one task). */
  const swap = useCallback((id: string, target: PopTarget) => setPop(p => (p ? { ...p, id, target } : p)), [])

  return { wrapRef, pop, open, close, swap }
}

/** Enter or Space on a role="button" card does what a click does. */
export function activate(handler: (e: React.SyntheticEvent<HTMLElement>) => void) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handler(e) }
  }
}

interface CalPopoverProps {
  pop: PopState
  now: Date
  /** The three block props are only needed where study blocks are drawn (week view). */
  acceptedKeys?: ReadonlySet<string>
  onClose: () => void
  onToggle: (id: number, completed: boolean) => void
  onDelete: (id: number) => void
  onAcceptBlock?: (key: string) => void
  onRemoveBlock?: (key: string) => void
  /** Opens one task from a day's list. */
  onPick?: (item: PlannerItem) => void
  /** Opens one calendar event from a day's list. */
  onPickEvent?: (event: GoogleCalendarEvent) => void
}

/** Due time for a list row: the time, or the date when it is not today's list. */
function rowMeta(item: PlannerItem, withDate: boolean): string {
  if (item.noDueDate) return ''
  const due = new Date(item.dueDate)
  return withDate ? `${fmtShort(due)}, ${fmtClock(due)}` : fmtClock(due)
}

export default function CalPopover({ pop, now, acceptedKeys, onClose, onToggle, onDelete, onAcceptBlock, onRemoveBlock, onPick, onPickEvent }: CalPopoverProps) {
  const t = pop.target
  const style: React.CSSProperties = { left: pop.left, top: pop.top, width: POP_W }

  if (t.kind === 'day' || t.kind === 'list') {
    const isDay = t.kind === 'day'
    const title = isDay ? t.day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : t.title
    const events = isDay ? t.events ?? [] : []
    const sub = isDay ? `${t.items.length} due${events.length ? `, ${events.length} on your calendar` : ''}` : t.sub
    return (
      <div className="pl-pop t7-white" role="dialog" aria-label={title} style={style}>
        <small>{sub}</small>
        <h3>{title}</h3>
        <div className="pl-pop-l">
          {t.items.map(item => (
            <TaskRow
              key={item.id}
              item={item}
              late={isOverdue(item, now)}
              meta={rowMeta(item, !isDay)}
              onOpen={() => onPick?.(item)}
            />
          ))}
          {events.map(ev => (
            <button key={ev.id} type="button" className="pl-li gc" onClick={() => onPickEvent?.(ev)}>
              <i className="pl-dot gc" aria-hidden="true" />
              <span className="pl-li-m"><b title={ev.title}>{ev.title}</b><small>Google Calendar</small></span>
              <time>{ev.isAllDay ? 'All day' : fmtClock(new Date(ev.startAt))}</time>
            </button>
          ))}
        </div>
      </div>
    )
  }

  if (t.kind === 'item') {
    const item = t.item
    const due = new Date(item.dueDate)
    const late = isOverdue(item, now)
    return (
      <div className="pl-pop t7-white" role="dialog" aria-label={item.title} style={style}>
        <small className={late ? 'late' : undefined}>
          {item.noDueDate
            ? (item.completed ? 'Done, no due date' : 'No due date')
            : <>{late ? 'Overdue, due ' : item.completed ? 'Done, was due ' : 'Due '}{fmtShort(due)}, {fmtClock(due)}</>}
        </small>
        <h3>{item.title}</h3>
        <div className="pl-pop-c"><ClassDot subject={item.subject} /><span title={classLabel(item.subject)}>{classLabel(item.subject)}</span></div>
        {item.source === 'CANVAS' && <p>From Canvas</p>}
        <div className="pl-pop-a">
          {item.completed
            ? <button type="button" className="t7-btn sm" onClick={() => { onToggle(item.id, false); onClose() }}>Mark not done</button>
            : <button type="button" className="t7-btn pri sm" onClick={() => { onToggle(item.id, true); onClose() }}>Mark done</button>}
          <button type="button" className="t7-btn sm" onClick={() => { onDelete(item.id); onClose() }}>Delete</button>
        </div>
      </div>
    )
  }

  if (t.kind === 'gcal') {
    const ev = t.event
    const start = new Date(ev.startAt)
    const end = new Date(ev.endAt)
    const timeLabel = ev.isAllDay
      ? `All day, ${start.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })}`
      : `${fmtClock(start)} to ${fmtClock(end)}`
    return (
      <div className="pl-pop t7-white" role="dialog" aria-label={ev.title} style={style}>
        <small className="pl-pop-gcal-lbl">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="4" width="18" height="17" rx="2" stroke="currentColor" strokeWidth="2" />
            <path d="M3 9h18" stroke="currentColor" strokeWidth="2" />
            <path d="M8 2v4M16 2v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          Google Calendar
        </small>
        <h3>{ev.title}</h3>
        <div className="pl-pop-c">
          <span className="pl-pop-time">{timeLabel}</span>
        </div>
        {ev.location && <p className="pl-pop-loc">{ev.location}</p>}
        {ev.description && <p className="pl-pop-desc">{ev.description}</p>}
      </div>
    )
  }

  const b = t.block
  const accepted = acceptedKeys?.has(b.key) ?? false
  return (
    <div className="pl-pop t7-white" role="dialog" aria-label={`Study block: ${b.title}`} style={style}>
      <small>{fmtShort(b.day)}, {fmtMinSpan(b.startMin, b.endMin)}</small>
      <h3>{b.title}</h3>
      <div className="pl-pop-c"><ClassDot subject={b.subject} /><span title={classLabel(b.subject)}>{classLabel(b.subject)}</span></div>
      <p>For this task, due {b.dueLabel}</p>
      {b.notes && <p className="note">{b.notes}</p>}
      <div className="pl-pop-a">
        {!accepted && <button type="button" className="t7-btn pri sm" onClick={() => { onAcceptBlock?.(b.key); onClose() }}>Accept</button>}
        <button type="button" className="t7-btn sm" onClick={() => { onRemoveBlock?.(b.key); onClose() }}>Remove</button>
      </div>
    </div>
  )
}
