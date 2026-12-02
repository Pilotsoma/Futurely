'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { PlannerItem } from '../../lib/api'
import {
  classKeyOf, classLabel, fmtClock, fmtMinSpan, fmtShort, isOverdue,
  type StudyBlock,
} from './planUtils'

const POP_W = 300

export type PopTarget =
  | { kind: 'item'; item: PlannerItem }
  | { kind: 'block'; block: StudyBlock }

export interface PopState { id: string; target: PopTarget; left: number; top: number }

/** Anchors a detail popover under the clicked card, inside the calendar wrapper. */
export function useCalPopover() {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [pop, setPop] = useState<PopState | null>(null)
  const close = useCallback(() => setPop(null), [])

  const open = useCallback((e: React.SyntheticEvent<HTMLElement>, id: string, target: PopTarget) => {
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
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setPop(null) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [pop])

  return { wrapRef, pop, open, close }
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
}

export default function CalPopover({ pop, now, acceptedKeys, onClose, onToggle, onDelete, onAcceptBlock, onRemoveBlock }: CalPopoverProps) {
  const t = pop.target
  const style: React.CSSProperties = { left: pop.left, top: pop.top, width: POP_W }

  if (t.kind === 'item') {
    const item = t.item
    const due = new Date(item.dueDate)
    const late = isOverdue(item, now)
    return (
      <div className="pl-pop t7-white" role="dialog" aria-label={item.title} style={style}>
        <small className={late ? 'late' : undefined}>{late ? 'Overdue, due ' : 'Due '}{fmtShort(due)}, {fmtClock(due)}</small>
        <h3>{item.title}</h3>
        <div className="pl-pop-c"><i className={`t7-mk ${classKeyOf(item.subject)}`} />{classLabel(item.subject)}</div>
        {item.source === 'CANVAS' && <p>From Canvas</p>}
        <div className="pl-pop-a">
          <button type="button" className="t7-btn pri sm" onClick={() => { onToggle(item.id, true); onClose() }}>Mark done</button>
          <button type="button" className="t7-btn sm" onClick={() => { onDelete(item.id); onClose() }}>Delete</button>
        </div>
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
