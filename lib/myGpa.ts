'use client'

import { isRecord, strField, useSavedState } from './savedState'

// The school site (myfuturely.app) has no school portal, so a student's GPA is
// the one they type in on My Future or save from the GPA calculator. It is
// kept in this browser only (lib/savedState.ts). College chances use the
// unweighted GPA; Today shows both.

/** As typed, so a half-typed "3." survives a reload. */
export interface MyGpa {
  unweighted: string
  weighted: string
}

export const EMPTY_GPA: MyGpa = { unweighted: '', weighted: '' }

/** Unweighted GPA is on a 4.0 scale. */
export const UNWEIGHTED_MAX = 4
/** Weighted scales run higher (AP at 5.0, some schools more). */
export const WEIGHTED_MAX = 6

const NAME = 'my-gpa'

function parseMyGpa(raw: unknown): MyGpa | null {
  if (!isRecord(raw)) return null
  return { unweighted: strField(raw, 'unweighted'), weighted: strField(raw, 'weighted') }
}

/** The number in `text` when it is a GPA from above 0 up to `max`, else null. */
export function gpaNumber(text: string, max: number): number | null {
  const t = text.trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 && n <= max ? n : null
}

/** An error for a GPA field, or null when it is empty or fine. */
export function gpaError(text: string, max: number): string | null {
  if (!text.trim()) return null
  return gpaNumber(text, max) === null ? `Enter a GPA from 0.01 to ${max.toFixed(1)}.` : null
}

/** The saved GPA, a setter, and whether it has been read from storage yet. */
export function useMyGpa(): [MyGpa, (next: MyGpa) => void, boolean] {
  return useSavedState<MyGpa>(NAME, EMPTY_GPA, parseMyGpa)
}
