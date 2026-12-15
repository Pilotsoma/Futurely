// New Canvas announcements become bell notifications: one each, never on a
// connection's first sync, never twice. Prisma and the notifier are mocked.

const findMany = jest.fn(async (): Promise<Array<{ preview: string | null }>> => [])
jest.mock('../../../lib/prisma', () => ({ prisma: { notification: { findMany: () => findMany() } } }))
const createAndSendNotification = jest.fn(async (_input: unknown) => true)
jest.mock('../../../lib/notifications', () => ({ createAndSendNotification: (i: unknown) => createAndSendNotification(i) }))
jest.mock('../../../common/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

import { ANNOUNCEMENT_LOOKBACK_MS, announcementWindowStart, notifyNewAnnouncements } from '../canvasAnnouncements'

const USER = 7
const SINCE = new Date('2026-12-14T12:00:00Z')
const COURSES = new Map([[101, 'AP Biology'], [202, 'English 11']])
const ann = (id: number, title: string, postedAt: string, course = 101) =>
  ({ id, title, posted_at: postedAt, context_code: `course_${course}` })

beforeEach(() => { jest.clearAllMocks(); findMany.mockResolvedValue([]) })

describe('announcementWindowStart', () => {
  it('notifies nothing on the first sync', () => {
    expect(announcementWindowStart(null)).toBeNull()
  })
  it('starts at the last sync, but no more than a week back', () => {
    const now = new Date('2026-12-15T12:00:00Z')
    expect(announcementWindowStart(SINCE, now)).toEqual(SINCE)
    const old = new Date('2026-10-01T00:00:00Z')
    expect(announcementWindowStart(old, now)?.getTime()).toBe(now.getTime() - ANNOUNCEMENT_LOOKBACK_MS)
  })
})

describe('notifyNewAnnouncements', () => {
  it('sends one notification per new announcement, with the course to open', async () => {
    const sent = await notifyNewAnnouncements(USER, [
      ann(1, 'Test moved to Friday', '2026-12-14T15:00:00Z'),
      ann(2, 'Essay rubric posted', '2026-12-14T13:00:00Z', 202),
      ann(3, 'Before the last sync', '2026-12-14T11:00:00Z'),
    ], COURSES, SINCE)
    expect(sent).toBe(2)
    expect(createAndSendNotification.mock.calls.map(c => c[0])).toEqual([
      { userId: USER, fromUserId: USER, type: 'CANVAS_ANNOUNCEMENT', preview: 'English 11: Essay rubric posted', postId: 202 },
      { userId: USER, fromUserId: USER, type: 'CANVAS_ANNOUNCEMENT', preview: 'AP Biology: Test moved to Friday', postId: 101 },
    ])
  })

  it('does not notify an announcement twice', async () => {
    findMany.mockResolvedValue([{ preview: 'AP Biology: Test moved to Friday' }])
    const sent = await notifyNewAnnouncements(USER, [ann(1, 'Test moved to Friday', '2026-12-14T15:00:00Z')], COURSES, SINCE)
    expect(sent).toBe(0)
    expect(createAndSendNotification).not.toHaveBeenCalled()
  })

  it('sends one summary when many arrive at once', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ann(i + 1, `Note ${i}`, `2026-12-14T${13 + i}:30:00Z`))
    const sent = await notifyNewAnnouncements(USER, many, COURSES, SINCE)
    expect(sent).toBe(1)
    expect(createAndSendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'CANVAS_ANNOUNCEMENT', preview: '7 new Canvas announcements' }))
  })
})
