import { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { prisma } from '../lib/prisma'

export interface AuthRequest extends Request {
  userId?: number
}

interface AccessTokenPayload {
  sub?: unknown
  /** Refresh-token row id the access token was issued with (absent on tokens minted before it existed). */
  sid?: unknown
  iat: number
  exp: number
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/**
 * True while the refresh-token session behind an access token is still live.
 * Logout, rotation and password reset revoke that row, which ends the access
 * token with it instead of leaving it usable until its 15-minute expiry.
 */
async function isSessionActive(sessionId: number, userId: number): Promise<boolean> {
  const session = await prisma.refreshToken.findUnique({
    where: { id: sessionId },
    select: { userId: true, revokedAt: true, expiresAt: true },
  })
  return !!session && session.userId === userId && !session.revokedAt && session.expiresAt > new Date()
}

function touchLastSeen(userId: number) {
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000)
  prisma.user.updateMany({
    where: { id: userId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: fiveMinAgo } }] },
    data: { lastSeenAt: new Date() },
  }).catch(() => {})
}

// Runs on ~1% of authenticated requests — deletes rows that are already invalid anyway.
function maybeCleanExpiredTokens() {
  if (Math.random() > 0.01) return
  const now = new Date()
  prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {})
  prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {})
  prisma.emailOTP.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {})
}

export type AccessTokenResult =
  | { ok: true; userId: number }
  | { ok: false; reason: 'invalid' | 'session_ended' }

/**
 * Verifies an access token and the session behind it. Shared by requireAuth
 * and the WebSocket handshake so both accept exactly the same tokens.
 * Throws only if the session lookup itself fails.
 */
export async function verifyAccessToken(rawToken: string, secret: string): Promise<AccessTokenResult> {
  let payload: AccessTokenPayload
  try {
    // algorithms whitelist explicitly rejects 'none' and prevents algorithm-confusion attacks
    payload = jwt.verify(rawToken, secret, { algorithms: ['HS256'] }) as unknown as AccessTokenPayload
  } catch {
    return { ok: false, reason: 'invalid' }
  }

  // Other JWTs are signed with the same secret (the OAuth `state` parameter, for
  // one) but carry no user. Accepting them would leave req.userId undefined, and
  // Prisma drops `undefined` filters, so a `where: { userId }` would match every row.
  if (!isPositiveInt(payload.sub)) return { ok: false, reason: 'invalid' }
  const userId = payload.sub

  // Tokens issued before `sid` existed carry none; they stay valid until they
  // expire (at most 15 minutes after this ships).
  if (payload.sid !== undefined) {
    if (!isPositiveInt(payload.sid)) return { ok: false, reason: 'invalid' }
    if (!(await isSessionActive(payload.sid, userId))) return { ok: false, reason: 'session_ended' }
  }
  return { ok: true, userId }
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  // Dev bypass already injected userId — skip JWT verification
  if (req.userId !== undefined) {
    touchLastSeen(req.userId)
    next()
    return
  }

  const secret = process.env.JWT_SECRET
  if (!secret) {
    // Fail closed — misconfigured server should not accept any tokens
    res.status(500).json({ data: null, error: { code: 'INTERNAL_ERROR', message: 'Auth not configured' } })
    return
  }

  // Accept token from Authorization header (mobile) or access_token cookie (web)
  const header = req.headers.authorization
  const rawToken = header?.startsWith('Bearer ')
    ? header.slice(7)
    : (req as Request & { cookies?: Record<string, string> }).cookies?.access_token

  if (!rawToken) {
    res.status(401).json({ data: null, error: { code: 'UNAUTHORIZED', message: 'Missing token' } })
    return
  }

  let result: AccessTokenResult
  try {
    result = await verifyAccessToken(rawToken, secret)
  } catch (err) {
    next(err)
    return
  }
  if (!result.ok) {
    res.status(401).json({
      data: null,
      error: { code: 'UNAUTHORIZED', message: result.reason === 'session_ended' ? 'Session ended' : 'Invalid token' },
    })
    return
  }

  req.userId = result.userId
  touchLastSeen(result.userId)
  maybeCleanExpiredTokens()
  next()
}
