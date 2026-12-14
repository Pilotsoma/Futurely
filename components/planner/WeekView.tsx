'use client'

import React, { useMemo, useState } from 'react'
import type { PlannerItem } from '../../lib/api'
import CalPopover, { activate, useCalPopover } from './CalPopover'
import { useAiEnabled } from '../providers/SiteModeProvider'
import NoDueDateTile from './NoDueDateTile'
import {
  addDays, calendarOrder, classKeyOf, classLabel, dayDiff, fmtMinRange, fmtMinSpan, isOverdue, sameDay, startOfDay,
  type StudyBlock,
} from './planUtils'

const HOUR_H = 72
const START_HOUR = 15
const MIN_END_HOUR = 21
const MIN_PX = HOUR_H / 60

interface WeekViewProps {
  items: PlannerItem[]
  weekStart: Date
  now: Date
  blocks: StudyBlock[]
  acceptedKeys: ReadonlySet<string>
  hasPlan: boolean
  planLoading: boolean
  onGenerate: () => void
  onReschedule: (item: PlannerItem, newDue: Date) => void
  onToggle: (id: number, completed: boolean) => void
  onDelete: (id: number) => void
  onAcceptBlock: (key: string) => void
  onRemoveBlock: (key: string) => void
}

function hourLabel(h: number): string {
  const x = h % 12 === 0 ? 12 : h % 12
  return `${x} ${h >= 12 ? 'PM' : 'AM'}`
}

function colorStyle(key: string): React.CSSProperties {
  return { ['--mc' as string]: `var(--c-${key})` }
}

