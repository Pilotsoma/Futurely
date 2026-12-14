/**
 * Google Calendar + Tasks integration router.
 *
 * Mounted at /integrations/google-calendar in app.ts behind
 * requireAuth + requireConsent + requireActiveAccount.
 *
 * Routes:
 *   GET    /status        — connection state
 *   POST   /sync          — manual sync trigger
 *   DELETE /              — disconnect (revoke + delete)
 *   GET    /events        — CalendarEvent rows for a date range
 */

import { Router, Response, NextFunction, Request } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { AuthRequest } from '../../middleware/auth'
import { logger } from '../../common/logger'
import { prisma } from '../../lib/prisma'
import { decryptPassword } from '../grades/credentialCrypto'
import { writeAuditLog } from '../../lib/auditLog'
import { ASSIGNMENT_SOURCE } from '../../constants/assignmentSource'
import {
  syncGoogleCalendarConnection,
  isGoogleCalendarSyncRunning,
} from './googleCalendarSync'
import { revokeToken } from './googleCalendarClient'
import { GoogleTokenError, GoogleNetworkError } from './googleCalendarClient'

const router = Router()

// ── Rate limiters ────────────────────────────────────────────────────────────

/** Limit manual sync to 10 calls per user (IP) per 10 minutes. */
const syncLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    data: null,
    error: { code: 'TOO_MANY_REQUESTS', message: 'Too many sync requests. Try again in 10 minutes.' },
  },
})

/** Limit events reads to 60 per user (IP) per minute. */
const eventsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    data: null,
    error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Try again in a minute.' },
  },
})

// ── Async route wrapper ──────────────────────────────────────────────────────

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req as AuthRequest, res, next)).catch(next)
  }
}

// ── GET /status ──────────────────────────────────────────────────────────────

router.get(
  '/status',
  asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
    const userId = req.userId!

    const connection = await prisma.googleCalendarConnection.findUnique({
      where: { userId },
      select: {
        googleAccountEmail: true,
        lastSynced: true,
        syncStatus: true,
        syncError: true,
        tokenInvalid: true,
        consecutiveSyncFailures: true,
      },
    })

    if (!connection) {
      res.status(200).json({
        data: {
          connected: false,
          googleAccountEmail: null,
          lastSynced: null,
          syncStatus: null,
          syncError: null,
          tokenInvalid: false,
        },
      })
      return
    }

    res.status(200).json({
      data: {
        connected: true,
        googleAccountEmail: connection.googleAccountEmail,
        lastSynced: connection.lastSynced,
        syncStatus: connection.syncStatus,
        syncError: connection.syncError,
        tokenInvalid: connection.tokenInvalid,
      },
    })
  }),
)

// ── POST /sync ───────────────────────────────────────────────────────────────

/** Deadline for a manual sync request: 25 seconds. */
const MANUAL_SYNC_DEADLINE_MS = 25_000

router.post(
  '/sync',
  syncLimiter,
  asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
    const userId = req.userId!

    const connection = await prisma.googleCalendarConnection.findUnique({
      where: { userId },
      select: { tokenInvalid: true, syncStatus: true },
    })

    if (!connection) {
      res.status(404).json({
        data: null,
        error: { code: 'NOT_CONNECTED', message: 'No Google Calendar account connected.' },
      })
      return
    }

    if (connection.tokenInvalid) {
      res.status(401).json({
        data: null,
        error: {
          code: 'TOKEN_REVOKED',
          message: 'Google Calendar token has been revoked. Please reconnect your account.',
        },
      })
      return
    }

    if (isGoogleCalendarSyncRunning(userId)) {
      res.status(409).json({
        data: null,
        error: { code: 'SYNC_IN_PROGRESS', message: 'A sync is already running. Try again shortly.' },
      })
      return
    }

    logger.info('google_calendar.manual_sync', { userId })

    const deadline = Date.now() + MANUAL_SYNC_DEADLINE_MS

    let result: Awaited<ReturnType<typeof syncGoogleCalendarConnection>>
    try {
      result = await syncGoogleCalendarConnection(userId, { deadline })
    } catch (err) {
      if (err instanceof GoogleTokenError) {
        res.status(401).json({
          data: null,
          error: { code: 'TOKEN_REVOKED', message: 'Google Calendar token has been revoked.' },
        })
        return
      }
      if (err instanceof GoogleNetworkError) {
        res.status(502).json({
          data: null,
          error: {
            code: 'NETWORK_ERROR',
            message: 'Could not reach Google Calendar. Check your connection and try again.',
          },
        })
        return
      }
      throw err
    }

    // Check the updated syncStatus to surface a network error that the sync captured internally.
    const updated = await prisma.googleCalendarConnection.findUnique({
      where: { userId },
      select: { syncStatus: true, syncError: true },
    })

    if (updated?.syncError === 'NETWORK_ERROR') {
      res.status(502).json({
        data: null,
        error: {
          code: 'NETWORK_ERROR',
          message: 'Could not reach Google Calendar. Check your connection and try again.',
        },
      })
      return
    }

    res.status(200).json({
      data: {
        eventsUpserted: result.eventsUpserted,
        eventsDeleted: result.eventsDeleted,
        tasksUpserted: result.tasksUpserted,
        tasksDeleted: result.tasksDeleted,
      },
    })
  }),
)

