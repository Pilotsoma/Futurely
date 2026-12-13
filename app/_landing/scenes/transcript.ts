/** The sample transcript in Scene 2 and where each row lands in the insight view. */

export type CourseGroup = 'strength' | 'grow' | null

export interface Course {
  id: string
  name: string
  grade: string
  group: CourseGroup
  /** Chip tilt in degrees, so the torn strips never line up perfectly. */
  tilt: number
}

export const COURSES: Course[] = [
  { id: 'english', name: 'English III', grade: 'B+', group: 'grow', tilt: 0.9 },
  { id: 'calc', name: 'AP Calculus AB', grade: 'A', group: 'strength', tilt: -1 },
  { id: 'chem', name: 'Chemistry', grade: 'B', group: 'grow', tilt: -0.7 },
  { id: 'macro', name: 'AP Macroeconomics', grade: 'A−', group: null, tilt: 0 },
  { id: 'spanish', name: 'Spanish III', grade: 'A', group: 'strength', tilt: 0.8 },
  { id: 'history', name: 'U.S. History', grade: 'A−', group: null, tilt: 0 },
  { id: 'networking', name: 'Computer Networking', grade: 'A', group: 'strength', tilt: -0.5 },
]

/** Chip order inside each group. Must follow paper order so the rows never cross on the way. */
export const STRENGTHS = ['calc', 'spanish', 'networking']
export const ROOM_TO_GROW = ['english', 'chem']

/** The ruled line under this row survives the rearrange and becomes the Scene 3 path. */
export const THREAD_AFTER_ROW = 3

/** GPA per semester, unweighted 4.0 scale. The last point matches the transcript above. */
export const GPA_TREND = [
  { term: 'Fall, 10th', gpa: 3.21 },
  { term: 'Spring, 10th', gpa: 3.38 },
  { term: 'Fall, 11th', gpa: 3.52 },
  { term: 'Spring, 11th', gpa: 3.67 },
]

/** Scale hugs the data (3.21–3.67) so the line sits close to its baseline. */
export const CHART = {
  width: 400,
  height: 128,
  padX: 44,
  top: 24,
  bottom: 104,
  axisGap: 10,
  min: 3.1,
  max: 3.75,
}

export function chartPoint(i: number, gpa: number): { x: number; y: number } {
  const { width, padX, top, bottom, min, max } = CHART
  const x = padX + (i * (width - padX * 2)) / (GPA_TREND.length - 1)
  const y = bottom - ((gpa - min) / (max - min)) * (bottom - top)
  return { x, y }
}
