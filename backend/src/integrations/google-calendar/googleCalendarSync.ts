/**
 * Google Calendar + Tasks incremental sync.
 *
 * Entry point: syncGoogleCalendarConnection(userId, opts?)
 *
 * Safety rules (see autoSync.ts for the analogue on Canvas/portal):
 * - One sync per user at a time (module-level Set guard).
 * - Token failures stop the sync immediately — never retried in background.
 * - Google Tasks deletions are authoritative; local task rows are pruned accordingly.
 * - No PII (titles, emails, descriptions) logged — only userId, connectionId, counts.
 */

import { logger } from '../../common/logger'
import { prisma } from '../../lib/prisma'
import { decryptPassword } from '../grades/credentialCrypto'
import { writeAuditLog } from '../../lib/auditLog'
import { NO_DUE_DATE } from '../../services/staleAssignments'
import { ASSIGNMENT_SOURCE } from '../../constants/assignmentSource'
import {
  refreshAccessToken,
  fetchCalendarEvents,
  fetchTasks,
  GoogleTokenError,
  GoogleNetworkError,
  SyncTokenExpiredError,
  type GoogleCalendarEvent,
  type GoogleTask,
} from './googleCalendarClient'
import {
  upsertGoogleTaskAssignment,
  deleteGoogleTaskAssignment,
} from './googleTasksStore'

// ── Constants ────────────────────────────────────────────────────────────────

const CALENDAR_SOURCE = 'GOOGLE_CALENDAR'
/** Full sync window: past 7 days + next 90 days. */
const FULL_SYNC_PAST_DAYS = 7
const FULL_SYNC_FUTURE_DAYS = 90
/** Prune CalendarEvent rows older than this to keep the table bounded. */
const PRUNE_PAST_DAYS = 30
/** Maximum character lengths to prevent absurdly long strings from external sources. */
const MAX_TITLE_LEN = 500
const MAX_DESCRIPTION_LEN = 10_000
const MAX_LOCATION_LEN = 500

// ── Concurrent sync guard ────────────────────────────────────────────────────

const runningSyncs = new Set<number>()

// ── Sync options ─────────────────────────────────────────────────────────────

export interface SyncGoogleCalendarOpts {
  /** Hard deadline (Date.now() ms). The sync will not start new network calls after this. */
  deadline?: number
}

// ── Sync result ───────────────────────────────────────────────────────────────

export interface SyncGoogleCalendarResult {
  eventsUpserted: number
  eventsDeleted: number
  tasksUpserted: number
  tasksDeleted: number
}

// ── Main entry point ──────────────────────────────────────────────────────────

/**
 * Sync Google Calendar events and Google Tasks for the given user.
 *
 * Safe to call from waitUntil() — never blocks the HTTP response.
 * Guards against concurrent runs for the same user.
 */
export async function syncGoogleCalendarConnection(
  userId: number,
  opts: SyncGoogleCalendarOpts = {},
): Promise<SyncGoogleCalendarResult> {
  if (runningSyncs.has(userId)) {
    logger.info('google_calendar_sync.already_running', { userId })
    return { eventsUpserted: 0, eventsDeleted: 0, tasksUpserted: 0, tasksDeleted: 0 }
  }

  runningSyncs.add(userId)
  try {
    return await runSync(userId, opts)
  } finally {
    runningSyncs.delete(userId)
  }
}

/** Returns true when the userId is currently mid-sync (used by autoSync). */
export function isGoogleCalendarSyncRunning(userId: number): boolean {
  return runningSyncs.has(userId)
}

// ── Core sync logic ───────────────────────────────────────────────────────────

