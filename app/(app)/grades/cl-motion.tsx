'use client'

/*
 * Classes motion pieces: the sliding mark (tab underline, segmented thumb), the
 * segmented control, the desktop listbox and the shared tooltip. Timings come
 * from the --td-ease-* and --td-dur-* tokens in ../ink-tokens.css; the CSS is in
 * classes.css under "Motion". Every piece honours prefers-reduced-motion and the
 * app's own Reduce motion setting (html.reduce-motion).
 */

import React, {
  cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { useIsPresent } from 'framer-motion'
import NumberFlow from '@number-flow/react'
import { displayClass } from './cl-shared'

// ── Tokens and reduced motion ────────────────────────────────────────────────

function token(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

const toMs = (v: string): number => parseFloat(v) * (/ms$/.test(v) ? 1 : 1000)

export function reducedMotion(): boolean {
  if (typeof window === 'undefined') return false
  return document.documentElement.classList.contains('reduce-motion')
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// ── Safety net ───────────────────────────────────────────────────────────────
// Each motion piece sits in its own boundary: if one throws while rendering or in
// an effect, it is swapped for a plain version and the page keeps working.

type SafeProps = { children: React.ReactNode; fallback: React.ReactNode | ((retry: () => void) => React.ReactNode); name: string }

export class ClSafe extends React.Component<SafeProps, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: unknown) { console.error(`[Classes] ${this.props.name} failed and was replaced`, error) }
  retry = () => this.setState({ failed: false })
  render() {
    if (!this.state.failed) return this.props.children
    const f = this.props.fallback
    return typeof f === 'function' ? f(this.retry) : f
  }
}

// ── Sliding mark ─────────────────────────────────────────────────────────────
// A mark under (or behind) the child with class "on". When "on" moves, the mark
// slides from the old child to the new one (FLIP on transform only).
//
// AppShell keys each page by pathname, so the tab row and the Reports switch are
// remounted on every route change. handOff(group), called on the click that
// navigates, keeps where the mark was; the new mark slides from there. The old
// mark is hidden while its page fades out.

type Box = { x: number; y: number; w: number; h: number }
const live = new Map<string, Box>()
const handoffs = new Map<string, Box & { at: number }>()
/** How long a handoff waits for the next page to mount (a first visit compiles in dev). */
export const HANDOFF_MS = 6000

/** Call on a click that navigates to a page with the same mark group. */
export function handOff(group: string): void {
  const b = live.get(group)
  if (b) handoffs.set(group, { ...b, at: Date.now() })
}

type SlideMarkProps = {
  group: string
  /** The active item's key: a change means slide. */
  active: string
  /** Cover the active child (a thumb) rather than sit under it (an underline). */
  fill?: boolean
  dur: '--td-dur-thumb' | '--td-dur-panel'
  className: string
}

/** Without the mark, the active child's own underline or fill shows (CSS: :not(.cl-slide-on)). */
export function SlideMark(props: SlideMarkProps) {
  return <ClSafe name="Sliding mark" fallback={null}><SlideMarkInner {...props} /></ClSafe>
}

function SlideMarkInner({ group, active, fill, dur, className }: SlideMarkProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const prev = useRef<{ box: Box; active: string } | null>(null)
  const present = useIsPresent()

  useLayoutEffect(() => {
    const mark = ref.current
    const host = mark?.parentElement
    if (!mark || !host) return
    const place = (move: boolean) => {
      const el = host.querySelector<HTMLElement>(':scope > .on')
      if (!el || !el.offsetWidth) {
        mark.style.visibility = 'hidden'
        host.classList.remove('cl-slide-on')
        return
      }
      const box = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }
      mark.style.visibility = ''
      mark.style.left = `${box.x}px`
      mark.style.width = `${box.w}px`
      if (fill) { mark.style.top = `${box.y}px`; mark.style.height = `${box.h}px` }
      host.classList.add('cl-slide-on')
      live.set(group, box)

      let from: Box | null = null
      if (move) {
        if (prev.current) {
          if (prev.current.active !== active) from = prev.current.box
        } else {
          const h = handoffs.get(group)
          if (h && Date.now() - h.at < HANDOFF_MS) from = h
          handoffs.delete(group)
        }
      }
      prev.current = { box, active }
      // A thumb over wrapping items (the report chips) also moves between rows.
      const dy = fill ? from ? from.y - box.y : 0 : 0
      const sy = fill && from && box.h ? from.h / box.h : 1
      if (from && (from.x !== box.x || from.w !== box.w || dy !== 0) && !reducedMotion()) {
        mark.getAnimations().forEach(a => a.cancel())
        mark.animate(
          [
            { transform: `translate(${from.x - box.x}px, ${dy}px) scale(${from.w / box.w}, ${sy})` },
            { transform: 'translate(0, 0) scale(1, 1)' },
          ],
          { duration: toMs(token(dur, '300ms')), easing: token('--td-ease-in-out', 'cubic-bezier(0.77, 0, 0.175, 1)') },
        )
      }
    }
    place(true)
    const ro = new ResizeObserver(() => place(false))
    ro.observe(host)
    return () => ro.disconnect()
  }, [active, group, fill, dur])

  return <span ref={ref} className={className} aria-hidden="true" style={present ? undefined : { opacity: 0 }} />
}

