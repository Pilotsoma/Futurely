'use client'

import React from 'react'
import type { PlannerItem } from '../../lib/api'
import { classKeyOf, classLabel } from './planUtils'

/** The class's one colour as a small dot. The course code always sits beside it. */
export function ClassDot({ subject }: { subject: string | null | undefined }) {
  return <i className={`pl-dot ${classKeyOf(subject)}`} aria-hidden="true" />
}

interface TaskRowProps {
  item: PlannerItem
  /** Right-hand text: a due time or date. */
  meta?: string
  late?: boolean
  onOpen: (e: React.SyntheticEvent<HTMLElement>) => void
}

/**
 * One task as a clean row: class dot, title, the raw course code under it (exactly as
 * HAC or Canvas gave it, cut with an ellipsis, full code on hover) and the due time.
 * Used by Up next, the Unscheduled list and the day popovers.
 */
export default function TaskRow({ item, meta, late = false, onOpen }: TaskRowProps) {
  const code = classLabel(item.subject)
  return (
    <button
      type="button"
      className={`pl-li${late ? ' late' : ''}${item.completed ? ' done' : ''}`}
      data-pl-pop
      aria-haspopup="dialog"
      aria-label={`${item.title}, ${code}${meta ? `, ${late ? 'overdue, was due ' : ''}${meta}` : ''}${item.completed ? ', done' : ''}`}
      onClick={onOpen}
    >
      <ClassDot subject={item.subject} />
      <span className="pl-li-m">
        <b title={item.title}>{item.title}</b>
        <small title={code}>{code}</small>
      </span>
      {meta ? <time>{meta}</time> : null}
    </button>
  )
}
