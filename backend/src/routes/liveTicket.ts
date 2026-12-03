/**
 * POST /live/ticket (the web app calls POST /api/live/ticket)
 *
 * Issues a short-lived, single-use JWT ("ticket") that the browser sends as
 * the first WebSocket message to authenticate without exposing the access
 * token over the wire.
 *
 * Security properties:
 *  - Signed with WS_TICKET_SECRET, NOT JWT_SECRET.
 *  - sub is a string (String(userId)) — verifyAccessToken requires a numeric
 *    sub, so this ticket is structurally rejected if presented as an access
 *    token to any requireAuth endpoint (no code change needed there).
 *  - pur = "ws_ticket" further differentiates it from access tokens.
 *  - 60-second expiry + jti ensures one-time use even if intercepted.
 */

import { Router, Response } from 'express'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import rateLimit from 'express-rate-limit'
import { AuthRequest } from '../middleware/auth'
import { logger } from '../common/logger'

const router = Router()

const TICKET_EXPIRY_SECONDS = 60

// ── Rate limiter — keyed on authenticated user ID ────────────────────────────
// requireAuth runs before this router (see app.ts), so req.userId is always set
// by the time keyGenerator runs.

const ticketLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => String((req as AuthRequest).userId ?? req.ip),
  message: {
    data: null,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many ticket requests, please slow down.',
    },
  },
  handler: (req, res, _next, options) => {
    logger.warn('rate_limit_hit', {
      type: 'live_ticket',
      userId: (req as AuthRequest).userId,
    })
    res.status(options.statusCode).json(options.message)
  },
})

// ── POST /ticket ──────────────────────────────────────────────────────────────

// requireAuth, requireConsent and requireActiveAccount run before this router (app.ts mount).
router.post('/ticket', ticketLimiter, (req: AuthRequest, res: Response): void => {
  res.setHeader('Cache-Control', 'no-store')

  const wsTicketSecret = process.env.WS_TICKET_SECRET
  const liveServiceUrl = process.env.LIVE_SERVICE_URL

  // 503 when the live service is not configured — the endpoint exists but the
  // feature is not available in this deployment.
  if (!wsTicketSecret || !liveServiceUrl) {
    res.status(503).json({
      data: null,
      error: {
        code: 'LIVE_NOT_CONFIGURED',
        message: 'Live features are not available',
      },
    })
    return
  }

  const userId = req.userId!

  const jti = crypto.randomBytes(16).toString('hex')
  const ticket = jwt.sign(
    {
      sub: String(userId),   // string sub — rejected by verifyAccessToken (needs numeric)
      uid: userId,           // numeric uid for the WS ticket verifier
      pur: 'ws_ticket',      // purpose claim — distinguishes from access tokens
      jti,
    },
    wsTicketSecret,
    { algorithm: 'HS256', expiresIn: TICKET_EXPIRY_SECONDS },
  )

  logger.info('live_ticket_issued', { userId })

  res.status(200).json({
    data: { ticket, expiresIn: TICKET_EXPIRY_SECONDS },
  })
})

export default router
