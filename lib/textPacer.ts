import { isReducedMotionEnabled } from './performanceMode'

// Word-by-word reveal for streamed AI answers (chat page and floating panel).
//
// The model sends text in bursts of ~50–130 characters, which reads as the
// answer landing all at once. The pacer reveals it one word at a time at a
// steady rate. Its one hard rule: everything received is on screen no later
// than CATCH_UP_S after the last chunk arrived. When the backlog is too big
// for the steady rate to meet that deadline, it speeds up just enough to.
// So a finished answer is never held back by more than ~0.6s.

/** Steady reading pace, in words per second. */
export const BASE_WORDS_PER_SEC = 28
/** The reveal never trails the last chunk by more than this (seconds). */
export const CATCH_UP_S = 0.6

export interface PacerState {
  /** Characters revealed so far. */
  shown: number
  /** Fractional words earned but not yet revealed. */
  budget: number
  /** Time of the previous step, in seconds (0 = not running). */
  at: number
}

export const INITIAL_PACER: PacerState = { shown: 0, budget: 0, at: 0 }

// One step = optional leading whitespace + one word (so "**bold**" or "1." is one step).
const WORD = /\s*\S+/g

/** Character offsets where each remaining word ends, starting from `from`. */
function wordEnds(text: string, from: number): number[] {
  const ends: number[] = []
  WORD.lastIndex = from
  for (let m = WORD.exec(text); m; m = WORD.exec(text)) ends.push(m.index + m[0].length)
  return ends
}

/**
 * One animation frame of the reveal.
 *   arrived      all text received so far
 *   now          current time, seconds
 *   lastChunkAt  when the latest text arrived, seconds
 *   streamDone   the answer is complete
 * While the stream is open, a last word with no whitespace after it is held
 * back, since it may be cut mid-word ("Hamle" + "t"). `shown` never goes back.
 */
export function stepPacer(state: PacerState, arrived: string, now: number, lastChunkAt: number, streamDone: boolean): PacerState {
  let ends = wordEnds(arrived, state.shown)
  if (!streamDone && ends.length && !/\s$/.test(arrived)) ends = ends.slice(0, -1)
  if (!ends.length) {
    return { shown: streamDone ? arrived.length : state.shown, budget: 0, at: 0 }
  }
  const dt = state.at ? Math.min(0.1, Math.max(0, now - state.at)) : 1 / 60
  const backlog = ends.length
  // Time left before the deadline; once it has passed, show everything now.
  const left = lastChunkAt + CATCH_UP_S - now
  const rate = left <= 1 / 60 ? Infinity : Math.max(BASE_WORDS_PER_SEC, backlog / left)
  const budget = state.budget + rate * dt
  const n = Math.min(backlog, Math.floor(budget))
  if (n === 0) return { shown: state.shown, budget, at: now }
  const caughtUp = n === backlog
  return {
    shown: streamDone && caughtUp ? arrived.length : ends[n - 1],
    // Leftover budget is dropped once caught up, so the next burst starts steady.
    budget: caughtUp ? 0 : budget - n,
    at: caughtUp ? 0 : now,
  }
}

/** The user's reduced-motion choice: the in-app toggle or the OS setting (as usePerformanceMode). */
export function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined') return false
  return isReducedMotionEnabled() || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
