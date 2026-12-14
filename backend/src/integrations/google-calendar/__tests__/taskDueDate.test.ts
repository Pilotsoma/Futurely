import { taskDueDate } from '../googleCalendarSync'

jest.mock('../../../lib/prisma', () => ({ prisma: {} }))

describe('taskDueDate', () => {
  it('puts a Google Task due date at 11:59 PM that day in Chicago (CST)', () => {
    // Google sends the date as midnight UTC; it must not slide to the evening before.
    expect(taskDueDate('2026-12-14T00:00:00.000Z', 'America/Chicago')?.toISOString())
      .toBe('2026-12-15T05:59:00.000Z')
  })

  it('handles daylight saving time (CDT)', () => {
    expect(taskDueDate('2026-07-04T00:00:00.000Z', 'America/Chicago')?.toISOString())
      .toBe('2026-07-05T04:59:00.000Z')
  })

  it('handles zones ahead of UTC', () => {
    expect(taskDueDate('2026-12-14T00:00:00.000Z', 'Asia/Kolkata')?.toISOString())
      .toBe('2026-12-14T18:29:00.000Z')
  })

  it('falls back to noon UTC when the zone is unknown or invalid', () => {
    expect(taskDueDate('2026-12-14T00:00:00.000Z', null)?.toISOString()).toBe('2026-12-14T12:00:00.000Z')
    expect(taskDueDate('2026-12-14T00:00:00.000Z', 'Not/AZone')?.toISOString()).toBe('2026-12-14T12:00:00.000Z')
  })

  it('returns null for a malformed date', () => {
    expect(taskDueDate('soon', 'America/Chicago')).toBeNull()
  })
})
