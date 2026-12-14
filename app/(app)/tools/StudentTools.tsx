'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { isRecord, strField, useSavedState } from '@/lib/savedState'
import { ACT_MAX, ACT_MIN, SAT_MAX, SAT_MIN, actToSat, satToAct } from '@/lib/satAct'
import { fmt1, letterFor, numberIn } from '../grades/calc-math'
import '@/components/school/school.css'

// Tools on the school site (myfuturely.app): small helpers for school that
// need no account data. Inputs worth keeping are saved in this browser only.

export default function StudentTools(): React.JSX.Element {
  return (
    <div className="sc-page">
      <div className="t7-ph">
        <div>
          <h1>Tools</h1>
          <p>
            Quick helpers for school. Grade calculators are on <Link href="/grades" className="sc-link">Grades</Link>, and
            college chances on <Link href="/colleges?tab=colleges" className="sc-link">My Future</Link>.
          </p>
        </div>
      </div>
      <div className="sc-tools">
        <StudyTimer />
        <PointsToPercent />
        <SatActConverter />
        <DaysUntil />
      </div>
    </div>
  )
}

// ── Study timer ──────────────────────────────────────────────────────────────

type Phase = 'focus' | 'break'
interface TimerSettings { focus: string; rest: string; sound: string }

const FOCUS_CHOICES = [15, 25, 45, 50]
const BREAK_CHOICES = [5, 10, 15]
const DEFAULT_TIMER: TimerSettings = { focus: '25', rest: '5', sound: 'off' }
const TICK_MS = 250
const MINUTE_MS = 60_000
const RING_R = 56

function parseTimer(raw: unknown): TimerSettings | null {
  if (!isRecord(raw)) return null
  return { focus: strField(raw, 'focus'), rest: strField(raw, 'rest'), sound: strField(raw, 'sound') }
}

function choice(text: string, options: number[], fallback: number): number {
  const n = Number(text)
  return options.includes(n) ? n : fallback
}

function clock(ms: number): string {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** A short, quiet tone. Browsers allow it once the student has pressed Start. */
function chime(): void {
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = 880
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.65)
    osc.onended = () => { void ctx.close() }
  } catch {
    // No audio: the title and the status line still say the block is over.
  }
}

