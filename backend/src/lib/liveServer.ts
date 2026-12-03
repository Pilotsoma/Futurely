/**
 * liveServer.ts — Portable WebSocket server attachment.
 *
 * Exports attachLiveServer(server, opts?) which wires a WebSocketServer onto
 * any http.Server.  Used by both src/index.ts (full app + WS) and
 * src/live.ts (WS-only live service process).
 *
 * Authentication:
 *  1. Cookie path (dev): same httpOnly access_token cookie that requireAuth
 *     uses.  Verifies via verifyAccessToken so a revoked token cannot connect.
 *  2. Ticket path (prod): client sends {"type":"AUTH","ticket":"<jwt>"} as the
 *     first message.  Ticket must be HS256-signed with WS_TICKET_SECRET, have
 *     pur="ws_ticket", a numeric uid, a unique jti, and not be expired.
 *     Unauthenticated sockets are closed with 4001 after authTimeoutMs ms.
 */

import http from 'http'
import { IncomingMessage } from 'http'
import { WebSocket, WebSocketServer } from 'ws'
import jwt from 'jsonwebtoken'
import { logger } from '../common/logger'
import {
  clients,
  userClients,
  playerSessions,
  sessionPlayers,
  sessionAlive,
  sessionHealth,
  sessionAmmo,
  sessionStartTime,
  registerBattlePlayers,
  sendToUser,
  sendToSessionExcept,
  sendToAllInSession,
  BATTLE_START_HP,
  BATTLE_START_AMMO,
  BATTLE_MAX_AMMO,
  BATTLE_AMMO_REWARD,
} from './websocket'
import { verifyAccessToken } from '../middleware/auth'
import { prisma } from './prisma'

// ── Origin allow-list (mirrors app.ts CORS logic) ────────────────────────────

const DEV_WS_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:19006',
  'http://localhost:8081',
]

// LAN IPs used when NEXT_PUBLIC_WS_URL is served to a device on the same WiFi.
const LAN_ORIGIN_RE =
  /^http:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}):(3000|8081|19006)$/

function buildAllowedOrigins(): string[] {
  const configured = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return configured.length > 0 ? configured : DEV_WS_ORIGINS
}

function isOriginAllowed(origin: string | undefined): boolean {
  const isProd = process.env.NODE_ENV === 'production'

  // No Origin header: browser requests always include one; native-mobile and
  // Node test clients may omit it.  Allow in dev/test; block in production to
  // prevent open proxy abuse.
  if (!origin) return !isProd

  const allowed = buildAllowedOrigins()
  if (allowed.includes(origin)) return true

  // Dev-only LAN fallback (only when ALLOWED_ORIGINS is not explicitly set).
  const isDevFallback =
    (process.env.ALLOWED_ORIGINS ?? '').split(',').filter((s) => s.trim()).length === 0
  if (isDevFallback && LAN_ORIGIN_RE.test(origin)) return true

  return false
}

// ── Single-use ticket tracking ────────────────────────────────────────────────

/** jti → expiry timestamp (ms).  Swept every 60 s. */
const usedTickets = new Map<string, number>()
let _sweepRef: NodeJS.Timeout | null = null

function ensureSweep(): void {
  if (_sweepRef) return
  _sweepRef = setInterval(() => {
    const now = Date.now()
    for (const [jti, expiry] of usedTickets) {
      if (expiry < now) usedTickets.delete(jti)
    }
  }, 60_000)
  _sweepRef.unref() // don't keep the process alive for cleanup alone
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) out[key] = decodeURIComponent(value)
  }
  return out
}

// ── Ticket payload shape ──────────────────────────────────────────────────────

interface RawTicketPayload {
  sub: unknown
  uid: unknown
  pur: unknown
  jti: unknown
  exp: number
  iat: number
}

