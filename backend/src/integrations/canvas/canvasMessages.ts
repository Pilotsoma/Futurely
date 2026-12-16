// A notification for each new Canvas Inbox message: who sent it and the
// subject ("Maria Rivera: Missing lab report"). The message text stays in
// Canvas: it is never fetched into a notification or stored. Runs as part of
// the Canvas sync (canvasRouter syncCanvasConnections), next to announcements.

import { prisma } from '../../lib/prisma'
import { logger } from '../../common/logger'
import { createAndSendNotification } from '../../lib/notifications'
import type { CanvasUnreadConversation } from './canvasClient'

export const CANVAS_MESSAGE = 'CANVAS_MESSAGE'
/** More new messages than this at once send one summary instead of one each. */
const MAX_SINGLE = 5
const INT_MAX = 2_147_483_647

/** "Maria Rivera", or "Maria Rivera and 2 others" for a group message. */
export function senderOf(c: CanvasUnreadConversation, selfCanvasId: string | null): string {
  const people = c.participants ?? []
  const audience = new Set(c.audience ?? [])
  let others = people.filter(p => audience.has(p.id))
  if (others.length === 0) others = people.filter(p => String(p.id) !== selfCanvasId)
  const names = others.map(p => (p.name ?? '').trim()).filter(Boolean)
  if (names.length === 0) return 'Canvas'
  if (names.length === 1) return names[0]
  return `${names[0]} and ${names.length - 1} other${names.length > 2 ? 's' : ''}`
}

/** "Maria Rivera: Missing lab report", the notification's text. */
export const messagePreview = (sender: string, subject: string | null): string =>
  `${sender}: ${(subject ?? '').trim() || 'New message'}`.slice(0, 300)

/**
 * Notify the student of Inbox conversations with a message after `since`. One
 * notification each (the conversation id kept in postId), or one summary when
 * there are more than MAX_SINGLE. A conversation already notified since its
 * latest message is skipped, so a retried sync does not notify twice, while a
 * new reply in the same conversation does notify. Returns how many were sent.
 */
export async function notifyNewMessages(
  userId: number,
  conversations: CanvasUnreadConversation[],
  selfCanvasId: string | null,
  since: Date,
): Promise<number> {
  const fresh = conversations
    .filter(c => c.last_message_at && new Date(c.last_message_at).getTime() > since.getTime())
    .map(c => ({
      postId: Number.isSafeInteger(c.id) && c.id > 0 && c.id <= INT_MAX ? c.id : null,
      preview: messagePreview(senderOf(c, selfCanvasId), c.subject),
      at: new Date(c.last_message_at as string).getTime(),
    }))
    .sort((x, y) => x.at - y.at)
  if (fresh.length === 0) return 0

  const earlier = await prisma.notification.findMany({
    where: { userId, type: CANVAS_MESSAGE, createdAt: { gte: new Date(Math.min(...fresh.map(m => m.at))) } },
    select: { postId: true, preview: true, createdAt: true },
  }).catch(() => [])
  const todo = fresh.filter(m => !earlier.some(n =>
    n.createdAt.getTime() >= m.at && (m.postId !== null ? n.postId === m.postId : n.preview === m.preview)))
  if (todo.length === 0) return 0

  if (todo.length > MAX_SINGLE) {
    const ok = await createAndSendNotification({
      userId, fromUserId: userId, type: CANVAS_MESSAGE,
      preview: `${todo.length} new Canvas messages`,
    })
    return ok ? 1 : 0
  }
  let sent = 0
  for (const m of todo) {
    const ok = await createAndSendNotification({
      userId, fromUserId: userId, type: CANVAS_MESSAGE, preview: m.preview,
      ...(m.postId !== null ? { postId: m.postId } : {}),
    })
    if (ok) sent++
  }
  if (sent) logger.info('canvas_messages_notified', { userId, sent })
  return sent
}