function StudyTimer(): React.JSX.Element {
  const [settings, setSettings] = useSavedState('study-timer', DEFAULT_TIMER, parseTimer)
  const focusMin = choice(settings.focus, FOCUS_CHOICES, 25)
  const restMin = choice(settings.rest, BREAK_CHOICES, 5)
  const [phase, setPhase] = useState<Phase>('focus')
  const [endsAt, setEndsAt] = useState<number | null>(null)
  // Time left in a paused block; null for a block that has not started, which
  // runs its full length (so a new length applies to it).
  const [left, setLeft] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [blocks, setBlocks] = useState(0)
  const [status, setStatus] = useState('')
  const title = useRef<string | null>(null)

  const total = (phase === 'focus' ? focusMin : restMin) * MINUTE_MS
  const running = endsAt !== null
  const remaining = running ? Math.max(0, endsAt - now) : left ?? total

  useEffect(() => {
    if (endsAt === null) return
    const t = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(t)
  }, [endsAt])

  // At the end of a block, move on to the next one and keep going.
  useEffect(() => {
    if (endsAt === null || now < endsAt) return
    const next: Phase = phase === 'focus' ? 'break' : 'focus'
    const ms = (next === 'focus' ? focusMin : restMin) * MINUTE_MS
    if (phase === 'focus') setBlocks(b => b + 1)
    if (settings.sound === 'on') chime()
    setStatus(next === 'break' ? `Focus block done. Take a ${restMin} minute break.` : 'Break over. Back to focus.')
    setPhase(next)
    setLeft(null)
    setEndsAt(Date.now() + ms)
  }, [now, endsAt, phase, focusMin, restMin, settings.sound])

  // The tab title shows the time left, so it is visible from other tabs.
  useEffect(() => {
    if (title.current === null) title.current = document.title
    if (running) document.title = `${clock(remaining)} ${phase === 'focus' ? 'Focus' : 'Break'}`
    else if (title.current) document.title = title.current
  }, [running, remaining, phase])
  useEffect(() => () => { if (title.current) document.title = title.current }, [])

  function startPause(): void {
    if (running) { setLeft(remaining); setEndsAt(null); return }
    setNow(Date.now())
    setEndsAt(Date.now() + (left ?? total))
  }
  function reset(): void {
    setEndsAt(null)
    setPhase('focus')
    setLeft(null)
    setStatus('')
  }
  function skip(): void {
    const next: Phase = phase === 'focus' ? 'break' : 'focus'
    const ms = (next === 'focus' ? focusMin : restMin) * MINUTE_MS
    setPhase(next)
    setLeft(null)
    setEndsAt(running ? Date.now() + ms : null)
  }

  const frac = total > 0 ? remaining / total : 0
  const circ = 2 * Math.PI * RING_R

  return (
    <section className="t7-panel sc-tool" id="timer" aria-labelledby="tl-timer-h">
      <h2 id="tl-timer-h">Study timer</h2>
      <p>Work in focused blocks with short breaks in between.</p>
      <div className="sc-clock">
        <div className="sc-ring" role="timer" aria-label={`${phase === 'focus' ? 'Focus' : 'Break'}, ${clock(remaining)} left`}>
          <svg viewBox="0 0 132 132" aria-hidden="true">
            <circle cx="66" cy="66" r={RING_R} fill="none" stroke="var(--b100)" strokeWidth="10" />
            <circle className="arc" cx="66" cy="66" r={RING_R} fill="none" strokeWidth="10" strokeLinecap="round"
              stroke={phase === 'focus' ? 'var(--primary)' : 'var(--good)'}
              strokeDasharray={`${(circ * frac).toFixed(1)} ${circ.toFixed(1)}`} />
          </svg>
          <b aria-hidden="true">{clock(remaining)}</b>
        </div>
        <div>
          <span className="sc-phase">{phase === 'focus' ? 'Focus' : 'Break'}</span>
          <span className="sc-note">{blocks === 0 ? 'No blocks done yet.' : `${blocks} focus ${blocks === 1 ? 'block' : 'blocks'} done.`}</span>
          <div className="sc-acts">
            <button type="button" className="t7-btn pri" onClick={startPause}>{running ? 'Pause' : remaining < total ? 'Resume' : 'Start'}</button>
            <button type="button" className="t7-btn" onClick={reset}>Reset</button>
            <button type="button" className="t7-btn" onClick={skip}>Skip</button>
          </div>
        </div>
      </div>
      <p className="sc-note" role="status" aria-live="polite">{status}</p>
      <div className="sc-fields two">
        <div className="t7-fd"><span id="tl-focus-l">Focus</span>
          <div className="sc-chips" role="group" aria-labelledby="tl-focus-l">
            {FOCUS_CHOICES.map(m => (
              <button key={m} type="button" aria-pressed={focusMin === m} disabled={running}
                onClick={() => setSettings({ ...settings, focus: String(m) })}>{m} min</button>
            ))}
          </div>
        </div>
        <div className="t7-fd"><span id="tl-rest-l">Break</span>
          <div className="sc-chips" role="group" aria-labelledby="tl-rest-l">
            {BREAK_CHOICES.map(m => (
              <button key={m} type="button" aria-pressed={restMin === m} disabled={running}
                onClick={() => setSettings({ ...settings, rest: String(m) })}>{m} min</button>
            ))}
          </div>
        </div>
      </div>
      <button type="button" className="t7-sw" role="switch" aria-checked={settings.sound === 'on'}
        onClick={() => setSettings({ ...settings, sound: settings.sound === 'on' ? 'off' : 'on' })}>
        Sound when time is up<i />
      </button>
    </section>
  )
}

// ── Points to percent ────────────────────────────────────────────────────────

const CUTOFFS: Array<[letter: string, pct: number]> = [['A', 90], ['B', 80], ['C', 70], ['D', 60]]

function PointsToPercent(): React.JSX.Element {
  const [earned, setEarned] = useState('')
  const [possible, setPossible] = useState('')
  const e = numberIn(earned, 0, 10_000)
  const p = numberIn(possible, 0.01, 10_000)
  const pct = e !== null && p !== null ? (e / p) * 100 : null
  // The next letter up, and the points it would take to reach it.
  const higher = pct === null ? null : [...CUTOFFS].reverse().find(([, cut]) => cut > pct) ?? null
  const missing = higher && p !== null && e !== null ? Math.ceil(((higher[1] / 100) * p - e) * 100 - 1e-6) / 100 : null

  return (
    <section className="t7-panel sc-tool" id="percent" aria-labelledby="tl-pct-h">
      <h2 id="tl-pct-h">Points to percent</h2>
      <p>Turn a score like 42 out of 50 into a percent and a letter.</p>
      <div className="sc-fields two">
        <label className="t7-fd">Points earned
          <input className="t7-in" type="text" inputMode="decimal" placeholder="42" value={earned} onChange={ev => setEarned(ev.target.value)} />
        </label>
        <label className="t7-fd">Points possible
          <input className="t7-in" type="text" inputMode="decimal" placeholder="50" value={possible} onChange={ev => setPossible(ev.target.value)} />
        </label>
      </div>
      <div className="sc-out" aria-live="polite">
        <small>Percent</small>
        <b className={pct === null ? 'dim' : undefined}>{pct === null ? '--' : `${fmt1(pct)}% ${letterFor(pct)}`}</b>
        {higher && missing !== null
          ? <span className="sc-note">{fmt1(missing)} more {missing === 1 ? 'point' : 'points'} would make it {higher[0] === 'A' ? 'an' : 'a'} {higher[0]}.</span>
          : null}
      </div>
    </section>
  )
}

