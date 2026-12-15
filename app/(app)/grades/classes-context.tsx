'use client'

import React, { createContext, useContext } from 'react'
import { createPortal } from 'react-dom'
import { onAuthReset } from '@/lib/authState'

/** What the Classes frame (grades/layout.tsx) knows and the tab pages can read. */
export interface ClassesInfo {
  gradeLevel: number | null
  graduationYear: number | null
  classCount: number | null
  /** Last portal sync, ISO string. */
  syncedAt: string | null
  weightedGpa: number | null
  unweightedGpa: number | null
  /** Number of courses the portal GPA covers. */
  gpaCourseCount: number
}

export const EMPTY_INFO: ClassesInfo = {
  gradeLevel: null,
  graduationYear: null,
  classCount: null,
  syncedAt: null,
  weightedGpa: null,
  unweightedGpa: null,
  gpaCourseCount: 0,
}

// The shell re-keys its content on every route change, so the frame remounts on each
// tab switch. Keep the last answers here so the header does not flash empty.
let infoCache: ClassesInfo | null = null
onAuthReset(() => { infoCache = null })
export const readInfoCache = (): ClassesInfo | null => infoCache
export const writeInfoCache = (i: ClassesInfo): void => { infoCache = i }

interface Ctx {
  info: ClassesInfo
  /** The GPA is hidden (ns_hide_gpa, shared with Today). */
  hideGpa: boolean
  /** Element in the tab row where a page puts its own control (grading period, semester, ...). */
  slot: HTMLElement | null
}

const ClassesCtx = createContext<Ctx>({ info: EMPTY_INFO, hideGpa: false, slot: null })

export const ClassesProvider = ClassesCtx.Provider
export const useClasses = (): Ctx => useContext(ClassesCtx)

/** Renders its children into the control slot at the right of the tab row. */
export function TabControl({ children }: { children: React.ReactNode }) {
  const { slot } = useClasses()
  if (!slot) return null
  return createPortal(children, slot)
}