async function runSync(
  userId: number,
  opts: SyncGoogleCalendarOpts,
): Promise<SyncGoogleCalendarResult> {
  const connection = await prisma.googleCalendarConnection.findUnique({
    where: { userId },
  })

  if (!connection) {
    logger.info('google_calendar_sync.no_connection', { userId })
    return { eventsUpserted: 0, eventsDeleted: 0, tasksUpserted: 0, tasksDeleted: 0 }
  }

  const connectionId = connection.id

  // Mark sync as in-progress.
  await prisma.googleCalendarConnection.update({
    where: { id: connectionId },
    data: { syncStatus: 'syncing', syncError: null },
  })

  let eventsUpserted = 0
  let eventsDeleted = 0
  let tasksUpserted = 0
  let tasksDeleted = 0

  try {
    // ── 1. Refresh access token ──────────────────────────────────────────────
    const refreshToken = decryptPassword(connection.encryptedRefreshToken)

    let accessToken: string
    try {
      accessToken = await refreshAccessToken(refreshToken)
    } catch (err) {
      if (err instanceof GoogleTokenError) {
        logger.warn('google_calendar_sync.token_revoked', { userId, connectionId })
        await prisma.googleCalendarConnection.update({
          where: { id: connectionId },
          data: {
            tokenInvalid: true,
            syncStatus: 'error',
            syncError: 'TOKEN_REVOKED',
          },
        })
        return { eventsUpserted: 0, eventsDeleted: 0, tasksUpserted: 0, tasksDeleted: 0 }
      }
      throw err
    }

    checkDeadline(opts.deadline)

    // ── 2. Sync calendar events ──────────────────────────────────────────────
    const eventsResult = await syncEvents(
      userId,
      connectionId,
      accessToken,
      connection.calendarSyncToken,
      opts.deadline,
    )
    eventsUpserted = eventsResult.upserted
    eventsDeleted = eventsResult.deleted

    // Store the new sync token (may be null if the page loop exhausted without one).
    if (eventsResult.nextSyncToken !== undefined) {
      await prisma.googleCalendarConnection.update({
        where: { id: connectionId },
        data: { calendarSyncToken: eventsResult.nextSyncToken },
      })
    }

    checkDeadline(opts.deadline)

    // ── 3. Prune stale CalendarEvent rows ────────────────────────────────────
    const pruneResult = await pruneOldEvents(userId)
    eventsDeleted += pruneResult

    checkDeadline(opts.deadline)

    // ── 4. Sync Google Tasks ─────────────────────────────────────────────────
    const tasksResult = await syncTasks(
      userId,
      accessToken,
      eventsResult.timeZone,
      opts.deadline,
    )
    tasksUpserted = tasksResult.upserted
    tasksDeleted = tasksResult.deleted

    // ── 5. Record success ────────────────────────────────────────────────────
    await prisma.googleCalendarConnection.update({
      where: { id: connectionId },
      data: {
        syncStatus: 'complete',
        syncError: null,
        consecutiveSyncFailures: 0,
        lastSynced: new Date(),
      },
    })

    await writeAuditLog({
      userId,
      resourceType: 'GOOGLE_CALENDAR_SYNC',
      resourceId: String(connectionId),
      action: 'GOOGLE_CALENDAR_SYNC',
      ipAddress: 'system',
    })

    logger.info('google_calendar_sync.complete', {
      userId,
      connectionId,
      eventsUpserted,
      eventsDeleted,
      tasksUpserted,
      tasksDeleted,
    })

    return { eventsUpserted, eventsDeleted, tasksUpserted, tasksDeleted }
  } catch (err) {
    const isNetwork = err instanceof GoogleNetworkError
    const isSyncError = err instanceof SyncTokenExpiredError

    if (!isNetwork && !isSyncError) {
      // Rethrow unexpected errors after updating sync status.
      await prisma.googleCalendarConnection
        .update({
          where: { id: connectionId },
          data: {
            syncStatus: 'error',
            syncError: 'SYNC_FAILED',
            consecutiveSyncFailures: { increment: 1 },
          },
        })
        .catch(() => {})
      throw err
    }

    logger.warn('google_calendar_sync.failed', {
      userId,
      connectionId,
      error: err instanceof Error ? err.message : String(err),
    })

    await prisma.googleCalendarConnection
      .update({
        where: { id: connectionId },
        data: {
          syncStatus: 'error',
          syncError: 'NETWORK_ERROR',
          consecutiveSyncFailures: { increment: 1 },
        },
      })
      .catch(() => {})

    return { eventsUpserted, eventsDeleted, tasksUpserted, tasksDeleted }
  }
}

