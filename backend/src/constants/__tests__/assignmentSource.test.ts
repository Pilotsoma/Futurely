import { ASSIGNMENT_SOURCE, visibleSourceFilter } from '../assignmentSource'

describe('visibleSourceFilter', () => {
  it('shows only the tasks the student added on the school site', () => {
    expect(visibleSourceFilter('school')).toEqual({ in: [ASSIGNMENT_SOURCE.MANUAL] })
  })

  it('shows synced work on the full site, but never seed or legacy HAC rows', () => {
    expect(visibleSourceFilter('full')).toEqual({ notIn: [ASSIGNMENT_SOURCE.SEED, ASSIGNMENT_SOURCE.HAC] })
  })
})
