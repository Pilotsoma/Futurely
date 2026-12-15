import { calculateGpa } from '../gpa'

describe('calculateGpa course types', () => {
  it('weights PRE_AP the same as AP, and unweighted stays on the 4.0 scale', () => {
    for (const letterGrade of ['A', 'A-', 'B+', 'B', 'C', 'D', 'F']) {
      const preAp = calculateGpa([{ letterGrade, creditHours: 1, courseType: 'PRE_AP' }])
      const ap = calculateGpa([{ letterGrade, creditHours: 1, courseType: 'AP' }])
      const std = calculateGpa([{ letterGrade, creditHours: 1, courseType: 'STANDARD' }])
      expect(preAp).toEqual(ap)
      expect(preAp?.unweighted).toBe(std?.unweighted)
    }
    expect(calculateGpa([{ letterGrade: 'A', creditHours: 1, courseType: 'PRE_AP' }])).toEqual({ weighted: 5, unweighted: 4 })
  })
})
