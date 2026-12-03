import { Router, Response } from 'express'
import { prisma } from '../lib/prisma'
import { AuthRequest } from '../middleware/auth'
import { logger } from '../common/logger'

const router = Router()

/* GET /api/notifications — fetch the current user's notifications, newest first */
router.get('/', async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!
    const notifications = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        sender: { select: { id: true, name: true } },
      },
    })
    const unreadCount = notifications.filter(n => !n.read).length
    res.json({ data: { notifications, unreadCount } })
  } catch (err: unknown) {
    logger.error('notifications_list_error', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: 'Failed to fetch notifications' })
  }
})

/* POST /api/notifications/read-all — mark all as read */
router.post('/read-all', async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!
    await prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    })
    res.json({ data: { ok: true } })
  } catch (err: unknown) {
    logger.error('notifications_read_all_error', { error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: 'Failed to mark notifications read' })
  }
})

/* POST /api/notifications/:id/read — mark single notification as read */
router.post('/:id/read', async (req: AuthRequest, res: Response) => {
  const userId = req.userId!
  const id = parseInt(req.params.id, 10)
  if (isNaN(id)) {
    res.status(400).json({ error: 'Invalid notification id' })
    return
  }
  try {
    const result = await prisma.notification.updateMany({
      where: { id, userId },
      data: { read: true },
    })
    // A count of 0 means no row matched the (id, userId) pair — either the
    // notification does not exist or it belongs to a different user.  Return 404
    // in both cases to avoid leaking whether the id exists at all.
    if (result.count === 0) {
      res.status(404).json({ error: 'Notification not found' })
      return
    }
    res.json({ data: { ok: true } })
  } catch (err: unknown) {
    logger.error('notifications_read_error', { userId, id, error: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: 'Failed to mark notification read' })
  }
})

export default router
