jest.mock('../prisma', () => ({
  prisma: { schoolConnection: { findUnique: jest.fn() } },
}))

import { prisma } from '../prisma'
import { getPortalData, CURRENT_CLASSWORK_KEY } from '../studentContext'

const findUnique = prisma.schoolConnection.findUnique as jest.Mock

function classworkEntry(period: string, classes: Array<{ name: string; average: string; letterGrade: string }>) {
  return {
    data: { classes, availablePeriods: ['1st Six Weeks', '2nd Six Weeks', '3rd Six Weeks'], currentPeriod: period },
    cachedAt: Date.now(),
  }
}

// Current period (the portal's default view) vs. a past period the student
// opened on the Grades page. HAC reports the requested period as
// currentPeriod, so the past entry claims to be "1st Six Weeks" current.
const current = classworkEntry('3rd Six Weeks', [{ name: 'Chemistry', average: '91', letterGrade: 'A' }])
const past = classworkEntry('1st Six Weeks', [{ name: 'Chemistry', average: '72', letterGrade: 'C' }])

function mockCache(cache: Record<string, unknown>) {
  findUnique.mockResolvedValue({ hacDataCache: cache, systemType: 'HAC' })
}

describe('getPortalData — current grading period', () => {
  beforeEach(() => findUnique.mockReset())

  it('reads the current period even when an older period was cached first', async () => {
    // Insertion order puts the past period first: the old code took
    // whichever classwork: key came first and returned the C.
    mockCache({ 'classwork:1st Six Weeks': past, [CURRENT_CLASSWORK_KEY]: current })

    const data = await getPortalData(1)

    expect(data?.courseList).toEqual(['Chemistry: A (91%)'])
    expect(data?.currentGradingPeriod).toBe('3rd Six Weeks')
  })

  it('reads the current period when it is the only classwork entry', async () => {
    mockCache({ [CURRENT_CLASSWORK_KEY]: current })

    const data = await getPortalData(1)

    expect(data?.courseList).toEqual(['Chemistry: A (91%)'])
    expect(data?.currentGradingPeriod).toBe('3rd Six Weeks')
  })

  it('returns no current grades rather than another period\'s when the current one is not cached', async () => {
    mockCache({ 'classwork:1st Six Weeks': past, 'classwork:2nd Six Weeks': classworkEntry('2nd Six Weeks', []) })

    const data = await getPortalData(1)

    expect(data?.courseList).toEqual([])
    expect(data?.currentGradingPeriod).toBeNull()
  })

  it('returns null when the student has no portal cache', async () => {
    findUnique.mockResolvedValue(null)

    expect(await getPortalData(1)).toBeNull()
  })
})
