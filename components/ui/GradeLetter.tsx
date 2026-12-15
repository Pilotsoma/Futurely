import React from 'react'

type Band = 'a' | 'b' | 'c' | 'd' | 'f'

/** A letter grade's colour band: from the letter (A+, B-, ...) or, failing that, from a 0 to 100 average. */
export function gradeBand(grade: string | null | undefined, avg?: string | number | null): Band | undefined {
  const g = (grade ?? '').trim().toUpperCase()
  const first = g.charAt(0)
  if (first === 'A' || first === 'B' || first === 'C' || first === 'D' || first === 'F') return first.toLowerCase() as Band
  const n = typeof avg === 'number' ? avg : parseFloat(String(avg ?? g))
  if (!Number.isFinite(n)) return undefined
  return n >= 90 ? 'a' : n >= 80 ? 'b' : n >= 70 ? 'c' : n >= 60 ? 'd' : 'f'
}

/**
 * A letter grade in the same coloured box the Grades tab uses, coloured by the
 * student's grade colours (Settings). A number where a letter belongs ("92")
 * is shown as its letter. With nothing to show it renders `empty`.
 */
export default function GradeLetter({ grade, avg, empty = '-' }: {
  grade?: string | null
  avg?: string | number | null
  empty?: string
}) {
  const raw = (grade ?? '').trim()
  const band = gradeBand(raw, avg)
  const letter = raw && !/^\d/.test(raw) ? raw : band ? band.toUpperCase() : ''
  if (!letter) return <>{empty}</>
  return <span className="gl" data-gl={band}>{letter}</span>
}
