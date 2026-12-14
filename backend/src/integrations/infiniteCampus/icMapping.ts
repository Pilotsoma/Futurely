/**
 * Pure mappers from Infinite Campus (Campus Student portal) JSON onto the shapes
 * the Grades tab already reads for HAC: /classwork, /schedule, /contact-teachers.
 *
 * IC's portal routes are undocumented. Field names come from two independent
 * open-source clients (npm "infinite-campus" 3.1.2 for /resources/portal/grades
 * and /roster; "ic_parent_api" for /api/portal/assignment/listView) and every
 * field is treated as optional, so a missing field degrades a value to blank
 * instead of breaking the page.
 */
import type { HACClass, HACScore } from '../grades/hacClient'

// ── IC response types (only the fields we read; all optional) ──────────────────

export interface IcGradingTask {
  taskName?: string
  progressScore?: string | null
  progressPercent?: number | string | null
  score?: string | null
  percent?: number | string | null
}

export interface IcGradeCourse {
  _id?: string
  sectionID?: number
  courseName?: string
  courseNumber?: string
  sectionNumber?: string | number
  roomName?: string
  teacherDisplay?: string
  dropped?: boolean
  gradingTasks?: IcGradingTask[]
}

export interface IcGradeTerm {
  termID?: number
  termName?: string
  termSeq?: number
  startDate?: string
  endDate?: string
  courses?: IcGradeCourse[]
}

export interface IcGradesSchool {
  schoolID?: number
  displayName?: string
  terms?: IcGradeTerm[]
}

export interface IcPlacement {
  termID?: number
  termName?: string
  termSeq?: number
  startDate?: string
  endDate?: string
  periodName?: string
  periodSequence?: number
  roomName?: string
  teacherDisplay?: string
  term?: { termID?: number; termName?: string; startDate?: string; endDate?: string; seq?: number }
}

export interface IcRosterCourse {
  _id?: string
  sectionID?: number
  courseName?: string
  courseNumber?: string
  sectionNumber?: string | number
  roomName?: string
  teacherDisplay?: string
  schoolName?: string
  dropped?: boolean
  sectionPlacements?: IcPlacement[]
}

export interface IcAssignment {
  sectionID?: number
  assignmentName?: string
  dueDate?: string | null
  assignedDate?: string | null
  score?: string | number | null
  scorePoints?: string | number | null
  scorePercentage?: string | number | null
  totalPoints?: string | number | null
  termIDs?: number[]
  active?: boolean
  missing?: boolean
  late?: boolean
  dropped?: boolean
  notGraded?: boolean
  incomplete?: boolean
  exempt?: boolean
  // Category names are not in the documented listView fields; read them if IC sends them.
  groupName?: string
  categoryName?: string
}

// ── helpers ────────────────────────────────────────────────────────────────────

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace('%', '').trim())
  return Number.isFinite(n) ? n : null
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

/** "2026-09-14" or "2026-09-14T00:00:00" → that calendar day (UTC ms), or null. */
function dayOf(v: unknown): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(v))
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null
}

/** ISO date → "MM/DD/YYYY", the format HAC uses and the Grades tab parses. */
export function usDate(v: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(v))
  return m ? `${m[2]}/${m[3]}/${m[1]}` : str(v)
}

function dayOfUs(v: string): number | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v)
  return m ? Date.UTC(+m[3], +m[1] - 1, +m[2]) : null
}

function todayUtc(now: Date): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
}