export default function WeekView({
  items, weekStart, now, blocks, acceptedKeys, hasPlan, planLoading,
  onGenerate, onReschedule, onToggle, onDelete, onAcceptBlock, onRemoveBlock,
}: WeekViewProps) {
  const [over, setOver] = useState<string | null>(null)
  const { wrapRef, pop, open, close } = useCalPopover()
  // Study blocks come from the AI study plan, which the school site does not have.
  const aiEnabled = useAiEnabled()
  const today = startOfDay(now)

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart])

  const dueByDay = useMemo(() => {
    const out: PlannerItem[][] = days.map(() => [])
    for (const item of items) {
      if (item.noDueDate) continue
      const idx = dayDiff(weekStart, new Date(item.dueDate))
      if (idx >= 0 && idx < 7) out[idx].push(item)
    }
    out.forEach(list => list.sort(calendarOrder))
    return out
  }, [items, days, weekStart])
  const undated = useMemo(() => items.filter(i => i.noDueDate), [items])

  const weekBlocks = useMemo(() => {
    const byDay: StudyBlock[][] = days.map(() => [])
    for (const b of blocks) {
      const idx = dayDiff(weekStart, b.day)
      if (idx >= 0 && idx < 7) byDay[idx].push(b)
    }
    return byDay
  }, [blocks, days, weekStart])

  const endHour = Math.max(MIN_END_HOUR, Math.ceil(Math.max(0, ...weekBlocks.flat().map(b => b.endMin)) / 60))
  const hours = Array.from({ length: endHour - START_HOUR }, (_, i) => START_HOUR + i)
  const gridH = hours.length * HOUR_H
  const hasBlocks = weekBlocks.some(d => d.length > 0)

  const nowMin = now.getHours() * 60 + now.getMinutes()
  const todayIdx = days.findIndex(d => sameDay(d, today))
  const showNow = todayIdx >= 0 && nowMin >= START_HOUR * 60 && nowMin < endHour * 60
  const nowTop = (nowMin - START_HOUR * 60) * MIN_PX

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

  function dropProps(key: string, day: Date) {
    return {
      onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(key) },
      onDragLeave: () => setOver(prev => (prev === key ? null : prev)),
      onDrop: (e: React.DragEvent) => handleDrop(e, day),
    }
  }

  return (
    <div className="pl-calw" ref={wrapRef}>
      <div className="pl-cal t7-white">
        <NoDueDateTile items={undated} onOpen={open} />
        <div className="pl-sc">
          <div className="pl-wkg">
            <div className="pl-cg">
              <div />
              {days.map((d, i) => {
                const isToday = i === todayIdx
                return (
                  <div key={i} className={`pl-ch${isToday ? ' now' : ''}`}>
                    {d.toLocaleDateString('en-US', { weekday: 'short' })} <b>{d.getDate()}</b>{isToday ? ' Today' : ''}
                  </div>
                )
              })}
            </div>

            <div className="pl-cg pl-lane">
              <div className="pl-lane-l">Due</div>
              {days.map((d, i) => (
                <div key={i} className={`pl-lane-d${over === `l${i}` ? ' over' : ''}`} {...dropProps(`l${i}`, d)}>
                  {dueByDay[i].map(item => {
                    const key = classKeyOf(item.subject)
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
                        <i className={`t7-mk ${key}`} />
                        <div>
                          <b>{item.title}</b>
                          <span>{late ? 'Overdue, ' : ''}{classLabel(item.subject)}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>

            <div className="pl-cg pl-tg" style={{ height: gridH }}>
              <div className="pl-gut">
                {hours.map(h => <div key={h} className="pl-hr">{hourLabel(h)}</div>)}
                {showNow && <span className="pl-nowt" style={{ top: nowTop - 10 }}>{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>}
              </div>
              {days.map((d, i) => (
                <div
                  key={i}
                  className={`pl-dc${i === todayIdx ? ' now' : ''}${over === `c${i}` ? ' over' : ''}`}
                  style={{ ['--hh' as string]: `${HOUR_H}px` }}
                  {...dropProps(`c${i}`, d)}
                >
                  {weekBlocks[i].map(b => {
                    const key = classKeyOf(b.subject)
                    const accepted = acceptedKeys.has(b.key)
                    const len = b.endMin - b.startMin
                    return (
                      <div
                        key={b.key}
                        role="button"
                        tabIndex={0}
                        data-pl-pop
                        aria-haspopup="dialog"
                        className={`pl-ss${accepted ? '' : ' sg'}${len < 60 ? ' sm' : ''}`}
                        style={{ ...colorStyle(key), top: (b.startMin - START_HOUR * 60) * MIN_PX + 2, height: len * MIN_PX - 4 }}
                        aria-label={`${b.title}, ${classLabel(b.subject)}, ${fmtMinSpan(b.startMin, b.endMin)}, ${accepted ? 'added to your week' : 'suggested by Futurely AI'}`}
                        onClick={e => open(e, `b${b.key}`, { kind: 'block', block: b })}
                        onKeyDown={activate(e => open(e, `b${b.key}`, { kind: 'block', block: b }))}
                      >
                        <span className="tm">{fmtMinRange(b.startMin, b.endMin)}{accepted || len < 60 ? '' : <em>Suggested</em>}</span>
                        <b>{b.title}</b>
                        <span>{classLabel(b.subject)}</span>
                      </div>
                    )
                  })}
                  {i === todayIdx && showNow && <div className="pl-nowl" style={{ top: nowTop }} />}
                </div>
              ))}
              {!hasBlocks && aiEnabled && (
                <div className="pl-gridhint">
                  <div>
                    <p>{hasPlan ? 'No study blocks fall in this week.' : 'Study blocks from Futurely AI show up here, dashed until you accept them.'}</p>
                    {!hasPlan && (
                      <button type="button" className="t7-btn sm" onClick={onGenerate} disabled={planLoading}>
                        {planLoading ? 'Building your plan' : 'Generate study plan'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      {pop && (
        <CalPopover
          pop={pop}
          now={now}
          acceptedKeys={acceptedKeys}
          onClose={close}
          onToggle={onToggle}
          onDelete={onDelete}
          onAcceptBlock={onAcceptBlock}
          onRemoveBlock={onRemoveBlock}
        />
      )}
    </div>
  )
}
