/**
 * WebSocket helpers for live features (notifications, feed, games, forced logout).
 *
 * ## Production (NEXT_PUBLIC_WS_URL set)
 * The live server is a separate host (e.g. wss://futurely-live.onrender.com) and
 * does not receive the app's httpOnly cookies. Authentication uses a short-lived
 * single-use ticket:
 *   1. POST /api/live/ticket (same origin, cookie auth) → { ticket, expiresIn }
 *   2. Connect to NEXT_PUBLIC_WS_URL with no query string.
 *   3. On open, send { "type": "AUTH", "ticket": "<ticket>" }.
 *   4. Server replies AUTH_OK or closes with code 4001.
 *
 * Use connectLiveSocket() — it handles the ticket fetch and AUTH message so callers
 * never touch tickets directly.
 *
 * ## Local dev (no NEXT_PUBLIC_WS_URL, localhost only)
 * The local backend authenticates via the httpOnly access_token cookie at the
 * WebSocket handshake and sends AUTH_OK after the connection is established. No
 * ticket exchange is needed; connectLiveSocket() returns the socket directly.
 *
 * ## No live server
 * Returns null so each feature can fall back to its non-live behaviour (polling,
 * manual refresh, BroadcastChannel, etc.).
 */

import { api } from './api'

/** Delay before a normal reconnect attempt, in milliseconds. */
export const RECONNECT_DELAY_MS = 3_000

/** Maximum reconnect delay when backing off after a 4001, in milliseconds. */
export const MAX_BACKOFF_MS = 30_000

/** WebSocket close code the live server sends when ticket or cookie auth is rejected. */
export const AUTH_REJECTED_CODE = 4001

/**
 * Returns the base WebSocket URL for the live server, or null when not configured.
 *
 * @deprecated Use connectLiveSocket() instead, which handles the ticket auth flow
 * required when NEXT_PUBLIC_WS_URL is set. liveSocketUrl() is kept for call-sites
 * that only need to know *whether* a live server is reachable; never pass its return
 * value directly to `new WebSocket()` in a production environment.
 */
export function liveSocketUrl(): string | null {
  const explicit = process.env.NEXT_PUBLIC_WS_URL
  if (explicit) return explicit
  const isDevOnLocalhost =
    process.env.NODE_ENV !== 'production' &&
    typeof window !== 'undefined' &&
    window.location.hostname === 'localhost'
  if (!isDevOnLocalhost) return null
  return (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/^http/, 'ws')
}

/**
 * Opens a WebSocket connection to the live server.
 *
 * When NEXT_PUBLIC_WS_URL is set (production, or a local two-process dev setup):
 *   - Fetches a short-lived ticket via POST /api/live/ticket (same-origin cookie auth,
 *     with the normal 401 → refresh behaviour from lib/api.ts).
 *   - On any non-200 or network error, logs a warning and returns null.
 *   - Otherwise creates the socket and attaches an open listener that sends the AUTH
 *     message automatically, so callers never handle tickets.
 *
 * When only the dev-localhost fallback applies (no NEXT_PUBLIC_WS_URL, localhost only):
 *   - Returns a WebSocket that authenticates via the httpOnly cookie at the handshake.
 *
 * Returns null when no live server is configured.
 *
 * The returned socket may not be open yet — attach onmessage/onclose/onopen before
 * the event loop continues. The AUTH message is already queued for the open event and
 * callers must NOT send a second one.
 */
export async function connectLiveSocket(): Promise<WebSocket | null> {
  if (typeof window === 'undefined') return null

  const explicit = process.env.NEXT_PUBLIC_WS_URL
  if (explicit) {
    // Ticket path — required when the live server is on a different origin.
    let ticket: string
    try {
      const result = await api.liveTicket()
      ticket = result.ticket
    } catch {
      console.warn('[live] Could not obtain a ticket; live features unavailable for this connection attempt')
      return null
    }
    const ws = new WebSocket(explicit)
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ type: 'AUTH', ticket }))
    })
    return ws
  }

  // Cookie path — dev builds served from localhost, where the backend is on :3001.
  const isDevOnLocalhost =
    process.env.NODE_ENV !== 'production' &&
    window.location.hostname === 'localhost'
  if (!isDevOnLocalhost) return null

  const url = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/^http/, 'ws')
  return new WebSocket(url)
}
