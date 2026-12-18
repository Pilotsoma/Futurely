'use client'

import React, { useMemo, useState } from 'react'
import type { PlannerItem } from '../../lib/api'
import CalPopover, { useCalPopover } from './CalPopover'
import TaskRow from './TaskRow'
import { ChevIcon7 } from '../v7/icons'
import { addDays, fmtClock, fmtMonthDay, isOverdue, mondayOf, startOfDay } from './planUtils'

const PER_COLUMN = 3
const OVERDUE_OPEN_KEY = 'ns_planner_overdue_open'

interface UpNextProps {
  items: PlannerItem[]
  now: Date
  onToggle: (id: number, completed: boolean) => void
  onDelete: (id: number) => void
  /** "Review" on Overdue: open the full list where tasks can be checked off. */
  onReview: () => void
}

type ColKey = 'overdue' | 'today' | 'tomorrow' | 'week'

interface Column { key: ColKey; label: string; items: PlannerItem[] }

function byDue(a: PlannerItem, b: PlannerItem): number {
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
}

function readOpen(): boolean {
  try { return localStorage.getItem(OVERDUE_OPEN_KEY) !== '0' } catch { return true }
}

/**
 * The first thing on Plan: what is overdue, due today, tomorrow and later this week,
 * up to three clean rows each. Everything else is one click away.
 */
export default function UpNext({ items, now, onToggle, onDelete, onReview }: UpNextProps) {
  const { wrapRef, pop, open, close, swap } = useCalPopover<HTMLElement>()
  const [overdueOpen, setOverdueOpen] = useState(readOpen)

  const cols = useMemo<Column[]>(() => {
    const today = startOfDay(now)
    const tomorrow = addDays(today, 1)
    const dayAfter = addDays(today, 2)
    const weekEnd = addDays(mondayOf(today), 7)
    const overdue: PlannerItem[] = []
    const td: PlannerItem[] = []
    const tm: PlannerItem[] = []
    const wk: PlannerItem[] = []
    for (const i of items) {
      if (i.completed || i.noDueDate) continue
      if (isOverdue(i, now)) { overdue.push(i); continue }
      const due = new Date(i.dueDate)
      if (due < tomorrow) td.push(i)
      else if (due < dayAfter) tm.push(i)
      else if (due < weekEnd) wk.push(i)
    }
    // Most recently missed first: the ones still worth rescuing.
    overdue.sort((a, b) => byDue(b, a))
    ;[td, tm, wk].forEach(l => l.sort(byDue))
    return [
      { key: 'overdue', label: 'Overdue', items: overdue },
      { key: 'today', label: 'Today', items: td },
      { key: 'tomorrow', label: 'Tomorrow', items: tm },
      { key: 'week', label: 'Later this week', items: wk },
    ]
  }, [items, now])

  function toggleOverdue() {
    setOverdueOpen(o => {
      try { localStorage.setItem(OVERDUE_OPEN_KEY, o ? '0' : '1') } catch { /* storage blocked */ }
      return !o
    })
  }

  function meta(col: ColKey, item: PlannerItem): string {
    const due = new Date(item.dueDate)
    if (col === 'overdue') return fmtMonthDay(due)
    if (col === 'week') return `${due.toLocaleDateString('en-US', { weekday: 'short' })}, ${fmtClock(due)}`
    return fmtClock(due)
  }

  const overdue = cols[0]
  const shownCols = overdue.items.length ? cols : cols.slice(1)
  const collapsed = overdue.items.length > 0 && !overdueOpen

  return (
    <section
      className={`pl-un t7-panel${collapsed ? ' oc' : ''}${overdue.items.length ? '' : ' no-od'}`}
      aria-label="Up next"
      ref={wrapRef}
    >
      {shownCols.map(col => {
        const isOd = col.key === 'overdue'
        const rows = col.items.slice(0, PER_COLUMN)
        const more = col.items.length - rows.length
        return (
          <div key={col.key} className={`pl-un-c${isOd ? ' od' : ''}`} role="group" aria-label={`${col.label}, ${col.items.length}`}>
            <div className="pl-un-h">
              {isOd ? (
                <button type="button" className="pl-un-t" aria-expanded={overdueOpen} onClick={toggleOverdue}>
                  <ChevIcon7 className={overdueOpen ? 'dn' : undefined} />
                  <b>{col.label}</b>
                  <em>{col.items.length}</em>
                </button>
              ) : (
                <span className="pl-un-t"><b>{col.label}</b>{col.items.length ? <em>{col.items.length}</em> : null}</span>
              )}
              {isOd && <button type="button" className="pl-link" onClick={onReview}>Review</button>}
            </div>
            {isOd && !overdueOpen ? null : rows.length === 0 ? (
              <p className="pl-un-e">Nothing due. Enjoy it.</p>
            ) : (
              <div className="pl-un-l">
                {rows.map(item => (
                  <TaskRow
                    key={item.id}
                    item={item}
                    late={isOd}
                    meta={meta(col.key, item)}
                    onOpen={e => open(e, `u${item.id}`, { kind: 'item', item })}
                  />
                ))}
                {more > 0 && (
                  <button
                    type="button"
                    className="pl-more"
                    data-pl-pop
                    aria-haspopup="dialog"
                    onClick={e => open(e, `ul-${col.key}`, { kind: 'list', title: col.label, sub: `${col.items.length} ${isOd ? 'overdue' : 'due'}`, items: col.items })}
                  >
                    +{more} more
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })}
      {pop && (
        <CalPopover
          pop={pop}
          now={now}
          onClose={close}
          onToggle={onToggle}
          onDelete={onDelete}
          onPick={item => swap(`u${item.id}`, { kind: 'item', item })}
        />
      )}
    </section>
  )
}
