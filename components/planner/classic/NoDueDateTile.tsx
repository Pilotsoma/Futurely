'use client'

import React from 'react'
import type { PlannerItem } from '../../../lib/api'
import type { PopTarget } from './CalPopover'
import { activate } from './CalPopover'
import { calendarOrder, classKeyOf, classLabel } from './planUtils'

interface NoDueDateTileProps {
  items: PlannerItem[]
  onOpen: (e: React.SyntheticEvent<HTMLElement>, id: string, target: PopTarget) => void
  /** Extra class names, e.g. to place it as a cell in the month grid. */
  className?: string
  style?: React.CSSProperties
}

/**
 * Assignments with no due date (Canvas gave none). They belong to no day, so they sit on
 * this tile: above the week grid, and right after the last day in the month grid.
 */
export default function NoDueDateTile({ items, onOpen, className, style }: NoDueDateTileProps) {
  if (items.length === 0) return null
  const sorted = [...items].sort(calendarOrder)
  return (
    <div className={`pl-nd${className ? ` ${className}` : ''}`} style={style} role="group" aria-label={`No due date, ${items.length}`}>
      <div className="pl-nd-l">No due date</div>
      <div className="pl-nd-g">
        {sorted.map(item => (
          <div
            key={item.id}
            role="button"
            tabIndex={0}
            data-pl-pop
            aria-haspopup="dialog"
            className={`pl-dl${item.completed ? ' done' : ''}`}
            title={`${item.title}, ${classLabel(item.subject)}, no due date${item.completed ? ', done' : ''}`}
            onClick={e => onOpen(e, `i${item.id}`, { kind: 'item', item })}
            onKeyDown={activate(e => onOpen(e, `i${item.id}`, { kind: 'item', item }))}
          >
            <i className={`t7-mk ${classKeyOf(item.subject)}`} />
            <div>
              <b>{item.title}</b>
              <span>{classLabel(item.subject)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
