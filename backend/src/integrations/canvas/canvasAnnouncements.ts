// A notification for each new Canvas announcement: not an assignment or a task,
// just a heads-up in the bell. Runs as part of the Canvas sync (canvasRouter
// syncCanvasConnections), which runs when the student opens the app.

import { prisma } from '../../lib/prisma'
import { logger } from '../../common/logger'
import { createAndSendNotification } from '../../lib/notifications'
import type { CanvasRecentAnnouncement } from './canvasClient'

export const CANVAS_ANNOUNCEMENT = 'CANVAS_ANNOUNCEMENT'
/** Announcements further back than this are not notified, however long since the last sync. */
export const ANNOUNCEMENT_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000
/** More new announcements than this at once send one summary instead of one each. */
const MAX_SINGLE = 5

/**
 * Where to look for new announcements from: the last successful sync, but no
 * more than ANNOUNCEMENT_LOOKBACK_MS back. Null on a connection's first sync,
 * which notifies nothing: every announcement then would be "new".
 */
export function announcementWindowStart(lastSynced: Date | null, now = new Date()): Date | null {
  if (!lastSynced) return null
  return new Date(Math.max(lastSynced.getTime(), now.getTime() - ANNOUNCEMENT_LOOKBACK_MS))
}

const courseIdOf = (a: CanvasRecentAnnouncement): number | null => {
  const m = /^course_(\d+)$/.exec(a.context_code ?? '')
  const id = m ? Number(m[1]) : NaN
  return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null
}

/** "AP Biology: Test moved to Friday", the notification's text. */
export const announcementPreview = (course: string, title: string): string =>
  `${course}: ${title.trim() || 'New announcement'}`.slice(0, 300)

/**
 * Notify the student of the announcements posted after `since`. One
 * notification each (the Canvas course id kept in postId so the bell can open
 * that course), or one summary when there are more than MAX_SINGLE. An
 * announcement already notified (same text, last 14 days) is skipped, so a
 * sync that is retried does not notify twice. Returns how many were sent.
 */
export async function notifyNewAnnouncements(
  userId: number,
  announcements: CanvasRecentAnnouncement[],
  courseNames: Map<number, string>,
  since: Date,
): Promise<number> {
  const fresh = announcements
    .filter(a => a.posted_at && new Date(a.posted_at).getTime() > since.getTime())
    .map(a => {
      const courseId = courseIdOf(a)
      const course = (courseId !== null && courseNames.get(courseId)) || 'Canvas'
      return { courseId, preview: announcementPreview(course, a.title ?? ''), at: new Date(a.posted_at as string).getTime() }
    })
    .sort((x, y) => x.at - y.at)
  if (fresh.length === 0) return 0

  const already = new Set((await prisma.notification.findMany({
    where: { userId, type: CANVAS_ANNOUNCEMENT, createdAt: { gte: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) } },
    select: { preview: true },
  }).catch(() => [])).map(n => n.preview))
  const todo = fresh.filter(a => !already.has(a.preview))
  if (todo.length === 0) return 0

  if (todo.length > MAX_SINGLE) {
    const ok = await createAndSendNotification({
      userId, fromUserId: userId, type: CANVAS_ANNOUNCEMENT,
      preview: `${todo.length} new Canvas announcements`,
    })
    return ok ? 1 : 0
  }
  let sent = 0
  for (const a of todo) {
    const ok = await createAndSendNotification({
      userId, fromUserId: userId, type: CANVAS_ANNOUNCEMENT, preview: a.preview,
      ...(a.courseId !== null ? { postId: a.courseId } : {}),
    })
    if (ok) sent++
  }
  if (sent) logger.info('canvas_announcements_notified', { userId, sent })
  return sent
}
