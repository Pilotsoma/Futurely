import { WebSocket } from 'ws'
import { waitUntil } from '@vercel/functions'
import { logger } from '../common/logger'

// All connected clients (for broadcast)
export const clients = new Set<WebSocket>()

// userId → set of connections (for targeted delivery)
export const userClients = new Map<number, Set<WebSocket>>()

// Live-service mode: when true this process IS the live server and must never
// forward — doing so would create an infinite loop.
let _isLiveServiceMode = false

/** Call once from live.ts (or createLiveService) to disable HTTP forwarding. */
export function setLiveServiceMode(): void {
  _isLiveServiceMode = true
}

/** Returns true when this process should forward publish calls over HTTP. */
function shouldForward(): boolean {
  return (
    !_isLiveServiceMode &&
    Boolean(process.env.LIVE_SERVICE_URL) &&
    Boolean(process.env.LIVE_INTERNAL_SECRET)
  )
}

/** POST a publish event to the live service. Never throws. */
async function forwardPublish(body: unknown): Promise<void> {
  const url = process.env.LIVE_SERVICE_URL
  const secret = process.env.LIVE_INTERNAL_SECRET
  // Guard again inside the async body in case env changes between shouldForward() and here
  if (!url || !secret) return

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 2_000)
  try {
    const res = await fetch(`${url}/internal/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': secret,
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    // A refused publish (wrong secret, schema error, oversized body) must not look like a success.
    if (!res.ok) throw new Error(`live service responded ${res.status}`)
  } finally {
    clearTimeout(timer)
  }
}

export const broadcast = (event: string, data: unknown): void => {
  if (shouldForward()) {
    // Attach .catch() first so the promise is settled and can't become an
    // unhandled rejection, then hand it to waitUntil so Vercel keeps the
    // function alive until it completes.  On non-Vercel runtimes waitUntil
    // is a no-op but the promise still runs.
    const p = forwardPublish({ type: 'broadcast', event, data }).catch(
      (err: unknown) => {
        logger.warn('live_forward_failed', {
          type: 'broadcast',
          event,
          error: err instanceof Error ? err.message : String(err),
        })
      },
    )
    waitUntil(p)
    return
  }
  const message = JSON.stringify({ event, data })
  clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) client.send(message)
  })
}

export const sendToUser = (userId: number, event: string, data: unknown): void => {
  if (shouldForward()) {
    const p = forwardPublish({ type: 'user', event, data, userId }).catch(
      (err: unknown) => {
        logger.warn('live_forward_failed', {
          type: 'user',
          event,
          userId,
          error: err instanceof Error ? err.message : String(err),
        })
      },
    )
    waitUntil(p)
    return
  }
  const connections = userClients.get(userId)
  if (!connections) return
  const message = JSON.stringify({ event, data })
  connections.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(message)
  })
}

export const sendToSession = (participantUserIds: number[], event: string, data: unknown): void => {
  if (shouldForward()) {
    const p = forwardPublish({
      type: 'session',
      event,
      data,
      participantIds: participantUserIds,
    }).catch((err: unknown) => {
      logger.warn('live_forward_failed', {
        type: 'session',
        event,
        count: participantUserIds.length,
        error: err instanceof Error ? err.message : String(err),
      })
    })
    waitUntil(p)
    return
  }
  const message = JSON.stringify({ event, data })
  participantUserIds.forEach((userId) => {
    const connections = userClients.get(userId)
    if (!connections) return
    connections.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(message)
    })
  })
}

// Battle session tracking
export const playerSessions = new Map<number, string>()          // userId → joinCode
export const sessionPlayers = new Map<string, Set<number>>()     // joinCode → Set<userId>
export const sessionAlive   = new Map<string, Set<number>>()     // joinCode → alive userId set
export const sessionHealth  = new Map<string, Map<number, number>>() // joinCode → userId → hp
export const sessionAmmo    = new Map<string, Map<number, number>>() // joinCode → userId → ammo
export const sessionStartTime = new Map<string, number>()        // joinCode → startTime ms

export const BATTLE_START_HP   = 100
export const BATTLE_START_AMMO = 10
export const BATTLE_MAX_AMMO   = 30
export const BATTLE_AMMO_REWARD = 5

export function registerBattlePlayers(userIds: number[], code: string): void {
  if (!sessionPlayers.has(code)) sessionPlayers.set(code, new Set())
  if (!sessionAlive.has(code))   sessionAlive.set(code, new Set())
  if (!sessionHealth.has(code))  sessionHealth.set(code, new Map())
  if (!sessionAmmo.has(code))    sessionAmmo.set(code, new Map())
  if (!sessionStartTime.has(code)) sessionStartTime.set(code, Date.now())
  userIds.forEach((uid) => {
    playerSessions.set(uid, code)
    sessionPlayers.get(code)!.add(uid)
    sessionAlive.get(code)!.add(uid)
    if (!sessionHealth.get(code)!.has(uid)) sessionHealth.get(code)!.set(uid, BATTLE_START_HP)
    if (!sessionAmmo.get(code)!.has(uid))   sessionAmmo.get(code)!.set(uid, BATTLE_START_AMMO)
  })
}

export function sendToSessionExcept(code: string, exceptId: number, event: string, data: unknown): void {
  const players = sessionPlayers.get(code)
  if (!players) return
  players.forEach((uid) => { if (uid !== exceptId) sendToUser(uid, event, data) })
}

export function sendToAllInSession(code: string, event: string, data: unknown): void {
  const players = sessionPlayers.get(code)
  if (!players) return
  players.forEach((uid) => sendToUser(uid, event, data))
}