// ── Segmented control ────────────────────────────────────────────────────────

export interface SegOption<T extends string> { value: T; label: React.ReactNode }

export function ClSeg<T extends string>({ group, options, value, onChange, disabled, label, labelledBy }: {
  group: string
  options: Array<SegOption<T>>
  value: T
  onChange: (v: T) => void
  disabled?: boolean
  label?: string
  labelledBy?: string
}) {
  return (
    <div className="cl-seg" role="group" aria-label={label} aria-labelledby={labelledBy}>
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          className={o.value === value ? 'on' : undefined}
          aria-pressed={o.value === value}
          disabled={disabled}
          onClick={() => { if (o.value !== value) onChange(o.value) }}
        >
          {o.label}
        </button>
      ))}
      <SlideMark group={group} active={value} fill dur="--td-dur-thumb" className="cl-seg-th" />
    </div>
  )
}

// ── Listbox ──────────────────────────────────────────────────────────────────
// Desktop: a select-only combobox (WAI-ARIA APG pattern); focus stays on the
// trigger and the open list follows it with aria-activedescendant.
// Touch or under 768px: the native <select>, styled to match.

export interface LbOption { value: string; label: string }

const NARROW = '(max-width: 767.98px), (pointer: coarse)'
function subscribeNarrow(cb: () => void) {
  const m = window.matchMedia(NARROW)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const useNativePicker = () => useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false)

interface LbProps {
  value: string
  options: LbOption[]
  onChange: (v: string) => void
  disabled?: boolean
  /** Accessible name, or the id of a visible label. */
  label?: string
  labelledBy?: string
  /** Extra classes for the trigger and the native select (sizes). */
  className?: string
}

export function ClListbox(props: LbProps) {
  const native = useNativePicker()
  if (native) return <NativePicker {...props} />
  return <ClSafe name="Listbox" fallback={<NativePicker {...props} />}><Listbox {...props} /></ClSafe>
}

