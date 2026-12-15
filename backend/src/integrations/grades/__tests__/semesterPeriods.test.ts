import { earlierSemesterPeriods, isPastPeriod, semesterPeriods } from '../semesterPeriods'

const SIX = ['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks', '4th Six Weeks', '5th Six Weeks', '6th Six Weeks']

describe('semester grading periods', () => {
  it('splits six weeks into two semesters', () => {
    expect(semesterPeriods(SIX, '3rd Six Weeks')).toEqual(SIX.slice(0, 3))
    expect(semesterPeriods(SIX, '4th Six Weeks')).toEqual(SIX.slice(3))
  })
  it('leaves out semester, exam and "all" entries', () => {
    expect(semesterPeriods(['(All Runs)', 'Q1', 'Q2', 'S1', 'Q3', 'Q4', 'S2'], 'Q2')).toEqual(['Q1', 'Q2'])
  })
  it('uses only the current period when the periods do not split evenly', () => {
    expect(semesterPeriods(['T1', 'T2', 'T3'], 'T2')).toEqual(['T2'])
  })
  it('lists the finished periods of the semester', () => {
    expect(earlierSemesterPeriods(SIX, '3rd Six Weeks')).toEqual(['1st Six Weeks', '2nd Six Weeks'])
    expect(earlierSemesterPeriods(SIX, '4th Six Weeks')).toEqual([])
  })
  it('knows a period before the current one is finished', () => {
    expect(isPastPeriod(SIX, '3rd Six Weeks', '1st Six Weeks')).toBe(true)
    expect(isPastPeriod(SIX, '3rd Six Weeks', '3rd Six Weeks')).toBe(false)
    expect(isPastPeriod(SIX, '3rd Six Weeks', '5th Six Weeks')).toBe(false)
    expect(isPastPeriod([], '', '1st Six Weeks')).toBe(false)
  })
})