// ── SAT and ACT ──────────────────────────────────────────────────────────────

function SatActConverter(): React.JSX.Element {
  const [from, setFrom] = useState<'sat' | 'act'>('sat')
  const [score, setScore] = useState('')
  const n = from === 'sat' ? numberIn(score, SAT_MIN, SAT_MAX) : numberIn(score, ACT_MIN, ACT_MAX)
  const out = n === null ? null : from === 'sat' ? satToAct(n) : actToSat(n)
  const other = from === 'sat' ? 'ACT' : 'SAT'
  let note = from === 'sat' ? `Enter an SAT total from ${SAT_MIN} to ${SAT_MAX}.` : `Enter an ACT composite from ${ACT_MIN} to ${ACT_MAX}.`
  if (n !== null && out === null) note = 'That score is below the range of the official tables.'
  else if (out !== null) note = 'From the 2018 ACT and SAT concordance tables. Colleges use the same tables.'

  return (
    <section className="t7-panel sc-tool" id="sat-act" aria-labelledby="tl-sat-h">
      <h2 id="tl-sat-h">SAT and ACT converter</h2>
      <p>See the matching score on the other test.</p>
      <div className="t7-vs" role="group" aria-label="Convert from">
        <button type="button" className={from === 'sat' ? 'on' : undefined} aria-pressed={from === 'sat'} onClick={() => { setFrom('sat'); setScore('') }}>SAT to ACT</button>
        <button type="button" className={from === 'act' ? 'on' : undefined} aria-pressed={from === 'act'} onClick={() => { setFrom('act'); setScore('') }}>ACT to SAT</button>
      </div>
      <label className="t7-fd">{from === 'sat' ? 'SAT total' : 'ACT composite'}
        <input className="t7-in" type="text" inputMode="numeric" placeholder={from === 'sat' ? '1280' : '27'} value={score}
          aria-invalid={score.trim() !== '' && n === null} onChange={e => setScore(e.target.value)} />
      </label>
      <div className="sc-out" aria-live="polite">
        <small>{other}</small>
        <b className={out === null ? 'dim' : undefined}>{out === null ? '--' : out}</b>
        <span className="sc-note">{note}</span>
      </div>
    </section>
  )
}

// ── Days until ───────────────────────────────────────────────────────────────

interface Countdown { name: string; date: string }
const DEFAULT_COUNTDOWN: Countdown = { name: '', date: '' }
const DAY_MS = 86_400_000

function parseCountdown(raw: unknown): Countdown | null {
  return isRecord(raw) ? { name: strField(raw, 'name'), date: strField(raw, 'date') } : null
}

/** Whole days from today to a YYYY-MM-DD date, and the weekdays in between (school days). */
function daysUntil(ymd: string, today: Date): { days: number; weekdays: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return null
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const days = Math.round((target.getTime() - start.getTime()) / DAY_MS)
  // Five weekdays in every full week, then count the days left over.
  const fullWeeks = Math.max(0, Math.floor(days / 7))
  let weekdays = fullWeeks * 5
  for (let i = fullWeeks * 7 + 1; i <= days; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i).getDay()
    if (d !== 0 && d !== 6) weekdays++
  }
  return { days, weekdays }
}

function DaysUntil(): React.JSX.Element {
  const [cd, setCd] = useSavedState('countdown', DEFAULT_COUNTDOWN, parseCountdown)
  const [today] = useState(() => new Date())
  const result = cd.date ? daysUntil(cd.date, today) : null
  const what = cd.name.trim() || 'your date'
  let line = 'Pick a date, like a test, a deadline or the last day of school.'
  if (result) {
    if (result.days === 0) line = `${what} is today.`
    else if (result.days < 0) line = `${what} was ${-result.days} ${result.days === -1 ? 'day' : 'days'} ago.`
    else line = `${result.weekdays} school ${result.weekdays === 1 ? 'day' : 'days'} (weekdays) until ${what}.`
  }

  return (
    <section className="t7-panel sc-tool" id="countdown" aria-labelledby="tl-cd-h">
      <h2 id="tl-cd-h">Days until</h2>
      <p>Count down to a test, a deadline or a break.</p>
      <div className="sc-fields two">
        <label className="t7-fd">What
          <input className="t7-in" type="text" placeholder="SAT" value={cd.name} maxLength={60} onChange={e => setCd({ ...cd, name: e.target.value })} />
        </label>
        <label className="t7-fd">Date
          <input className="t7-in" type="date" value={cd.date} onChange={e => setCd({ ...cd, date: e.target.value })} />
        </label>
      </div>
      <div className="sc-out" aria-live="polite">
        <small>Days to go</small>
        <b className={result === null || result.days < 0 ? 'dim' : undefined}>{result === null ? '--' : Math.max(0, result.days)}</b>
        <span className="sc-note">{line}</span>
      </div>
    </section>
  )
}
