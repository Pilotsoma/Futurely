/**
 * Google Calendar + Tasks API client.
 *
 * Uses native fetch with AbortSignal.timeout. No axios dependency.
 * No `any` types — all external responses are validated through typed interfaces.
 * Never logs token values, event bodies, or email addresses.
 */

import { logger } from '../../common/logger'

// ── Error classes ────────────────────────────────────────────────────────────

/** Thrown when the refresh token has been revoked or is invalid (HTTP 400 invalid_grant). */
export class GoogleTokenError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GoogleTokenError'
  }
}

/** Thrown on network-level failures (DNS, timeout, connection refused) or unrecoverable 5xx. */
export class GoogleNetworkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GoogleNetworkError'
  }
}

/** Thrown when the Calendar API returns HTTP 410 Gone — the stored sync token is expired. */
export class SyncTokenExpiredError extends Error {
  constructor() {
    super('Google Calendar sync token expired — full sync required')
    this.name = 'SyncTokenExpiredError'
  }
}

// ── Google API response interfaces ──────────────────────────────────────────

export interface GoogleCalendarEventDateTime {
  date?: string       // all-day: "2024-01-15"
  dateTime?: string   // timed:   "2024-01-15T10:00:00-06:00"
  timeZone?: string
}

export interface GoogleCalendarEvent {
  id: string
  status: string              // 'confirmed' | 'tentative' | 'cancelled'
  summary?: string
  description?: string
  location?: string
  start?: GoogleCalendarEventDateTime
  end?: GoogleCalendarEventDateTime
  calendarId?: string         // injected by our pagination helper
}

export interface FetchCalendarEventsResult {
  events: GoogleCalendarEvent[]
  nextSyncToken: string | null
  /** The calendar's IANA time zone (e.g. "America/Chicago"), used to place Google Tasks due dates. */
  timeZone: string | null
}

export interface GoogleTask {
  id: string
  title?: string
  status: string              // 'needsAction' | 'completed'
  due?: string                // RFC 3339 at 00:00:00.000Z
  completed?: string          // RFC 3339 when completed
  deleted?: boolean
  hidden?: boolean
  updated?: string
}

// ── Internal helpers ─────────────────────────────────────────────────────────

const TIMEOUT_MS = 12_000
const RETRY_DELAY_MS = 1_500

/** True for status codes that are worth one retry. */
function isRetryable(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599)
}

/**
 * Fetch with one bounded retry on 429 or 5xx.
 * Never logs response bodies.
 */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  const attempt = async (): Promise<Response> =>
    fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })

  let res = await attempt().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err)
    throw new GoogleNetworkError(`Google API request failed: ${msg}`)
  })

  if (isRetryable(res.status)) {
    await new Promise(r => setTimeout(r, RETRY_DELAY_MS))
    res = await attempt().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      throw new GoogleNetworkError(`Google API request failed on retry: ${msg}`)
    })
  }

  return res
}

function authHeader(accessToken: string): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }
}

// ── Token management ─────────────────────────────────────────────────────────

interface TokenResponse {
  access_token?: string
  error?: string
  error_description?: string
}

/**
 * Exchange a refresh token for a fresh access token.
 * Throws GoogleTokenError when Google rejects the token (invalid_grant, revoked).
 * Throws GoogleNetworkError on connectivity or unexpected HTTP failures.
 */
export async function refreshAccessToken(refreshToken: string): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET

  if (!clientId || !clientSecret) {
    throw new GoogleNetworkError('GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET not configured')
  }

  const res = await fetchWithRetry('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })

  const body = await res.json() as TokenResponse

  if (body.error) {
    if (body.error === 'invalid_grant' || body.error === 'invalid_client') {
      logger.warn('google_calendar_client.token_invalid', { error: body.error })
      throw new GoogleTokenError(`Google token rejected: ${body.error}`)
    }
    logger.warn('google_calendar_client.token_error', { error: body.error })
    throw new GoogleNetworkError(`Google token error: ${body.error}`)
  }

  if (!body.access_token) {
    throw new GoogleNetworkError('Google token response missing access_token')
  }

  return body.access_token
}

// ── Calendar events ──────────────────────────────────────────────────────────

type FetchCalendarEventsParams =
  | { syncToken: string }
  | { timeMin: string; timeMax: string }

interface CalendarEventsListResponse {
  items?: GoogleCalendarEvent[]
  timeZone?: string
  nextPageToken?: string
  nextSyncToken?: string
  error?: { code: number; message: string }
}

const CALENDAR_ID = 'primary'
const EVENTS_MAX_RESULTS = 250
const MAX_PAGES = 20

/**
 * Fetch events from the user's primary Google Calendar.
 *
 * Pass `{syncToken}` for incremental sync or `{timeMin, timeMax}` for a full sync window.
 * Note: with syncToken you must NOT pass timeMin/timeMax/orderBy (Google API restriction).
 *
 * Returns all event pages merged together plus the nextSyncToken for the next incremental call.
 * HTTP 410 → SyncTokenExpiredError (caller must do a full sync to recover).
 */
