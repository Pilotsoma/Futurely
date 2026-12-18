'use client'

import React, { useEffect, useMemo, useState } from 'react'
import type { PlannerItem } from '../../../lib/api'
import { useIsSchoolSite } from '../../providers/SiteModeProvider'
import {
  addDays, classKeyOf, classLabel, fmtClock, fmtMonthDay, fmtShort, isOverdue, startOfDay,
} from './planUtils'

// ponytail: an assignment only carries a completed flag. There is no
// in-progress, submitted or graded state in the API, so the board has the two
// columns the data supports. Add columns when the backend tracks submission.
type ColKey = 'todo' | 'done'

const COLUMNS: Array<{ key: ColKey; name: string; empty: string }> = [
  { key: 'todo', name: 'To do', empty: 'Nothing left to start.' },
  { key: 'done', name: 'Done', empty: 'Finished work lands here. Drag a card over, or use Move to.' },
]

const DONE_CAP = 12

interface BoardViewProps {
  items: PlannerItem[]
  now: Date
  toggling: ReadonlySet<number>
  onToggle: (id: number, completed: boolean) => void
  onDelete: (id: number) => void
  onAdd: () => void
}

function dueLine(item: PlannerItem, now: Date): { text: string; hot: boolean } {
  const due = new Date(item.dueDate)
  const today = startOfDay(now)
  const clock = fmtClock(due)
  if (item.completed) return { text: `Done ${fmtMonthDay(new Date(item.completedAt ?? item.dueDate))}`, hot: false }
  if (item.noDueDate) return { text: 'No due date', hot: false }
  if (isOverdue(item, now)) return { text: `Overdue, ${fmtShort(due)}`, hot: true }
  if (due < addDays(today, 1)) return { text: `Due tonight, ${clock}`, hot: true }
  if (due < addDays(today, 2)) return { text: `Due tomorrow, ${clock}`, hot: false }
  return { text: `Due ${fmtShort(due)}`, hot: false }
}

export default function BoardView({ items, now, toggling, onToggle, onDelete, onAdd }: BoardViewProps) {
  // The school site (myfuturely.app) has no Canvas to link.
  const schoolSite = useIsSchoolSite()
  const [over, setOver] = useState<ColKey | null>(null)
  const [dragId, setDragId] = useState<number | null>(null)
  const [menuId, setMenuId] = useState<number | null>(null)
  const [showAllDone, setShowAllDone] = useState(false)

  useEffect(() => {
    if (menuId === null) return
    function onDown(e: MouseEvent) {
      if (!(e.target as HTMLElement).closest('.pl-menu, .pl-mv')) setMenuId(null)
    }
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setMenuId(null) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuId])

  const cols = useMemo(() => {
    const todo = items.filter(i => !i.completed).sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime())
    const done = items.filter(i => i.completed).sort((a, b) => new Date(b.completedAt ?? b.dueDate).getTime() - new Date(a.completedAt ?? a.dueDate).getTime())
    return { todo, done }
  }, [items])

  function moveTo(item: PlannerItem, col: ColKey) {
    if (toggling.has(item.id)) return
    if (col === 'done' && !item.completed) onToggle(item.id, true)
    else if (col === 'todo' && item.completed) onToggle(item.id, false)
  }

  function handleDrop(e: React.DragEvent, col: ColKey) {
    e.preventDefault()
    setOver(null)
    setDragId(null)
    const item = items.find(i => String(i.id) === e.dataTransfer.getData('text/plain'))
    if (item) moveTo(item, col)
  }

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
    <div className="pl-bd">
      {COLUMNS.map(col => {
        const all = cols[col.key]
        const list = col.key === 'done' && !showAllDone ? all.slice(0, DONE_CAP) : all
        return (
          <section
            key={col.key}
            className={`pl-bc${over === col.key ? ' over' : ''}`}
            aria-label={col.name}
            onDragOver={e => { if (dragId !== null) { e.preventDefault(); setOver(col.key) } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(prev => (prev === col.key ? null : prev)) }}
            onDrop={e => handleDrop(e, col.key)}
          >
            <div className="pl-bc-h"><h2>{col.name}</h2><span aria-label={`${all.length} cards`}>{all.length}</span></div>
            {list.length === 0 && <p className="pl-be">{col.empty}</p>}
            {list.map(item => {
              const line = dueLine(item, now)
              const other: ColKey = item.completed ? 'todo' : 'done'
              return (
                <article
                  key={item.id}
                  className={`pl-bk${dragId === item.id ? ' drag' : ''}`}
                  draggable
                  onDragStart={e => { e.dataTransfer.setData('text/plain', String(item.id)); e.dataTransfer.effectAllowed = 'move'; setDragId(item.id) }}
                  onDragEnd={() => { setDragId(null); setOver(null) }}
                >
                  <div className="pl-bk-c"><i className={`t7-mk ${classKeyOf(item.subject)}`} />{classLabel(item.subject)}{item.source === 'CANVAS' ? ' · from Canvas' : ''}</div>
                  <b>{item.title}</b>
                  <div className="pl-bk-m">
                    <span className={line.hot ? 'hot' : undefined}>{line.text}</span>
                    <button
                      type="button"
                      className="pl-mv"
                      aria-haspopup="menu"
                      aria-expanded={menuId === item.id}
                      onClick={() => setMenuId(prev => (prev === item.id ? null : item.id))}
                    >
                      Move to
                    </button>
                  </div>
                  {menuId === item.id && (
                    <div className="pl-menu" role="menu">
                      <button type="button" role="menuitem" onClick={() => { moveTo(item, other); setMenuId(null) }}>
                        {other === 'done' ? 'Done' : 'To do'}
                      </button>
                      <button type="button" role="menuitem" onClick={() => { onDelete(item.id); setMenuId(null) }}>Delete task</button>
                    </div>
                  )}
                </article>
              )
            })}
            {col.key === 'done' && all.length > DONE_CAP && (
              <button type="button" className="pl-mv pl-allbtn" onClick={() => setShowAllDone(v => !v)}>
                {showAllDone ? 'Show fewer' : `Show all ${all.length}`}
              </button>
            )}
          </section>
        )
      })}
    </div>
  )
}
