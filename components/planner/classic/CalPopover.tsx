'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { GoogleCalendarEvent, PlannerItem } from '../../../lib/api'
import {
  classKeyOf, classLabel, fmtClock, fmtMinSpan, fmtShort, isOverdue,
  type StudyBlock,
} from './planUtils'

const POP_W = 300

export type PopTarget =
  | { kind: 'item'; item: PlannerItem }
  | { kind: 'block'; block: StudyBlock }
  | { kind: 'day'; day: Date; items: PlannerItem[]; events?: GoogleCalendarEvent[] }
  | { kind: 'gcal'; event: GoogleCalendarEvent }

export interface PopState { id: string; target: PopTarget; left: number; top: number }

/** Anchors a detail popover under the clicked card, inside the calendar wrapper. */
export function useCalPopover() {
  const wrapRef = useRef<HTMLDivElement>(null)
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
  /** Opens a Google Calendar event picked from a day's list. */
  onPickEvent?: (event: GoogleCalendarEvent) => void
}

export default function CalPopover({ pop, now, acceptedKeys, onClose, onToggle, onDelete, onAcceptBlock, onRemoveBlock, onPick, onPickEvent }: CalPopoverProps) {
  const t = pop.target
  const style: React.CSSProperties = { left: pop.left, top: pop.top, width: POP_W }

  if (t.kind === 'day') {
    const label = t.day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
    const events = t.events ?? []
    const countLabel = [
      t.items.length > 0 || events.length === 0 ? `${t.items.length} due` : null,
      events.length > 0 ? `${events.length} ${events.length === 1 ? 'event' : 'events'}` : null,
    ].filter(Boolean).join(', ')
    return (
      <div className="pl-pop t7-white" role="dialog" aria-label={`${countLabel}, ${label}`} style={style}>
        <small>{countLabel}</small>
        <h3>{label}</h3>
        <div className="pl-pop-l">
          {t.items.map(item => {
            const late = isOverdue(item, now)
            return (
              <button key={item.id} type="button" className={`pl-dl${late ? ' late' : ''}${item.completed ? ' done' : ''}`} onClick={() => onPick?.(item)}>
                <i className={`t7-mk ${classKeyOf(item.subject)}`} />
                <div>
                  <b>{item.title}</b>
                  <span>{late ? 'Overdue, ' : item.completed ? 'Done, ' : ''}{classLabel(item.subject)}, {fmtClock(new Date(item.dueDate))}</span>
                </div>
              </button>
            )
          })}
          {events.map(ev => (
            <button key={`gcal-${ev.id}`} type="button" className="pl-dl pl-gcal-ev" onClick={() => onPickEvent?.(ev)}>
              <i className="pl-gcal-dot" />
              <div>
                <b>{ev.title}</b>
                <span>Google Calendar, {ev.isAllDay ? 'All day' : fmtClock(new Date(ev.startAt))}</span>
              </div>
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
        <div className="pl-pop-c"><i className={`t7-mk ${classKeyOf(item.subject)}`} />{classLabel(item.subject)}</div>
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
      <div className="pl-pop-c"><i className={`t7-mk ${classKeyOf(b.subject)}`} />{classLabel(b.subject)}</div>
      <p>For this task, due {b.dueLabel}</p>
      {b.notes && <p className="note">{b.notes}</p>}
      <div className="pl-pop-a">
        {!accepted && <button type="button" className="t7-btn pri sm" onClick={() => { onAcceptBlock?.(b.key); onClose() }}>Accept</button>}
        <button type="button" className="t7-btn sm" onClick={() => { onRemoveBlock?.(b.key); onClose() }}>Remove</button>
      </div>
    </div>
  )
}