function verifyTicket(
  raw: string,
  secret: string,
): { ok: true; userId: number; jti: string; expMs: number } | { ok: false } {
  let payload: RawTicketPayload
  try {
    payload = jwt.verify(raw, secret, { algorithms: ['HS256'] }) as unknown as RawTicketPayload
  } catch {
    return { ok: false }
  }
  if (payload.pur !== 'ws_ticket') return { ok: false }
  if (typeof payload.exp !== 'number') return { ok: false } // tickets must expire
  if (!isPositiveInt(payload.uid)) return { ok: false }
  if (typeof payload.jti !== 'string' || !payload.jti) return { ok: false }
  if (usedTickets.has(payload.jti)) return { ok: false } // already used
  return {
    ok: true,
    userId: payload.uid,
    jti: payload.jti,
    expMs: payload.exp * 1_000,
  }
}

// ── Battle helpers (extracted from connection handler for readability) ─────────

// A battle's end lives in the database (status FINISHED); a finished battle is never set up again.
const isFinished = (session: { status: string }): boolean => session.status === 'FINISHED'

async function ensureRegistered(authedUserId: number, code: string): Promise<void> {
  if (playerSessions.has(authedUserId)) return
  const session = await prisma.gameSession.findUnique({
    where: { joinCode: code },
    include: { participants: { select: { userId: true } } },
  })
  if (session && !isFinished(session)) {
    registerBattlePlayers([session.hostId, ...session.participants.map((p) => p.userId)], code)
  }
}

/**
 * Record a won battle as FINISHED, then drop its players' links to it.
 * Until the write lands the links stay: they stop ensureRegistered from setting the
 * battle up again from a database row that still says ACTIVE.
 */
async function finishBattle(code: string, players: Set<number>): Promise<void> {
  try {
    await prisma.gameSession.updateMany({
      where: { joinCode: code, status: 'ACTIVE' },
      data: { status: 'FINISHED' },
    })
  } catch (err) {
    logger.error('battle_finish_failed', { code, error: err instanceof Error ? err.message : String(err) })
    return
  }
  players.forEach((uid) => {
    if (playerSessions.get(uid) === code) playerSessions.delete(uid)
  })
}

// ── attachLiveServer ──────────────────────────────────────────────────────────

export interface LiveServerOptions {
  /**
   * How long (ms) to wait for an AUTH message before closing an unauthenticated
   * socket with code 4001.  Default: 5000.  Shorten in tests.
   */
  authTimeoutMs?: number
}

