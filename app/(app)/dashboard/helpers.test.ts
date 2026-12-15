/**
 * Unit tests for Today's pure helpers. No browser: run with
 *   npx playwright test dashboard/helpers
 * (@playwright/test is the web app's only test runner).
 */
import { test, expect } from '@playwright/test'
import { briefing, cleanClass, type Assignment } from './helpers'
import { detectLevel } from '../grades/gpa-math'

test.describe('cleanClass', () => {
  const cases: Array<[string, string, string | null]> = [
    // The student's own schedule (known codes)
    ['0277A - 13 APCALCAB A', 'AP Calculus AB', '13'],
    ['0332 - 19 APMACECO', 'AP Macroeconomics', '19'],
    ['0451 - 11 APENVIR', 'AP Environmental Science', '11'],
    ['0612 - 14 SS RESEARCH METHODS KAP', 'Research Methods', '14'],
    ['0999 - 18 WELLNESS PURSUIT', 'Wellness', '18'],
    ['0890 - 17 NETWORKING II', 'Networking II', '17'],
    ['0001 - 16 STUDY HALL (ONLINE)', 'Study Hall', '16'],
    ['1102B - 15 ENG 4 (DUAL CR) B', 'English 4 (Dual Credit)', '15'],
    // HAC writes the same class in other ways
    ['0277A - 13 — APCALCAB A', 'AP Calculus AB', '13'],
    ['0277A - 13   APCALCAB A', 'AP Calculus AB', '13'],
    // A task's subject: no section code or period
    ['APCALCAB A', 'AP Calculus AB', null],
    ['ENG 4 (DUAL CR)', 'English 4 (Dual Credit)', null],
    // Fallback: a final A or B after a section code is a section marker
    ['0500 - 3 CHEMISTRY HON B', 'Chemistry Hon', '3'],
    ['0610 - 2 US HISTORY A', 'US History', '2'],
    // ...but not without a section code
    ['CHEMISTRY HON B', 'Chemistry Hon B', null],
    // ...and only A or B
    ['0700 - 4 PHYSICS C', 'Physics C', '4'],
    // Letters that are part of the course name
    ['PHYSICS C', 'Physics C', null],
    ['AP PHYSICS C', 'AP Physics C', null],
    ['0701 - 5 CALCULUS BC', 'Calculus BC', '5'],
    ['0702 - 6 CALCULUS AB', 'Calculus AB', '6'],
    ['0703 - 7 CHEMISTRY A', 'Chemistry A', '7'],
    ['0704 - 8 CHEMISTRY B', 'Chemistry B', '8'],
    // Pre-AP leads the name and keeps its capitals, wherever the portal put it
    ['ENGLISH I PRE-AP', 'Pre-AP English I', null],
    ['0410 - 2 BIOLOGY PRE-AP', 'Pre-AP Biology', '2'],
    ['PRE-AP ENGLISH', 'Pre-AP English', null],
    ['PRE AP CHEMISTRY', 'Pre-AP Chemistry', null],
    ['PREAP ALGEBRA II', 'Pre-AP Algebra II', null],
    ['0230A - 4 PRECALCULUS PRE-AP A', 'Pre-AP Precalculus', '4'],
    // Only the whole token: PRE in another word, or AP PRE CALC, is not Pre-AP
    ['PRECALCULUS', 'Precalculus', null],
    ['AP PRE CALC', 'AP Pre Calc', null],
    // Names a person typed are left alone
    ['AP Biology', 'AP Biology', null],
    ['Spanish III', 'Spanish III', null],
    ['', '', null],
  ]
  for (const [raw, name, period] of cases) {
    test(`${JSON.stringify(raw)} → ${JSON.stringify(name)}`, () => {
      expect(cleanClass(raw)).toEqual({ name, period })
    })
  }
})

test.describe('detectLevel', () => {
  const cases: Array<[string, string]> = [
    ['ENGLISH I PRE-AP', 'Pre-AP'],
    ['BIOLOGY PRE AP', 'Pre-AP'],
    ['PREAP CHEMISTRY', 'Pre-AP'],
    ['0230A - 4 PRECALCULUS PRE-AP A', 'Pre-AP'],
    ['SS RESEARCH METHODS KAP', 'Pre-AP'],
    ['AP CHEMISTRY', 'AP'],
    ['0231B - 10 AP PRE CALC GT B', 'AP'],
    ['PRECALCULUS', 'Regular'],
    ['APPLIED MATH', 'Regular'],
    ['ENG 4 (DUAL CR)', 'Dual Credit'],
  ]
  for (const [raw, level] of cases) {
    test(`${JSON.stringify(raw)} → ${level}`, () => {
      expect(detectLevel(raw)).toBe(level)
    })
  }
})

test.describe('briefing', () => {
  const now = new Date(2026, 11, 15, 10)
  const at = (d: number, h = 23, m = 59) => new Date(2026, 11, 15 + d, h, m).toISOString()
  const A = (title: string, dueDate: string) => ({ id: 1, title, dueDate }) as Assignment
  const base = { dueToday: [], overdue: [], restOfWeek: 0, semesterDaysLeft: 40, now }

  test('one thing today, with its time', () => {
    expect(briefing({ ...base, dueToday: [A('Essay 3 outline', at(0, 15, 30))] })).toBe('Essay 3 outline is due today at 3:30 PM.')
  })
  test('several today lead with the first', () => {
    expect(briefing({ ...base, dueToday: [A('Chemistry lab', at(0)), A('b', at(0)), A('c', at(0))] })).toBe('3 things due today, starting with Chemistry lab.')
  })
  test('still open from yesterday, semester ending', () => {
    expect(briefing({ ...base, overdue: [A('x', at(-1)), A('y', at(-1, 9))], semesterDaysLeft: 5 }))
      .toBe('Nothing due today. 2 things from yesterday are still open, and the semester ends in 5 days.')
  })
  test('still open from earlier', () => {
    expect(briefing({ ...base, overdue: [A('x', at(-6))] })).toBe('Nothing due today. 1 thing from earlier is still open.')
  })
  test('later this week', () => {
    expect(briefing({ ...base, restOfWeek: 3, semesterDaysLeft: 1 })).toBe('Nothing due today. 3 things are due later this week, and the semester ends tomorrow.')
  })
  test('all clear', () => {
    expect(briefing({ ...base, semesterDaysLeft: 5 })).toBe('All clear this week. The semester ends in 5 days.')
    expect(briefing(base)).toBe('All clear this week.')
  })
})
