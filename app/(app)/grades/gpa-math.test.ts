/**
 * Unit tests for the GPA scale. No browser: run with
 *   npx playwright test grades/gpa-math
 */
import { test, expect } from '@playwright/test'
import { GRADE_POINTS, LEVELS, gradePoints } from './gpa-math'

test.describe('GPA weights', () => {
  test('Pre-AP uses the same weighted scale as AP (an A is 5.0)', () => {
    expect(GRADE_POINTS['Pre-AP']).toEqual(GRADE_POINTS['AP'])
    expect(gradePoints(95, 'Pre-AP', 'weighted')).toBe(5.0)
    expect(gradePoints(85, 'Pre-AP', 'weighted')).toBe(4.0)
    expect(gradePoints(75, 'Pre-AP', 'weighted')).toBe(3.0)
    expect(gradePoints(65, 'Pre-AP', 'weighted')).toBe(2.0)
    expect(gradePoints(50, 'Pre-AP', 'weighted')).toBe(0)
  })

  test('unweighted is the 4.0 scale for every level', () => {
    for (const level of LEVELS) {
      expect(gradePoints(95, level, 'unweighted')).toBe(4.0)
      expect(gradePoints(85, level, 'unweighted')).toBe(3.0)
      expect(gradePoints(75, level, 'unweighted')).toBe(2.0)
      expect(gradePoints(65, level, 'unweighted')).toBe(1.0)
      expect(gradePoints(50, level, 'unweighted')).toBe(0)
    }
  })

  test('weighted A by level', () => {
    expect(gradePoints(92, 'Regular', 'weighted')).toBe(4.0)
    expect(gradePoints(92, 'AP', 'weighted')).toBe(5.0)
    expect(gradePoints(92, 'Dual Credit', 'weighted')).toBe(4.5)
  })
})