export async function fetchCalendarEvents(
  accessToken: string,
  params: FetchCalendarEventsParams,
): Promise<FetchCalendarEventsResult> {
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CALENDAR_ID)}/events`

  const sharedParams: Record<string, string> = {
    singleEvents: 'true',
    maxResults: String(EVENTS_MAX_RESULTS),
  }

  if ('syncToken' in params) {
    sharedParams.syncToken = params.syncToken
  } else {
    sharedParams.timeMin = params.timeMin
    sharedParams.timeMax = params.timeMax
    sharedParams.orderBy = 'startTime'
  }

  const allEvents: GoogleCalendarEvent[] = []
  let pageToken: string | undefined
  let nextSyncToken: string | null = null
  let timeZone: string | null = null

  for (let page = 0; page < MAX_PAGES; page++) {
    const qp = new URLSearchParams({ ...sharedParams, ...(pageToken ? { pageToken } : {}) })
    const url = `${base}?${qp.toString()}`

    const res = await fetchWithRetry(url, { headers: authHeader(accessToken) }).catch(
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        throw new GoogleNetworkError(`Calendar events fetch failed: ${msg}`)
      },
    )

    if (res.status === 410) {
      throw new SyncTokenExpiredError()
    }

    if (res.status === 401 || res.status === 403) {
      logger.warn('google_calendar_client.events_auth_error', { status: res.status })
      throw new GoogleTokenError(`Calendar API returned ${res.status}`)
    }

    if (!res.ok) {
      logger.warn('google_calendar_client.events_http_error', { status: res.status })
      throw new GoogleNetworkError(`Calendar events API returned HTTP ${res.status}`)
    }

    const body = await res.json() as CalendarEventsListResponse

    if (body.error) {
      logger.warn('google_calendar_client.events_api_error', { code: body.error.code })
      throw new GoogleNetworkError(`Calendar API error ${body.error.code}`)
    }

    for (const ev of body.items ?? []) {
      allEvents.push({ ...ev, calendarId: CALENDAR_ID })
    }

    if (body.nextSyncToken) {
      nextSyncToken = body.nextSyncToken
    }
    if (body.timeZone) timeZone = body.timeZone

    if (!body.nextPageToken) break
    pageToken = body.nextPageToken
  }

  return { events: allEvents, nextSyncToken, timeZone }
}

// ── Google Tasks ─────────────────────────────────────────────────────────────

interface TaskListResponse {
  items?: GoogleTask[]
  nextPageToken?: string
  error?: { code: number; message: string }
}

const TASKS_MAX_RESULTS = 100
const DEFAULT_TASK_LIST = '@default'

/**
 * Fetch all tasks from the user's default Google Tasks list.
 *
 * Uses showCompleted=true, showDeleted=true, showHidden=true so incremental
 * syncs can observe deletions and completions.
 *
 * Pass `updatedMin` (ISO string) for incremental sync; omit for a full fetch.
 * Returns [] if the user has no default task list (HTTP 404).
 */
export async function fetchTasks(
  accessToken: string,
  opts?: { updatedMin?: string },
): Promise<GoogleTask[]> {
  const base = `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(DEFAULT_TASK_LIST)}/tasks`

  const sharedParams: Record<string, string> = {
    showCompleted: 'true',
    showDeleted: 'true',
    showHidden: 'true',
    maxResults: String(TASKS_MAX_RESULTS),
  }

  if (opts?.updatedMin) {
    sharedParams.updatedMin = opts.updatedMin
  }

  const allTasks: GoogleTask[] = []
  let pageToken: string | undefined

  for (let page = 0; page < MAX_PAGES; page++) {
    const qp = new URLSearchParams({ ...sharedParams, ...(pageToken ? { pageToken } : {}) })
    const url = `${base}?${qp.toString()}`

    const res = await fetchWithRetry(url, { headers: authHeader(accessToken) }).catch(
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        throw new GoogleNetworkError(`Tasks fetch failed: ${msg}`)
      },
    )

    if (res.status === 404) {
      // User has no default task list — not an error.
      logger.info('google_calendar_client.tasks_no_default_list')
      return []
    }

    if (res.status === 401 || res.status === 403) {
      logger.warn('google_calendar_client.tasks_auth_error', { status: res.status })
      throw new GoogleTokenError(`Tasks API returned ${res.status}`)
    }

    if (!res.ok) {
      logger.warn('google_calendar_client.tasks_http_error', { status: res.status })
      throw new GoogleNetworkError(`Tasks API returned HTTP ${res.status}`)
    }

    const body = await res.json() as TaskListResponse

    if (body.error) {
      logger.warn('google_calendar_client.tasks_api_error', { code: body.error.code })
      throw new GoogleNetworkError(`Tasks API error ${body.error.code}`)
    }

    allTasks.push(...(body.items ?? []))

    if (!body.nextPageToken) break
    pageToken = body.nextPageToken
  }

  return allTasks
}

// ── Token revocation ─────────────────────────────────────────────────────────

/**
 * Best-effort revocation of a refresh token at Google's revoke endpoint.
 * Never throws — revocation failures are logged and ignored.
 */
export async function revokeToken(refreshToken: string): Promise<void> {
  try {
    await fetch(
      `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`,
      { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS) },
    )
    logger.info('google_calendar_client.token_revoked')
  } catch (err) {
    logger.warn('google_calendar_client.revoke_failed', {
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