// ── DELETE / (disconnect) ─────────────────────────────────────────────────────

router.delete(
  '/',
  asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
    const userId = req.userId!

    const connection = await prisma.googleCalendarConnection.findUnique({
      where: { userId },
      select: { id: true, encryptedRefreshToken: true },
    })

    if (!connection) {
      res.status(404).json({
        data: null,
        error: { code: 'NOT_CONNECTED', message: 'No Google Calendar account connected.' },
      })
      return
    }

    logger.info('google_calendar.disconnect', { userId, connectionId: connection.id })

    // Best-effort token revocation (never throws).
    try {
      const refreshToken = decryptPassword(connection.encryptedRefreshToken)
      await revokeToken(refreshToken)
    } catch {
      // Decryption failed — still proceed with local cleanup.
    }

    // Delete the connection (cascades to CalendarEvent rows via onDelete: Cascade).
    await prisma.googleCalendarConnection.delete({ where: { id: connection.id } })

    // Delete all GOOGLE_TASKS assignments for this user.
    const tasksResult = await prisma.assignment.deleteMany({
      where: { userId, source: ASSIGNMENT_SOURCE.GOOGLE_TASKS },
    })

    await writeAuditLog({
      userId,
      resourceType: 'GOOGLE_CALENDAR_CONNECTION',
      resourceId: String(connection.id),
      action: 'GOOGLE_CALENDAR_DISCONNECT',
      ipAddress: req.ip ?? 'unknown',
    })

    logger.info('google_calendar.disconnected', {
      userId,
      connectionId: connection.id,
      deletedTasks: tasksResult.count,
    })

    res.status(200).json({
      data: {
        disconnected: true,
        deletedTasksCount: tasksResult.count,
      },
    })
  }),
)

// ── GET /events ───────────────────────────────────────────────────────────────

const MAX_EVENTS_SPAN_DAYS = 120

const eventsQuerySchema = z.object({
  start: z.string().datetime({ message: 'start must be an ISO 8601 datetime' }),
  end: z.string().datetime({ message: 'end must be an ISO 8601 datetime' }),
})

router.get(
  '/events',
  eventsLimiter,
  asyncHandler(async (req: AuthRequest, res: Response): Promise<void> => {
    const userId = req.userId!

    const parse = eventsQuerySchema.safeParse(req.query)
    if (!parse.success) {
      res.status(400).json({
        data: null,
        error: {
          code: 'VALIDATION_ERROR',
          message: parse.error.errors[0]?.message ?? 'Invalid query params',
        },
      })
      return
    }

    const startDate = new Date(parse.data.start)
    const endDate = new Date(parse.data.end)

    if (endDate <= startDate) {
      res.status(400).json({
        data: null,
        error: { code: 'VALIDATION_ERROR', message: 'end must be after start' },
      })
      return
    }

    const spanDays = (endDate.getTime() - startDate.getTime()) / 86_400_000
    if (spanDays > MAX_EVENTS_SPAN_DAYS) {
      res.status(400).json({
        data: null,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Date range cannot exceed ${MAX_EVENTS_SPAN_DAYS} days`,
        },
      })
      return
    }

    // Find events that overlap [start, end). An event overlaps when:
    //   - its startAt < end  (started before the window closes)
    //   - AND either: endAt IS NULL or endAt > start  (hasn't finished before the window opens)
    // This correctly handles multi-day and all-day events that started before `start`.
    const events = await prisma.calendarEvent.findMany({
      where: {
        userId,
        startAt: { lt: endDate },
        OR: [
          { endAt: null },
          { endAt: { gt: startDate } },
        ],
      },
      orderBy: { startAt: 'asc' },
      select: {
        id: true,
        title: true,
        description: true,
        location: true,
        startAt: true,
        endAt: true,
        isAllDay: true,
        status: true,
        source: true,
      },
    })

    await writeAuditLog({
      userId,
      resourceType: 'GOOGLE_CALENDAR_EVENTS',
      action: 'GOOGLE_CALENDAR_VIEW',
      ipAddress: req.ip ?? 'unknown',
    })

    res.status(200).json({ data: events })
  }),
)

export default router