export function attachLiveServer(server: http.Server, opts: LiveServerOptions = {}): void {
  const AUTH_TIMEOUT_MS = opts.authTimeoutMs ?? 5_000

  ensureSweep()

  // verifyClient runs synchronously in the HTTP upgrade handler before the
  // WebSocket handshake completes, so we can reject disallowed origins here
  // with a 403 instead of waiting for the full handshake.
  //
  // The options are assigned to a variable first to avoid TypeScript's excess
  // property check on object literals passed directly to constructors.
  const verifyOrigin = (
    info: { origin: string; req: IncomingMessage; secure: boolean },
    done: (result: boolean, code?: number, message?: string) => void,
  ): void => {
    const origin = info.req.headers.origin
    if (!isOriginAllowed(origin)) {
      logger.warn('ws_origin_rejected', { origin: origin ?? '(none)' })
      done(false, 403, 'Forbidden')
      return
    }
    done(true)
  }
  const wssOptions = { server, verifyClient: verifyOrigin }
  const wss = new WebSocketServer(wssOptions)

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const JWT_SECRET = process.env.JWT_SECRET
    const WS_TICKET_SECRET = process.env.WS_TICKET_SECRET

    // A socket joins `clients` (the broadcast set) only once it has authenticated:
    // broadcasts carry feed content, so an anonymous socket must never receive them.
    let authedUserId: number | null = null
    let connBattleCode: string | null = null
    let authTimer: NodeJS.Timeout | null = null

    function completeAuth(userId: number): void {
      authedUserId = userId
      if (authTimer) {
        clearTimeout(authTimer)
        authTimer = null
      }
      clients.add(ws)
      if (!userClients.has(userId)) userClients.set(userId, new Set())
      userClients.get(userId)!.add(ws)
      ws.send(JSON.stringify({ event: 'AUTH_OK', data: { userId } }))
    }

    // Every socket must authenticate (cookie or ticket) within the deadline. This runs for the
    // cookie path too, so a socket that sends a bad or expired cookie cannot stay open forever.
    authTimer = setTimeout(() => {
      if (!authedUserId) ws.close(4001, 'Authentication timeout')
    }, AUTH_TIMEOUT_MS)
    authTimer.unref()

    // ── Cookie path (dev) ────────────────────────────────────────────────────
    const cookies = parseCookieHeader(req.headers.cookie)
    if (cookies.access_token && JWT_SECRET) {
      verifyAccessToken(cookies.access_token, JWT_SECRET)
        .then((result) => {
          if (!result.ok || ws.readyState !== WebSocket.OPEN) return
          completeAuth(result.userId)
        })
        .catch(() => {
          // Session lookup failed: the socket may still authenticate with a ticket before the deadline.
        })
    }

    // ── Message handler ──────────────────────────────────────────────────────
    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>

        // ── Ticket AUTH (unauthenticated path) ───────────────────────────────
        if (!authedUserId) {
          if (msg.type !== 'AUTH' || typeof msg.ticket !== 'string') return
          if (!WS_TICKET_SECRET) {
            ws.close(4001, 'Live auth not configured')
            return
          }
          const result = verifyTicket(msg.ticket, WS_TICKET_SECRET)
          if (!result.ok) {
            ws.close(4001, 'Invalid or expired ticket')
            return
          }
          // Mark ticket as used immediately (before async completeAuth) to
          // prevent a TOCTOU race where two messages arrive before the first
          // async path completes.
          usedTickets.set(result.jti, result.expMs)
          completeAuth(result.userId)
          return
        }

        // ── Battle messages (require auth) ───────────────────────────────────

        if (msg.type === 'BATTLE_READY') {
          const code = String(msg.code ?? '').toUpperCase()
          const session = await prisma.gameSession.findUnique({
            where: { joinCode: code },
            include: { participants: { select: { userId: true } } },
          })
          if (!session || isFinished(session)) return
          const allIds = [session.hostId, ...session.participants.map((p) => p.userId)]
          // Only the host or a participant may enter a battle: every later battle
          // message falls back to connBattleCode, so a join code alone must not be enough.
          if (!allIds.includes(authedUserId)) return
          connBattleCode = code
          registerBattlePlayers(allIds, code)
          return
        }

        const resolveCode = (): string | null =>
          playerSessions.get(authedUserId!) ?? connBattleCode
        // Second check before acting on a battle: the user must be one of its registered players.
        const isPlayer = (code: string): boolean => sessionPlayers.get(code)?.has(authedUserId!) ?? false

        if (msg.type === 'BATTLE_POSITION') {
          const code = resolveCode()
          if (!code) return
          await ensureRegistered(authedUserId, code)
          if (!isPlayer(code)) return
          sendToSessionExcept(code, authedUserId, 'BATTLE_POSITION', {
            userId: authedUserId,
            x: msg.x,
            y: msg.y,
            z: msg.z,
            rotY: msg.rotY,
          })
          return
        }

        if (msg.type === 'BATTLE_DAMAGE') {
          const code = resolveCode()
          if (!code) return
          await ensureRegistered(authedUserId, code)
          if (!isPlayer(code)) return
          const targetId = Number(msg.targetUserId)
          const damage = Math.min(50, Math.max(1, Number(msg.damage) || 25))
          const healthMap = sessionHealth.get(code)
          const alive = sessionAlive.get(code)
          if (!healthMap || !alive || !alive.has(targetId)) return
          const currentHp = healthMap.get(targetId) ?? BATTLE_START_HP
          const newHp = Math.max(0, currentHp - damage)
          healthMap.set(targetId, newHp)
          sendToAllInSession(code, 'BATTLE_PLAYER_HEALTH', { userId: targetId, hp: newHp })
          if (newHp === 0) {
            alive.delete(targetId)
            sendToAllInSession(code, 'BATTLE_ELIMINATED', {
              userId: targetId,
              eliminatedBy: authedUserId,
            })
            if (alive.size === 1) {
              const winnerId = [...alive][0]
              const players = new Set(sessionPlayers.get(code))
              sendToAllInSession(code, 'BATTLE_WIN', { userId: winnerId })
              sessionPlayers.delete(code)
              sessionAlive.delete(code)
              sessionHealth.delete(code)
              sessionAmmo.delete(code)
              sessionStartTime.delete(code)
              await finishBattle(code, players)
            }
          }
          return
        }

        if (msg.type === 'BATTLE_NEED_AMMO') {
          try {
            let code = resolveCode()
            if (code) await ensureRegistered(authedUserId, code)
            // Only a battle the user is still playing in counts: a won battle has dropped its players.
            if (code && !isPlayer(code)) code = null
            if (!code) {
              const part = await prisma.gameParticipant.findFirst({
                where: {
                  userId: authedUserId,
                  session: { status: 'ACTIVE', type: 'BATTLE' },
                },
                include: { session: { select: { joinCode: true } } },
                orderBy: { joinedAt: 'desc' },
              })
              if (part) {
                code = part.session.joinCode
                connBattleCode = code
                await ensureRegistered(authedUserId, code)
              }
              if (!code) {
                const hosted = await prisma.gameSession.findFirst({
                  where: {
                    hostId: authedUserId,
                    status: 'ACTIVE',
                    type: 'BATTLE',
                  },
                  select: { joinCode: true },
                  orderBy: { createdAt: 'desc' },
                })
                if (hosted) {
                  code = hosted.joinCode
                  connBattleCode = code
                  await ensureRegistered(authedUserId, code)
                }
              }
            }
            if (!code || !isPlayer(code)) {
              sendToUser(authedUserId, 'BATTLE_ERROR', { message: 'Not in an active battle' })
              return
            }
            const session = await prisma.gameSession.findUnique({
              where: { joinCode: code },
              include: {
                set: {
                  select: {
                    questions: {
                      select: {
                        id: true,
                        questionText: true,
                        options: true,
                        correctAnswer: true,
                      },
                      orderBy: { orderIndex: 'asc' },
                    },
                  },
                },
              },
            })
            if (!session) {
              sendToUser(authedUserId, 'BATTLE_ERROR', { message: 'Session not found' })
              return
            }
            const questions = session.set.questions
            if (!questions.length) {
              sendToUser(authedUserId, 'BATTLE_ERROR', { message: 'No questions in this set' })
              return
            }
            const idx = Math.floor(Math.random() * questions.length)
            const q = questions[idx]!
            sendToUser(authedUserId, 'BATTLE_QUESTION', {
              questionId: q.id,
              questionText: q.questionText,
              options: q.options,
            })
          } catch {
            sendToUser(authedUserId, 'BATTLE_ERROR', { message: 'Failed to load question' })
          }
          return
        }

        if (msg.type === 'BATTLE_ANSWER') {
          const code = resolveCode()
          if (!code || !isPlayer(code)) return
          try {
            const questionId = Number(msg.questionId)
            const answer = String(msg.answer ?? '')
            const q = await prisma.question.findUnique({
              where: { id: questionId },
              select: { correctAnswer: true },
            })
            if (!q) return
            const isCorrect = q.correctAnswer === answer
            if (isCorrect) {
              const ammoMap = sessionAmmo.get(code)
              if (!ammoMap) return
              const current = ammoMap.get(authedUserId) ?? BATTLE_START_AMMO
              const newAmmo = Math.min(BATTLE_MAX_AMMO, current + BATTLE_AMMO_REWARD)
              ammoMap.set(authedUserId, newAmmo)
              sendToUser(authedUserId, 'BATTLE_AMMO', { ammo: newAmmo, correct: true })
            } else {
              sendToUser(authedUserId, 'BATTLE_AMMO', {
                ammo: sessionAmmo.get(code)?.get(authedUserId) ?? 0,
                correct: false,
              })
            }
          } catch {
            /* ignore */
          }
          return
        }
      } catch {
        // Ignore malformed messages
      }
    })

    // ── Close handler ────────────────────────────────────────────────────────
    ws.on('close', () => {
      clients.delete(ws)
      if (authedUserId !== null) {
        const set = userClients.get(authedUserId)
        set?.delete(ws)
        if (set?.size === 0) userClients.delete(authedUserId)
      }
    })
  })
}