// ── Event sync helpers ────────────────────────────────────────────────────────

interface EventsSyncResult {
  upserted: number
  deleted: number
  nextSyncToken: string | null | undefined
  timeZone: string | null
}

async function syncEvents(
  userId: number,
  connectionId: number,
  accessToken: string,
  storedSyncToken: string | null,
  deadline?: number,
): Promise<EventsSyncResult> {
  const now = new Date()

  if (storedSyncToken) {
    return syncEventsIncremental(userId, connectionId, accessToken, storedSyncToken)
  }

  return syncEventsFull(userId, connectionId, accessToken, now, deadline)
}

async function syncEventsIncremental(
  userId: number,
  connectionId: number,
  accessToken: string,
  syncToken: string,
): Promise<EventsSyncResult> {
  let result: Awaited<ReturnType<typeof fetchCalendarEvents>>

  try {
    result = await fetchCalendarEvents(accessToken, { syncToken })
  } catch (err) {
    if (err instanceof SyncTokenExpiredError) {
      logger.info('google_calendar_sync.sync_token_expired', { userId, connectionId })
      // Clear the stored sync token so the next call does a full sync.
      await prisma.googleCalendarConnection.update({
        where: { id: connectionId },
        data: { calendarSyncToken: null },
      })
      // Re-run as a full sync.
      const now = new Date()
      return syncEventsFull(userId, connectionId, accessToken, now, undefined)
    }
    throw err
  }

  let upserted = 0
  let deleted = 0

  for (const event of result.events) {
    if (!event.id) continue

    if (event.status === 'cancelled') {
      await deleteEventByExternalId(userId, event.id)
      deleted++
    } else {
      const mapped = mapEvent(event, userId, connectionId)
      if (!mapped) continue
      await upsertEvent(mapped)
      upserted++
    }
  }

  return { upserted, deleted, nextSyncToken: result.nextSyncToken, timeZone: result.timeZone }
}

async function syncEventsFull(
  userId: number,
  connectionId: number,
  accessToken: string,
  now: Date,
  deadline?: number,
): Promise<EventsSyncResult> {
  const timeMin = new Date(now.getTime() - FULL_SYNC_PAST_DAYS * 86_400_000).toISOString()
  const timeMax = new Date(now.getTime() + FULL_SYNC_FUTURE_DAYS * 86_400_000).toISOString()

  checkDeadline(deadline)

  const result = await fetchCalendarEvents(accessToken, { timeMin, timeMax })

  const returnedIds = new Set<string>()
  let upserted = 0

  for (const event of result.events) {
    if (!event.id) continue
    if (event.status === 'cancelled') continue
    const mapped = mapEvent(event, userId, connectionId)
    if (!mapped) continue
    await upsertEvent(mapped)
    returnedIds.add(event.id)
    upserted++
  }

  // Delete local events within the sync window that Google no longer returns.
  const deleted = await deleteStaleEventsInWindow(
    userId,
    connectionId,
    returnedIds,
    new Date(timeMin),
    new Date(timeMax),
  )

  return { upserted, deleted, nextSyncToken: result.nextSyncToken, timeZone: result.timeZone }
}

interface MappedEvent {
  userId: number
  connectionId: number
  source: string
  externalId: string
  calendarId: string
  title: string
  description: string | null
  startAt: Date
  endAt: Date | null
  isAllDay: boolean
  location: string | null
  status: string
}

