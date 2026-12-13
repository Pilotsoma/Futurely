import { demoClasswork, demoReportCard, DEMO_CURRENT_GRADING_PERIOD } from '../demoGradesData'

const averages = (period?: string) => demoClasswork(period).classes.map(c => c.average)

describe('demo classwork by grading period', () => {
  it('defaults to the current period', () => {
    expect(demoClasswork().currentPeriod).toBe(DEMO_CURRENT_GRADING_PERIOD)
  })

  it('returns different grades for a past period, labelled with that period', () => {
    const past = demoClasswork('1st six weeks')
    expect(past.currentPeriod).toBe('1st Six Weeks')
    expect(averages('1st Six Weeks')).not.toEqual(averages())
    expect(past.classes.every(c => c.average !== '')).toBe(true)
  })

  it('returns no grades for a future period', () => {
    expect(averages('5th Six Weeks').every(a => a === '')).toBe(true)
  })

  it('falls back to the current period for an unknown name, like HAC', () => {
    expect(demoClasswork('7th Six Weeks').currentPeriod).toBe(DEMO_CURRENT_GRADING_PERIOD)
  })
})

describe('demo report card', () => {
  it('has no grades for the semester that has not happened yet', () => {
    expect(demoReportCard().semesters.sem2.every(c => c.numericGrade === '' && c.letterGrade === '')).toBe(true)
  })
})