function inRange(start: unknown, end: unknown, day: number): boolean {
  const s = dayOf(start), e = dayOf(end)
  return s !== null && e !== null && s <= day && day <= e
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The grade IC shows for a course in a term. Tasks are e.g. "Progress Grade",
 * "Quarter Grade", "Semester Final"; in-progress values win over posted ones.
 * Returns the percent ("93.45") when there is one, else the letter, else null.
 */
export function courseAverage(tasks: IcGradingTask[] | undefined): string | null {
  const list = tasks ?? []
  for (const t of list) {
    const p = num(t.progressPercent) ?? num(t.percent)
    if (p !== null) return p.toFixed(2)
  }
  for (const t of list) {
    const letter = str(t.progressScore) || str(t.score)
    if (letter) return letter
  }
  return null
}

/** The school record with the most courses (students enrolled at one school have one). */
function mainSchool(grades: IcGradesSchool[]): IcGradesSchool | null {
  let best: IcGradesSchool | null = null
  let bestCount = -1
  for (const s of grades ?? []) {
    const count = (s.terms ?? []).reduce((n, t) => n + (t.courses?.length ?? 0), 0)
    if (count > bestCount) { best = s; bestCount = count }
  }
  return best
}

function sortedTerms(school: IcGradesSchool | null): IcGradeTerm[] {
  return [...(school?.terms ?? [])]
    .filter(t => str(t.termName))
    .sort((a, b) => (a.termSeq ?? 0) - (b.termSeq ?? 0))
}

/**
 * The term to show by default: the one today falls in, else the latest term
 * that already has grades, else the last term.
 */
export function pickCurrentTerm(terms: IcGradeTerm[], now: Date): IcGradeTerm | null {
  if (!terms.length) return null
  const day = todayUtc(now)
  const current = terms.find(t => inRange(t.startDate, t.endDate, day))
  if (current) return current
  const graded = [...terms].reverse().find(t => (t.courses ?? []).some(c => courseAverage(c.gradingTasks) !== null))
  return graded ?? terms[terms.length - 1]
}

function placementFor(course: IcRosterCourse | undefined, term: IcGradeTerm | null, now: Date): IcPlacement | undefined {
  const ps = course?.sectionPlacements ?? []
  if (!ps.length) return undefined
  const termId = term?.termID
  const termName = str(term?.termName)
  return (
    (termId !== undefined ? ps.find(p => (p.termID ?? p.term?.termID) === termId) : undefined) ??
    (termName ? ps.find(p => sameName(str(p.termName ?? p.term?.termName), termName)) : undefined) ??
    ps.find(p => inRange(p.startDate ?? p.term?.startDate, p.endDate ?? p.term?.endDate, todayUtc(now))) ??
    ps[0]
  )
}

/** One listView assignment → the HAC score row the Grades tab renders. */
export function mapAssignment(a: IcAssignment): HACScore {
  const total = num(a.totalPoints)
  const notCounted = a.dropped || a.notGraded || a.exempt
  const earned = notCounted ? null : (num(a.scorePoints) ?? num(a.score))
  const pct = notCounted ? null : (num(a.scorePercentage) ?? (earned !== null && total ? (earned / total) * 100 : null))
  const percentage =
    pct !== null ? `${pct.toFixed(2)}%`
      : a.dropped ? 'Dropped'
      : a.exempt ? 'Exempt'
      : a.missing ? 'Missing'
      : ''
  return {
    name: str(a.assignmentName),
    category: str(a.groupName) || str(a.categoryName),
    score: earned,
    totalPoints: total,
    percentage,
    dateDue: usDate(a.dueDate ?? a.assignedDate),
  }
}

export interface IcClassworkResult {
  classes: HACClass[]
  availablePeriods: string[]
  currentPeriod: string
}

/**
 * /classwork for Infinite Campus. "Periods" in the Grades tab are IC terms
 * (e.g. "Q1", "S1"); `period` picks one by name, otherwise the current term.
 */
export function mapClasswork(
  input: { grades: IcGradesSchool[]; roster: IcRosterCourse[]; assignments: IcAssignment[] },
  period: string | undefined,
  now: Date,
): IcClassworkResult {
  const terms = sortedTerms(mainSchool(input.grades))
  const availablePeriods = [...new Set(terms.map(t => str(t.termName)))]
  const requested = period ? terms.find(t => sameName(str(t.termName), period)) : undefined
  const term = requested ?? pickCurrentTerm(terms, now)
  if (!term) return { classes: [], availablePeriods, currentPeriod: '' }

  const rosterBySection = new Map<number, IcRosterCourse>()
  for (const r of input.roster ?? []) if (r.sectionID !== undefined) rosterBySection.set(r.sectionID, r)

  const classes: HACClass[] = (term.courses ?? [])
    .filter(c => !c.dropped && str(c.courseName))
    .map(c => {
      const roster = c.sectionID !== undefined ? rosterBySection.get(c.sectionID) : undefined
      const placement = placementFor(roster, term, now)
      const scores = (input.assignments ?? [])
        .filter(a => a.sectionID !== undefined && a.sectionID === c.sectionID && a.active !== false)
        .filter(a => !a.termIDs?.length || term.termID === undefined || a.termIDs.includes(term.termID))
        .map(mapAssignment)
        .sort((x, y) => (dayOfUs(y.dateDue) ?? 0) - (dayOfUs(x.dateDue) ?? 0))
      return {
        name: str(c.courseName),
        period: str(placement?.periodName),
        teacher: str(c.teacherDisplay) || str(placement?.teacherDisplay) || str(roster?.teacherDisplay),
        room: str(c.roomName) || str(placement?.roomName) || str(roster?.roomName),
        average: courseAverage(c.gradingTasks),
        scores,
      }
    })

  return { classes, availablePeriods, currentPeriod: str(term.termName) }
}

/**
 * /schedule rows, keyed like HAC's (courseCode, courseName, period, teacher,
 * room) so the Grades tab's schedule join works unchanged. One row per section,
 * for the placement running today (or its first one).
 */
export function mapSchedule(roster: IcRosterCourse[], now: Date): Record<string, string>[] {
  const seen = new Set<number | string>()
  const rows: Record<string, string>[] = []
  for (const r of roster ?? []) {
    if (r.dropped || !str(r.courseName)) continue
    const key = r.sectionID ?? `${str(r.courseNumber)}-${str(r.sectionNumber)}`
    if (seen.has(key)) continue
    seen.add(key)
    const p = placementFor(r, null, now)
    const terms = [...new Set((r.sectionPlacements ?? []).map(x => str(x.termName ?? x.term?.termName)).filter(Boolean))]
    rows.push({
      courseCode: [str(r.courseNumber), str(r.sectionNumber)].filter(Boolean).join(' - '),
      courseName: str(r.courseName),
      period: str(p?.periodName),
      teacher: str(r.teacherDisplay) || str(p?.teacherDisplay),
      room: str(r.roomName) || str(p?.roomName),
      terms: terms.join(', '),
      building: str(r.schoolName),
    })
  }
  return rows.sort((a, b) => (parseInt(a.period, 10) || 99) - (parseInt(b.period, 10) || 99))
}

export interface IcContact {
  name: string
  email: string
  room: string
  building: string
  courses: Array<{ courseName: string; period: string }>
}

/**
 * /contact-teachers, grouped by teacher like HAC's. `emails` maps a teacher's
 * display name (lower-cased) to an address when IC exposes one; otherwise email
 * is '' and the Grades tab simply shows no mail link.
 */
export function mapContacts(roster: IcRosterCourse[], emails: Map<string, string>, now: Date): { teachers: IcContact[] } {
  const byName = new Map<string, IcContact>()
  for (const row of mapSchedule(roster, now)) {
    const name = row.teacher
    if (!name) continue
    const key = name.toLowerCase()
    let t = byName.get(key)
    if (!t) {
      t = { name, email: emails.get(key) ?? '', room: row.room, building: row.building, courses: [] }
      byName.set(key, t)
    }
    t.courses.push({ courseName: row.courseName, period: row.period })
  }
  return { teachers: [...byName.values()] }
}

/**
 * Pulls teacher emails out of IC section detail responses
 * (/resources/portal/section/{id}?_expand=teachers). Shape unverified, so it
 * accepts the field spellings IC is known to use and ignores anything else.
 */
export function teacherEmailsFromSections(sections: unknown[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of sections) {
    const teachers = (s as { teachers?: unknown })?.teachers
    if (!Array.isArray(teachers)) continue
    for (const t of teachers as Array<Record<string, unknown>>) {
      const email = str(t.email) || str(t.emailAddress) || str(t.workEmail)
      const name = str(t.teacherDisplay) || str(t.displayName) ||
        [str(t.lastName), str(t.firstName)].filter(Boolean).join(', ')
      if (email && /@/.test(email) && name) out.set(name.toLowerCase(), email)
    }
  }
  return out
}