function mapEvent(
  event: GoogleCalendarEvent,
  userId: number,
  connectionId: number,
): MappedEvent | null {
  if (!event.start) return null

  let startAt: Date
  let endAt: Date | null = null
  let isAllDay: boolean

  if (event.start.date) {
    // All-day event: start.date is "YYYY-MM-DD", treat as midnight UTC.
    isAllDay = true
    startAt = new Date(`${event.start.date}T00:00:00.000Z`)
    endAt = event.end?.date ? new Date(`${event.end.date}T00:00:00.000Z`) : null
  } else if (event.start.dateTime) {
    isAllDay = false
    startAt = new Date(event.start.dateTime)
    endAt = event.end?.dateTime ? new Date(event.end.dateTime) : null
  } else {
    // No recognisable start — skip.
    return null
  }

  if (isNaN(startAt.getTime())) return null

  return {
    userId,
    connectionId,
    source: CALENDAR_SOURCE,
    externalId: event.id,
    calendarId: event.calendarId ?? 'primary',
    title: (event.summary ?? '(No title)').slice(0, MAX_TITLE_LEN),
    description: event.description ? event.description.slice(0, MAX_DESCRIPTION_LEN) : null,
    startAt,
    endAt: endAt && !isNaN(endAt.getTime()) ? endAt : null,
    isAllDay,
    location: event.location ? event.location.slice(0, MAX_LOCATION_LEN) : null,
    status: event.status ?? 'confirmed',
  }
}

async function upsertEvent(mapped: MappedEvent): Promise<void> {
  await prisma.calendarEvent.upsert({
    where: {
      userId_source_externalId: {
        userId: mapped.userId,
        source: mapped.source,
        externalId: mapped.externalId,
      },
    },
    create: mapped,
    update: {
      title: mapped.title,
      description: mapped.description,
      startAt: mapped.startAt,
      endAt: mapped.endAt,
      isAllDay: mapped.isAllDay,
      location: mapped.location,
      status: mapped.status,
      updatedAt: new Date(),
    },
  })
}

async function deleteEventByExternalId(userId: number, externalId: string): Promise<void> {
  await prisma.calendarEvent.deleteMany({
    where: { userId, source: CALENDAR_SOURCE, externalId },
  })
}

async function deleteStaleEventsInWindow(
  userId: number,
  connectionId: number,
  returnedIds: Set<string>,
  windowStart: Date,
  windowEnd: Date,
): Promise<number> {
  const localEvents = await prisma.calendarEvent.findMany({
    where: {
      userId,
      connectionId,
      source: CALENDAR_SOURCE,
      startAt: { gte: windowStart, lt: windowEnd },
    },
    select: { id: true, externalId: true },
  })

  const toDelete = localEvents.filter(e => !returnedIds.has(e.externalId))
  if (toDelete.length === 0) return 0

  await prisma.calendarEvent.deleteMany({
    where: { id: { in: toDelete.map(e => e.id) } },
  })

  return toDelete.length
}

async function pruneOldEvents(userId: number): Promise<number> {
  const cutoff = new Date(Date.now() - PRUNE_PAST_DAYS * 86_400_000)
  const result = await prisma.calendarEvent.deleteMany({
    where: { userId, source: CALENDAR_SOURCE, startAt: { lt: cutoff } },
  })
  return result.count
}

// ── Task sync helpers ─────────────────────────────────────────────────────────

interface TasksSyncResult {
  upserted: number
  deleted: number
}

async function syncTasks(
  userId: number,
  accessToken: string,
  timeZone: string | null,
  deadline?: number,
): Promise<TasksSyncResult> {
  // Always read the whole list: a student's default task list is small, and a
  // full read lets every sync correct stored rows (e.g. a due-date fix) and
  // catch deletions that an updatedMin query can miss.
  const isFullFetch = true

  checkDeadline(deadline)
  const tasks = await fetchTasks(accessToken)

  let upserted = 0
  let deleted = 0

  const returnedIds = new Set<string>()

  for (const task of tasks) {
    if (!task.id) continue

    const isDeleted = task.deleted === true || (task.hidden === true && task.status !== 'needsAction')

    if (isDeleted) {
      await deleteGoogleTaskAssignment(userId, task.id)
      deleted++
    } else {
      const payload = buildTaskPayload(userId, task, timeZone)
      if (!payload) continue
      await upsertGoogleTaskAssignment(payload)
      returnedIds.add(task.id)
      upserted++
    }
  }

  // On a full fetch, remove local GOOGLE_TASKS rows whose externalId wasn't returned.
  if (isFullFetch && returnedIds.size > 0) {
    const orphaned = await findOrphanedTaskIds(userId, returnedIds)
    for (const externalId of orphaned) {
      await deleteGoogleTaskAssignment(userId, externalId)
      deleted++
    }
  } else if (isFullFetch && tasks.length === 0) {
    // Full fetch returned nothing — delete all local task rows.
    deleted += await deleteAllGoogleTasks(userId)
  }

  return { upserted, deleted }
}

