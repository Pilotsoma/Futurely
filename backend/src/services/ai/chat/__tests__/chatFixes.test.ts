jest.mock('../../../../lib/hacCache', () => ({
  readHacCache: jest.fn(),
  CLASSWORK_TTL_MS: 1, REPORT_CARD_TTL_MS: 1, ATTENDANCE_TTL_MS: 1, PROGRESS_TTL_MS: 1, HAC_CACHE_TTL_MS: {},
}))
jest.mock('../../../../lib/prisma', () => ({ prisma: {} }))

import { readHacCache } from '../../../../lib/hacCache'
import { friendlyPeriodName, getToolLabel } from '../toolDefinitions'
import { summarizeGpaByYear } from '../semesterTools'
import { upcomingHacAssignments } from '../toolImplementations'

describe('status lines use the period name a student says', () => {
  it.each([
    ['2', '2nd six weeks'],
    ['1', '1st six weeks'],
    ['3', '3rd six weeks'],
    ['5', '5th six weeks'],
    ['1st Six Weeks', '1st six weeks'],
    ['Q2', 'Q2'],
  ])('%s → %s', (raw, shown) => expect(friendlyPeriodName(raw)).toBe(shown))

  it('labels a numeric period lookup as "2nd six weeks"', () => {
    expect(getToolLabel('get_grades_period', JSON.stringify({ period: '2' }))).toBe('Checking your 2nd six weeks grades…')
  })
})

describe('summarizeGpaByYear', () => {
  it('gives the reported cumulative GPA and a credit-weighted course average per year, never per-year GPAs', () => {
    const r = summarizeGpaByYear({
      weightedGPA: '3.96', unweightedGPA: '3.48',
      semesters: [
        { year: '2023-2024', courses: [{ grade: '90', credits: '0.5' }, { grade: '80', credits: '1' }] },
        { year: '2024-2025', courses: [{ grade: '95', credits: '0.5' }, { grade: 'P', credits: '0.5' }] },
      ],
    })
    expect(r.cumulative).toEqual({ weightedGpa: 3.96, unweightedGpa: 3.48, gpa: null })
    // (90×0.5 + 80×1) ÷ 1.5 = 83.33
    expect(r.years).toEqual([
      { year: '2023-2024', averageCourseGrade: 83.33, courses: 2 },
      { year: '2024-2025', averageCourseGrade: 95, courses: 2, coursesWithoutNumericGrade: 1 },
    ])
    expect(r.note).toMatch(/not a GPA/)
  })
})

describe('upcomingHacAssignments', () => {
  it('lists ungraded HAC work due today through 14 days out, with the class name cleaned', async () => {
    ;(readHacCache as jest.Mock).mockResolvedValue({
      classes: [{
        name: '0277A - 13   APCALCAB A',
        scores: [
          { name: 'Quiz 4.1', score: 86, dateDue: '12/14/2026' },  // graded → skip
          { name: 'HW 5.2', score: null, dateDue: '12/15/2026' },   // due this week
          { name: 'Test 5', score: '', dateDue: '12/13/2026' },     // due today
          { name: 'Old HW', score: null, dateDue: '12/01/2026' },   // past → skip
          { name: 'Far HW', score: null, dateDue: '01/20/2027' },   // too far → skip
        ],
      }],
    })
    const r = await upcomingHacAssignments(9, new Date('2026-12-13T12:00:00Z'))
    expect(r).toEqual([
      { title: 'Test 5', subject: 'APCALCAB A', dueDate: '2026-12-13', source: 'HAC' },
      { title: 'HW 5.2', subject: 'APCALCAB A', dueDate: '2026-12-15', source: 'HAC' },
    ])
  })
})

describe('reconnect advice', () => {
  it('is only allowed for a not-connected or rejected portal', async () => {
    const { buildToolLoopSystemPrompt } = await import('../toolDefinitions')
    const p = buildToolLoopSystemPrompt(true)
    expect(p).toMatch(/Only tell the student to reconnect.*portal_not_connected.*portal_login_rejected/)
    expect(p).not.toMatch(/Portal data \(grades, transcript, attendance, GPA\) → Settings > Connect/)
  })
})
