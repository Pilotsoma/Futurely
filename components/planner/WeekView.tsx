'use client'

import React, { useMemo, useState } from 'react'
import type { GoogleCalendarEvent, PlannerItem } from '../../lib/api'
import CalPopover, { activate, useCalPopover } from './CalPopover'
import { useAiEnabled } from '../providers/SiteModeProvider'
import {
  addDays, calendarOrder, classKeyOf, classLabel, dayDiff, fmtClock, fmtMinRange, fmtMinSpan, isOverdue, sameDay, startOfDay,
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
  gcalEvents?: GoogleCalendarEvent[]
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
  items, weekStart, now, blocks, acceptedKeys, hasPlan, planLoading, gcalEvents = [],
  onGenerate, onReschedule, onToggle, onDelete, onAcceptBlock, onRemoveBlock,
}: WeekViewProps) {
  const [over, setOver] = useState<string | null>(null)
  const { wrapRef, pop, open, close } = useCalPopover()
  // Study blocks come from the AI study plan, which the school site does not have.
  const aiEnabled = useAiEnabled()
  const today = startOfDay(now)

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart])

  // All-day GCal events by day index (UTC date parts for all-day, local for timed)
  const gcalAllDayByDay = useMemo(() => {
    const out: GoogleCalendarEvent[][] = days.map(() => [])
    for (const ev of gcalEvents) {
      if (!ev.isAllDay) continue
      // All-day: startAt is midnight UTC of the start date
      const startUtcDate = new Date(ev.startAt)
      const y = startUtcDate.getUTCFullYear(), m = startUtcDate.getUTCMonth(), d = startUtcDate.getUTCDate()
      // Span each day from start to end (endAt exclusive, also midnight UTC)
      const endUtcDate = new Date(ev.endAt)
      let cur = new Date(Date.UTC(y, m, d))
      while (cur < endUtcDate) {
        const idx = dayDiff(weekStart, new Date(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate()))
        if (idx >= 0 && idx < 7) out[idx].push(ev)
        cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate() + 1))
      }
    }
    return out
  }, [gcalEvents, days, weekStart])

  const gcalTimedByDay = useMemo(() => {
    const out: GoogleCalendarEvent[][] = days.map(() => [])
    for (const ev of gcalEvents) {
      if (ev.isAllDay) continue
      const idx = dayDiff(weekStart, new Date(ev.startAt))
      if (idx >= 0 && idx < 7) out[idx].push(ev)
    }
    return out
  }, [gcalEvents, days, weekStart])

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

  // For each day column, detect whether any study block overlaps any timed gcal event.
  // When overlap exists the two sets are rendered in side-by-side half-columns so both
  // remain visible and clickable.
  const splitDays = useMemo(() => days.map((_, i) => {
    const bs = weekBlocks[i]
    const gs = gcalTimedByDay[i]
    if (!bs.length || !gs.length) return false
    const endMin = endHour * 60
    return bs.some(b => {
      const bS = Math.max(b.startMin, START_HOUR * 60)
      const bE = Math.min(b.endMin, endMin)
      if (bE <= bS) return false
      return gs.some(ev => {
        const evStart = new Date(ev.startAt)
        const evEnd = new Date(ev.endAt)
        const eS = Math.max(evStart.getHours() * 60 + evStart.getMinutes(), START_HOUR * 60)
        const eE = Math.min(evEnd.getHours() * 60 + evEnd.getMinutes(), endMin)
        return eE > eS && bS < eE && eS < bE
      })
    })
  }), [days, weekBlocks, gcalTimedByDay, endHour])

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
              {dueByDay.every(l => l.length === 0) && gcalAllDayByDay.every(l => l.length === 0) && (
                <p className="pl-lane-e" role="status">Nothing due this week. Enjoy it.</p>
              )}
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
                  {gcalAllDayByDay[i].map(ev => (
                    <div
                      key={ev.id}
                      role="button"
                      tabIndex={0}
                      data-pl-pop
                      aria-haspopup="dialog"
                      aria-label={`Google Calendar event: ${ev.title}, all day`}
                      className="pl-dl pl-gcal-ev"
                      title={`${ev.title}, Google Calendar, all day`}
                      onClick={e => open(e, `gcal-${ev.id}`, { kind: 'gcal', event: ev })}
                      onKeyDown={activate(e => open(e, `gcal-${ev.id}`, { kind: 'gcal', event: ev }))}
                    >
                      <i className="pl-gcal-dot" />
                      <div>
                        <b>{ev.title}</b>
                        <span>All day</span>
                      </div>
                    </div>
                  ))}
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
                    // When overlapping with gcal events use the left half-column
                    const split = splitDays[i]
                    return (
                      <div
                        key={b.key}
                        role="button"
                        tabIndex={0}
                        data-pl-pop
                        aria-haspopup="dialog"
                        className={`pl-ss${accepted ? '' : ' sg'}${len < 60 ? ' sm' : ''}`}
                        style={{
                          ...colorStyle(key),
                          top: (b.startMin - START_HOUR * 60) * MIN_PX + 2,
                          height: len * MIN_PX - 4,
                          ...(split && { left: 4, right: 'auto', width: 'calc(50% - 6px)' }),
                        }}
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
                  {gcalTimedByDay[i].map(ev => {
                    const startMs = new Date(ev.startAt)
                    const endMs = new Date(ev.endAt)
                    const startMin = startMs.getHours() * 60 + startMs.getMinutes()
                    const endMin = endMs.getHours() * 60 + endMs.getMinutes()
                    const clampedStart = Math.max(startMin, START_HOUR * 60)
                    const clampedEnd = Math.min(endMin, endHour * 60)
                    if (clampedEnd <= clampedStart) return null
                    const len = clampedEnd - clampedStart
                    // When overlapping with study blocks use the right half-column
                    const split = splitDays[i]
                    return (
                      <div
                        key={ev.id}
                        role="button"
                        tabIndex={0}
                        data-pl-pop
                        aria-haspopup="dialog"
                        aria-label={`Google Calendar event: ${ev.title}, ${fmtClock(startMs)} to ${fmtClock(endMs)}`}
                        className={`pl-gcal-timed${len < 60 ? ' sm' : ''}`}
                        style={{
                          top: (clampedStart - START_HOUR * 60) * MIN_PX + 2,
                          height: len * MIN_PX - 4,
                          ...(split && { left: 'calc(50% + 2px)', right: 5, width: 'auto' }),
                        }}
                        title={`${ev.title}, ${fmtClock(startMs)}`}
                        onClick={e => open(e, `gcal-${ev.id}`, { kind: 'gcal', event: ev })}
                        onKeyDown={activate(e => open(e, `gcal-${ev.id}`, { kind: 'gcal', event: ev }))}
                      >
                        <span className="tm">{fmtClock(startMs)}</span>
                        <b>{ev.title}</b>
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