function buildTaskPayload(
  userId: number,
  task: GoogleTask,
  timeZone: string | null,
): Parameters<typeof upsertGoogleTaskAssignment>[0] | null {
  if (!task.id) return null

  const title = (task.title ?? '').trim()
  if (!title) return null

  const isCompleted = task.status === 'completed'
  const completedAt = task.completed ? new Date(task.completed) : null

  let dueDate: Date
  let noDueDate: boolean

  const due = task.due ? taskDueDate(task.due, timeZone) : null
  if (due) {
    dueDate = due
    noDueDate = false
  } else {
    dueDate = NO_DUE_DATE
    noDueDate = true
  }

  return {
    userId,
    externalId: task.id,
    title: title.slice(0, MAX_TITLE_LEN),
    dueDate,
    noDueDate,
    completed: isCompleted,
    completedAt: isCompleted ? (completedAt ?? new Date()) : null,
  }
}

async function findOrphanedTaskIds(
  userId: number,
  returnedIds: Set<string>,
): Promise<string[]> {
  const existing = await prisma.assignment.findMany({
    where: { userId, source: ASSIGNMENT_SOURCE.GOOGLE_TASKS, externalId: { not: null } },
    select: { externalId: true },
  })
  return existing
    .map(a => a.externalId!)
    .filter(id => !returnedIds.has(id))
}

async function deleteAllGoogleTasks(userId: number): Promise<number> {
  const result = await prisma.assignment.deleteMany({
    where: { userId, source: ASSIGNMENT_SOURCE.GOOGLE_TASKS },
  })
  return result.count
}

// ── Deadline helper ───────────────────────────────────────────────────────────

function checkDeadline(deadline?: number): void {
  if (deadline !== undefined && Date.now() >= deadline) {
    throw new GoogleNetworkError('Sync deadline exceeded')
  }
}

// ── Google Tasks due dates ───────────────────────────────────────────────────

/**
 * Google Tasks only stores a due DATE: the API sends it as midnight UTC
 * ("2026-12-14T00:00:00.000Z") and drops any time set in the UI. Taken at face
 * value that is the previous evening anywhere west of UTC, so the task showed a
 * day early. Place it at 11:59 PM of that date in the student's calendar time
 * zone (the same end-of-day due time Canvas uses), or at noon UTC when the zone
 * is unknown, which is still the right date from UTC-11 to UTC+11.
 */
export function taskDueDate(due: string, timeZone: string | null): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(due)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])]
  if (timeZone) {
    const at = zonedTimeToUtc(y, mo, d, 23, 59, timeZone)
    if (at) return at
  }
  return new Date(Date.UTC(y, mo, d, 12, 0, 0))
}

/** The UTC instant of a wall-clock time in an IANA zone, or null for an unknown zone. */
function zonedTimeToUtc(y: number, mo: number, d: number, h: number, mi: number, timeZone: string): Date | null {
  let fmt: Intl.DateTimeFormat
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    })
  } catch {
    return null
  }
  const offsetAt = (ms: number): number => {
    const p: Record<string, number> = {}
    for (const part of fmt.formatToParts(new Date(ms))) {
      if (part.type !== 'literal') p[part.type] = Number(part.value)
    }
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms
  }
  const wall = Date.UTC(y, mo, d, h, mi, 0)
  // Two passes settle the offset across a DST change.
  let ms = wall - offsetAt(wall)
  ms = wall - offsetAt(ms)
  return new Date(ms)
}