function NativePicker({ value, options, onChange, disabled, label, labelledBy, className }: LbProps) {
  return (
    <select
      className={`t7-in cl-lbx-n${className ? ` ${className}` : ''}`}
      value={value}
      disabled={disabled}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      onChange={e => onChange(e.target.value)}
    >
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}

function Listbox({ value, options, onChange, disabled, label, labelledBy, className }: LbProps) {
  const uid = useId()
  const listId = `${uid}lb`
  const optId = (i: number) => `${uid}o${i}`
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const typed = useRef({ s: '', t: 0 })
  const closeTimer = useRef<number | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const [act, setAct] = useState(-1)
  const sel = options.findIndex(o => o.value === value)

  // Put the list on its trigger: below it (above when there is no room), kept 8px
  // inside the window. Written straight to the element in one pass, never through
  // state, so a list that cannot move (stale or missing CSS) cannot loop.
  const place = useCallback(() => {
    const b = btn.current
    const l = list.current
    if (!b || !l) return
    const r = b.getBoundingClientRect()
    const below = window.innerHeight - r.bottom
    const up = below < 260 && r.top > below
    l.style.minWidth = `${r.width}px`
    l.style.top = up ? '' : `${r.bottom + 6}px`
    l.style.bottom = up ? `${window.innerHeight - r.top + 6}px` : ''
    const w = l.offsetWidth
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 8 - w))
    l.style.left = `${left}px`
    l.style.transformOrigin = `${r.left + r.width / 2 - left}px ${up ? '100%' : '0'}`
  }, [])

  function show(i: number) {
    window.clearTimeout(closeTimer.current)
    setAct(i < 0 ? 0 : i)
    setClosing(false)
    setOpen(true)
  }

  function hide() {
    if (!open) return
    setOpen(false)
    setClosing(true)
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setClosing(false), toMs(token('--td-dur-hover', '150ms')) + 30)
  }

  function choose(i: number) {
    const o = options[i]
    if (o && o.value !== value) onChange(o.value)
    hide()
  }

  useEffect(() => () => window.clearTimeout(closeTimer.current), [])

  // Keep the list on its trigger; close on a press outside.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (btn.current?.contains(t) || list.current?.contains(t)) return
      hide()
    }
    const onMove = () => place()
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  })

  useLayoutEffect(() => { if (open) place() }, [open, place])
  useEffect(() => {
    if (!open || act < 0) return
    document.getElementById(optId(act))?.scrollIntoView({ block: 'nearest' })
  }, [open, act]) // eslint-disable-line react-hooks/exhaustive-deps

  function typeAhead(ch: string): number {
    const now = Date.now()
    const t = typed.current
    t.s = now - t.t > 500 ? ch : t.s + ch
    t.t = now
    const q = t.s.toLowerCase()
    const start = open ? act : sel
    // A repeated single letter cycles through the options that start with it.
    const same = q.length > 1 && q.split('').every(c => c === q[0])
    const needle = same ? q[0] : q
    const n = options.length
    const from = same || q.length === 1 ? start + 1 : start
    for (let k = 0; k < n; k++) {
      const i = (((from + k) % n) + n) % n
      if (options[i].label.toLowerCase().startsWith(needle)) return i
    }
    return -1
  }

  function onKey(e: React.KeyboardEvent<HTMLButtonElement>) {
    const k = e.key
    const printable = k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey
    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
        e.preventDefault()
        show(sel)
      } else if (k === 'Home' || k === 'End') {
        e.preventDefault()
        show(k === 'Home' ? 0 : options.length - 1)
      } else if (printable) {
        e.preventDefault()
        const i = typeAhead(k)
        show(i >= 0 ? i : sel)
      }
      return
    }
    const last = options.length - 1
    switch (k) {
      case 'ArrowDown': e.preventDefault(); if (e.altKey) return; setAct(a => Math.min(a + 1, last)); return
      case 'ArrowUp':
        e.preventDefault()
        if (e.altKey) { choose(act); return }
        setAct(a => Math.max(a - 1, 0)); return
      case 'Home': e.preventDefault(); setAct(0); return
      case 'End': e.preventDefault(); setAct(last); return
      case 'PageDown': e.preventDefault(); setAct(a => Math.min(a + 10, last)); return
      case 'PageUp': e.preventDefault(); setAct(a => Math.max(a - 10, 0)); return
      case 'Enter': e.preventDefault(); choose(act); return
      case ' ':
        e.preventDefault()
        // Space adds to a type-ahead in progress, else picks.
        if (Date.now() - typed.current.t < 500 && typed.current.s) { const i = typeAhead(' '); if (i >= 0) setAct(i) }
        else choose(act)
        return
      case 'Escape': e.preventDefault(); e.stopPropagation(); hide(); return
      case 'Tab': choose(act); return // APG: Tab keeps the option it is on, then moves on
      default:
        if (printable) { e.preventDefault(); const i = typeAhead(k); if (i >= 0) setAct(i) }
    }
  }

  const shown = sel >= 0 ? options[sel].label : ''
  return (
    <>
      <button
        ref={btn}
        type="button"
        role="combobox"
        className={`t7-in cl-lbx-t${className ? ` ${className}` : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && act >= 0 ? optId(act) : undefined}
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        disabled={disabled}
        onClick={e => { if (e.detail === 0) return; if (open) hide(); else show(sel) }}
        onKeyDown={onKey}
        onBlur={() => hide()}
      >
        <span className="cl-lbx-v">{shown}</span>
        <svg className="cl-lbx-c" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      {typeof document !== 'undefined' && (open || closing) ? createPortal(
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          aria-labelledby={labelledBy}
          className={`cl-lbx-p${open ? '' : ' out'}`}
          // Keep focus on the trigger when an option is pressed.
          onMouseDown={e => e.preventDefault()}
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              id={optId(i)}
              role="option"
              aria-selected={i === sel}
              className={i === act ? 'act' : undefined}
              onPointerMove={() => { if (open && act !== i) setAct(i) }}
              onClick={() => { if (open) choose(i) }}
            >
              <span>{o.label}</span>
              {i === sel ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m3.5 8.5 3 3 6-7" />
                </svg>
              ) : null}
            </li>
          ))}
        </ul>,
        document.body,
      ) : null}
    </>
  )
}

// ── Tooltip ──────────────────────────────────────────────────────────────────
// 400ms before the first one; once one has shown, the next opens at once while
// the pointer stays nearby (within half a second of the last one closing).

let warmUntil = 0
let anyOpen = 0
const WARM_MS = 500
const DELAY_MS = 400

type TipChildProps = {
  onPointerEnter?: (e: React.PointerEvent<HTMLElement>) => void
  onPointerLeave?: (e: React.PointerEvent<HTMLElement>) => void
  onPointerDown?: (e: React.PointerEvent<HTMLElement>) => void
  onFocus?: (e: React.FocusEvent<HTMLElement>) => void
  onBlur?: (e: React.FocusEvent<HTMLElement>) => void
  'aria-describedby'?: string
}

type TipState = { r: DOMRect; mode: 'anim' | 'instant' }

/** One tooltip's timer and open flag, kept out of render. */
class TipCtl {
  private timer: number | undefined
  private shown = false
  constructor(private set: (s: TipState | null) => void) {}

  close = (): void => {
    window.clearTimeout(this.timer)
    if (this.shown) {
      this.shown = false
      anyOpen = Math.max(0, anyOpen - 1)
      warmUntil = Date.now() + WARM_MS
    }
    this.set(null)
  }

  openFor = (el: HTMLElement): void => {
    window.clearTimeout(this.timer)
    const go = (mode: TipState['mode']) => {
      if (!el.isConnected) return
      if (!this.shown) { this.shown = true; anyOpen++ }
      this.set({ r: el.getBoundingClientRect(), mode })
    }
    if (anyOpen > 0 || Date.now() < warmUntil) go('instant')
    else this.timer = window.setTimeout(() => go(reducedMotion() ? 'instant' : 'anim'), DELAY_MS)
  }
}

type TipProps = {
  text: string
  children: React.ReactElement<TipChildProps>
  /** Point the trigger's aria-describedby at the tip; off when its label already says it. */
  describe?: boolean
}

/** If the tooltip ever fails, the trigger is shown as it is, without one. */
export function Tip(props: TipProps) {
  return <ClSafe name="Tooltip" fallback={props.children}><TipInner {...props} /></ClSafe>
}

function TipInner({ text, children, describe = true }: TipProps) {
  const id = useId()
  const tipRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<TipState | null>(null)
  const [ctl] = useState(() => new TipCtl(setState))
  const close = ctl.close
  const openFor = ctl.openFor

  useEffect(() => close, [close])
  useEffect(() => {
    if (!state) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('scroll', close, true) }
  }, [state, close])

  // Above the trigger, centred; below when there is no room; kept 8px inside the window.
  useLayoutEffect(() => {
    const t = tipRef.current
    if (!state || !t) return
    const { r } = state
    const w = t.offsetWidth
    const h = t.offsetHeight
    const below = r.top - h - 8 < 8
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - 8 - w)
    t.style.left = `${left}px`
    t.style.top = `${below ? r.bottom + 8 : r.top - h - 8}px`
    t.style.transformOrigin = `${r.left + r.width / 2 - left}px ${below ? '0' : '100%'}`
    t.style.visibility = ''
  }, [state])

  const p = children.props
  const child = cloneElement(children, {
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => { p.onPointerEnter?.(e); if (e.pointerType !== 'touch') openFor(e.currentTarget) },
    onPointerLeave: (e: React.PointerEvent<HTMLElement>) => { p.onPointerLeave?.(e); close() },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { p.onPointerDown?.(e); close() },
    onFocus: (e: React.FocusEvent<HTMLElement>) => { p.onFocus?.(e); if (e.target.matches(':focus-visible')) openFor(e.currentTarget) },
    onBlur: (e: React.FocusEvent<HTMLElement>) => { p.onBlur?.(e); close() },
    'aria-describedby': describe && state ? [p['aria-describedby'], id].filter(Boolean).join(' ') : p['aria-describedby'],
  })

  return (
    <>
      {child}
      {state && typeof document !== 'undefined' ? createPortal(
        <div ref={tipRef} id={id} role="tooltip" className={`cl-tip${state.mode === 'anim' ? ' in' : ''}`} style={{ visibility: 'hidden' }}>
          {text}
        </div>,
        document.body,
      ) : null}
    </>
  )
}

/** A class name as the portal gives it (displayClass); hover shows the raw name only if it ever differs. */
export function ClassName({ raw, className, as: Tag = 'span' }: {
  raw: string | null | undefined
  className?: string
  as?: 'span' | 'b' | 'h2'
}) {
  const clean = displayClass(raw)
  const full = (raw ?? '').trim().replace(/\s+/g, ' ')
  const el = <Tag className={className}>{clean}</Tag>
  return full && full !== clean ? <Tip text={full} describe={false}>{el}</Tip> : el
}

// ── Phase 4: numbers, bars, expand, hidden GPA ───────────────────────────────

/**
 * Armed once the student does something on the page (a press or a key), so the
 * numbers roll for their changes but not while the page loads. Spread `arm` on
 * a wrapper (display: contents); React events from portalled controls reach it too.
 */
export function useArmed(): [boolean, { onPointerDownCapture: () => void; onKeyDownCapture: () => void }] {
  const [armed, setArmed] = useState(false)
  const [arm] = useState(() => {
    const on = () => setArmed(true)
    return { onPointerDownCapture: on, onKeyDownCapture: on }
  })
  return [armed, arm]
}

const plain = (value: number, digits: number, trim: boolean) =>
  value.toLocaleString('en-US', { minimumFractionDigits: trim ? 0 : digits, maximumFractionDigits: digits })

/** A number that rolls to its new value when `armed` (a change the student made). */
export function Roll({ value, digits = 2, trim = false, armed, className }: {
  value: number
  digits?: number
  /** Drop trailing zeros: 92, 92.5, 92.45. */
  trim?: boolean
  armed: boolean
  className?: string
}) {
  const text = plain(value, digits, trim)
  if (!Number.isFinite(value)) return <span className={className}>-</span>
  return (
    <ClSafe name="Number roll" fallback={<span className={className}>{text}</span>}>
      <RollInner value={value} digits={digits} trim={trim} armed={armed} className={className} />
    </ClSafe>
  )
}

function RollInner({ value, digits, trim, armed, className }: { value: number; digits: number; trim: boolean; armed: boolean; className?: string }) {
  const [timing] = useState(() => {
    const ease = token('--td-ease-out', 'cubic-bezier(0.23, 1, 0.32, 1)')
    const panel = toMs(token('--td-dur-panel', '300ms'))
    return {
      transformTiming: { duration: panel + 150, easing: ease },
      spinTiming: { duration: panel + 150, easing: ease },
      opacityTiming: { duration: toMs(token('--td-dur-small', '200ms')), easing: 'ease-out' },
    }
  })
  return (
    <NumberFlow
      className={className}
      value={value}
      locales="en-US"
      format={{ minimumFractionDigits: trim ? 0 : digits, maximumFractionDigits: digits }}
      animated={armed && !reducedMotion()}
      respectMotionPreference
      willChange={false}
      {...timing}
    />
  )
}

/**
 * "+0.04" (periwinkle) or "-0.02" (amber) beside a value the student just changed,
 * for 2s. It shows `delta`, the change since before any what-if (the same number as
 * the note beside it), so there is only ever one change number. Nothing shows while
 * `paused` (a slider drag); the note carries it then.
 */
export function DeltaFlash({ value, delta, armed, paused = false, digits = 2 }: {
  /** The value that changed: a new value triggers the flash. */
  value: number
  /** The change to show. */
  delta: number
  armed: boolean
  paused?: boolean
  digits?: number
}) {
  return (
    <ClSafe name="Delta" fallback={null}>
      <DeltaInner value={value} delta={delta} armed={armed} paused={paused} digits={digits} />
    </ClSafe>
  )
}

function DeltaInner({ value, delta, armed, paused, digits }: { value: number; delta: number; armed: boolean; paused: boolean; digits: number }) {
  const f = 10 ** digits
  const [seen, setSeen] = useState(value)
  const [flash, setFlash] = useState<{ d: number; k: number } | null>(null)
  if (value !== seen) {
    setSeen(value)
    const d = Math.round(delta * f) / f
    if (armed && !paused && Number.isFinite(d) && d !== 0) setFlash({ d, k: (flash?.k ?? 0) + 1 })
    else setFlash(null)
  }
  if (!flash || paused) return null
  return (
    <span key={flash.k} className={`cl-dflash ${flash.d > 0 ? 'up' : 'dn'}`} aria-hidden="true" onAnimationEnd={() => setFlash(null)}>
      {flash.d > 0 ? '+' : '-'}{Math.abs(flash.d).toFixed(digits)}
    </span>
  )
}

/**
 * A bar filled with transform: scaleX. Grows from the left the first time it is
 * seen (500ms, staggered by `index`); later values glide (300ms). Remembers values
 * by `id`, so a remount (another grading period) glides instead of growing again.
 */
const barSeen = new Map<string, number>()

export function GrowBar({ id, value, index = 0, className }: { id: string; value: number; index?: number; className: string }) {
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
  return (
    <ClSafe name="Bar" fallback={<span className={className} style={{ transform: `scaleX(${v})` }} />}>
      <GrowBarInner id={id} value={v} index={index} className={className} />
    </ClSafe>
  )
}

function GrowBarInner({ id, value, index, className }: { id: string; value: number; index: number; className: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const prev = barSeen.get(id)
    barSeen.set(id, value)
    const to = `scaleX(${value})`
    if (prev === value || reducedMotion()) return
    const ease = token('--td-ease-out', 'cubic-bezier(0.23, 1, 0.32, 1)')
    el.getAnimations().forEach(a => a.cancel())
    if (prev !== undefined) {
      el.animate([{ transform: `scaleX(${prev})` }, { transform: to }], { duration: toMs(token('--td-dur-panel', '300ms')), easing: ease })
      return
    }
    // First view: empty until it scrolls into sight, then grow.
    const hold = el.animate([{ transform: 'scaleX(0)' }], { duration: 1e9, fill: 'forwards' })
    const io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      io.disconnect()
      hold.cancel()
      el.animate([{ transform: 'scaleX(0)' }, { transform: to }], { duration: 500, delay: index * 40, easing: ease, fill: 'backwards' })
    })
    io.observe(el)
    return () => { io.disconnect(); hold.cancel() }
  }, [id, value, index])
  return <span ref={ref} className={className} style={{ transform: `scaleX(${value})` }} />
}

/**
 * Inline expand (narrow screens): height opens with grid-template-rows 0fr to 1fr,
 * the content fades in after; closing keeps it mounted until the height is shut.
 * Scrolls only when the opened content would end below the fold.
 */
export function Expand({ open, render }: { open: boolean; render: () => React.ReactNode }) {
  return (
    <ClSafe name="Expand" fallback={open ? render() : null}>
      <ExpandInner open={open} render={render} />
    </ClSafe>
  )
}

function ExpandInner({ open, render }: { open: boolean; render: () => React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [present, setPresent] = useState(open)
  if (open && !present) setPresent(true)
  // Mounted open (the first class on load): no scroll; only when the student opens one.
  const wasOpen = useRef(open)

  useEffect(() => {
    const rm = reducedMotion()
    const opening = open && !wasOpen.current
    wasOpen.current = open
    if (!open) {
      const t = window.setTimeout(() => setPresent(false), rm ? 0 : toMs(token('--td-dur-panel', '300ms')) + 40)
      return () => window.clearTimeout(t)
    }
    if (!opening) return
    const t = window.setTimeout(() => {
      const el = ref.current
      if (!el) return
      const r = el.getBoundingClientRect()
      if (r.bottom <= window.innerHeight) return
      // Bring the end into view, but never push the class name above the top bar.
      const by = Math.min(r.bottom - window.innerHeight + 16, r.top - 120)
      if (by > 0) window.scrollBy({ top: by, behavior: rm ? 'auto' : 'smooth' })
    }, rm ? 0 : toMs(token('--td-dur-panel', '300ms')))
    return () => window.clearTimeout(t)
  }, [open])

  if (!present) return null
  return (
    <div ref={ref} className={`cl-exp${open ? ' open' : ''}`}>
      <div className="cl-exp-i">{render()}</div>
    </div>
  )
}

/**
 * A GPA that the eye button can hide: the sharp value and a blurred copy sit in
 * one cell and crossfade (opacity). The blur itself never animates.
 */
export function GpaHide({ text, children, className, hidden, as: Tag = 'span' }: {
  /** The value as text, for the blurred copy. */
  text: string
  /** Hidden from screen readers too while the eye is off. */
  hidden?: boolean
  children?: React.ReactNode
  className?: string
  as?: 'span' | 'b'
}) {
  return (
    <Tag className={`cl-gv${className ? ` ${className}` : ''}`} aria-hidden={hidden || undefined}>
      <span className="cl-gv-s">{children ?? text}</span>
      <span className="cl-gv-b" aria-hidden="true">{text}</span>
    </Tag>
  )
}
