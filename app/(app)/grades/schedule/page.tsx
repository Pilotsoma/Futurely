'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { api } from '@/lib/api'
import { getSemester } from '@/components/v7/Throughline'
import { TabControl } from '../classes-context'
import { ClSeg, ClassName } from '../cl-motion'
import { ClEmpty, ClError, ClSkeleton, displayClass, teacherName } from '../cl-shared'
import ClassicSchedulePage from '../_classic/SchedulePage'
import { useUiLook } from '@/lib/uiLook'

type ScheduleRow = Record<string, string>

// ── Helpers ──────────────────────────────────────────────────────────────────

function get(row: ScheduleRow, ...keys: string[]): string {
  for (const k of keys) { const v = row[k]; if (v) return v.trim() }
  return ''
}

/**
 * Determine which semester a row belongs to.
 *
 * Rules (in priority order):
 * 1. Course code base ends with A / B  (e.g. "0316A" is 1, "0316B" is 2)
 * 2. Course description last word is A / B (e.g. "AP PRE CALC GT A" is 1)
 * 3. Marking Periods column: M1/M2/M3 is 1, M4/M5/M6 is 2
 * 4. Returns null, the caller handles order-based assignment
 */
function detectSem(row: ScheduleRow): '1' | '2' | null {
  const code = get(row, 'courseCode', 'Course')
  const name = get(row, 'courseName', 'Description')

  // Code base is the part before " - " e.g. "0316A" from "0316A - 16"
  const codeBase = code.split('-')[0].trim()
  const lastCode = codeBase.slice(-1).toUpperCase()
  if (lastCode === 'A') return '1'
  if (lastCode === 'B') return '2'

  // Description last word
  const lastWord = (name.split(/\s+/).pop() ?? '').toUpperCase()
  if (lastWord === 'A') return '1'
  if (lastWord === 'B') return '2'

  // Marking Periods fallback
  const mp = get(row, 'Marking Periods')
  if (mp) {
    if (/M[456]/i.test(mp)) return '2'
    if (/M[123]/i.test(mp)) return '1'
  }

  return null
}

/**
 * Assign semesters to all rows.
 * Rows with no A/B suffix that share a "period slot" (first digit of period)
 * are paired in appearance order: first = sem 1, second = sem 2.
 */
function assignSemesters(rows: ScheduleRow[]): (ScheduleRow & { _sem: '1' | '2' })[] {
  const periodNoLetterCount = new Map<string, number>()

  return rows.map(row => {
    const explicit = detectSem(row)
    if (explicit) return { ...row, _sem: explicit }

    // No letter: use period slot + order of appearance
    const periodSlot = get(row, 'Periods', 'Period', 'period').charAt(0)
    const count = periodNoLetterCount.get(periodSlot) ?? 0
    periodNoLetterCount.set(periodSlot, count + 1)
    return { ...row, _sem: count === 0 ? '1' : '2' }
  })
}

/** Keep only the first occurrence of each course code per semester. */
function dedupeByCode(rows: (ScheduleRow & { _sem: string })[]): (ScheduleRow & { _sem: string })[] {
  const seen = new Set<string>()
  return rows.filter(r => {
    const key = get(r, 'Course', 'courseCode').trim()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

interface Block { period: string; name: string; raw: string; teacher: string; room: string; building: string; days: string }

function toBlock(r: ScheduleRow): Block {
  return {
    period: get(r, 'Periods', 'Period', 'period'),
    name: displayClass(get(r, 'Description', 'courseName', 'Course')),
    raw: get(r, 'Description', 'courseName', 'Course'),
    teacher: get(r, 'Teacher', 'teacher'),
    room: get(r, 'Room', 'room'),
    building: get(r, 'Building'),
    days: get(r, 'Days'),
  }
}

const periodNum = (p: string): number => {
  const n = parseInt(p, 10)
  return Number.isFinite(n) ? n : 99
}

const roomLabel = (r: string) => (!r ? '' : /^\d/.test(r) ? `Rm ${r}` : r)

/** The classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function SchedulePage() {
  return useUiLook() === 'sky' ? <SkySchedulePage /> : <ClassicSchedulePage />
}

function SkySchedulePage() {
  const [schedule, setSchedule] = useState<ScheduleRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeSem, setActiveSem] = useState<'1' | '2' | null>(null)

  function load() {
    setLoading(true)
    setError(null)
    api.portalSchedule()
      .then(r => setSchedule(r.schedule ?? []))
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load schedule'))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const { sem1, sem2 } = useMemo(() => {
    const assigned = assignSemesters(schedule)
    const byPeriod = (a: Block, b: Block) => periodNum(a.period) - periodNum(b.period)
    return {
      sem1: dedupeByCode(assigned.filter(r => r._sem === '1')).map(toBlock).sort(byPeriod),
      sem2: dedupeByCode(assigned.filter(r => r._sem === '2')).map(toBlock).sort(byPeriod),
    }
  }, [schedule])

  // Open on the semester that is running now when the schedule has it.
  const sem = activeSem ?? (getSemester().term === 'Spring' && sem2.length > 0 ? '2' : '1')
  const blocks = sem === '1' ? sem1 : sem2

  const control = schedule.length > 0 ? (
    <TabControl>
      <ClSeg
        group="cl-sem"
        label="Semester"
        value={sem}
        options={(['1', '2'] as const).map(s => ({ value: s, label: `Semester ${s}` }))}
        onChange={setActiveSem}
      />
    </TabControl>
  ) : null

  if (loading) return <ClSkeleton rows={4} label="Opening schedule" />
  if (error) return <ClError message={error} onRetry={load} />
  if (schedule.length === 0) {
    return <ClEmpty title="No schedule yet" body="Connect your school portal and your class periods will show up here." />
  }

  const allMtwrf = blocks.length > 0 && blocks.every(b => b.days.replace(/[^A-Za-z]/g, '').toUpperCase() === 'MTWRF')
  const classWord = blocks.length === 1 ? 'class' : 'classes'

  return (
    <>
      {control}
      <section className="t7-panel cl-sc" aria-label={`Semester ${sem} schedule`}>
        <div className="cl-sc-h">
          <h2>Semester {sem}, {blocks.length} {classWord}</h2>
          <span>{allMtwrf ? 'Meets Monday to Friday' : 'In period order'}</span>
        </div>

        {blocks.length === 0 ? (
          <p className="cl-sc-none">No classes found for this semester.</p>
        ) : (
          <div className="cl-scroll">
            <ol className="cl-sg">
              {blocks.map((b, i) => {
                const room = [roomLabel(b.room), b.building].filter(Boolean).join(', ')
                return (
                  <li className="cl-sp" key={i}>
                    <i />
                    <span className="tm">{b.period ? `Period ${b.period}` : 'Class'}</span>
                    <div className="cl-sb">
                      {b.name ? <ClassName as="b" raw={b.raw} /> : <b>Class</b>}
                      {b.teacher ? <span>{teacherName(b.teacher)}</span> : null}
                      {room ? <span>{room}</span> : null}
                    </div>
                  </li>
                )
              })}
              <li className="cl-sp end" aria-hidden="true"><i /><span className="tm">Day ends</span></li>
            </ol>
          </div>
        )}
      </section>
    </>
  )
}
