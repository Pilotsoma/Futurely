// Loaded here (before app.ts or lib imports) so env vars are present before
// any module-level env checks run.  Mirrors the pattern used in src/index.ts.
import dotenv from 'dotenv'

dotenv.config()

import http from 'http'
import crypto from 'crypto'
import { z } from 'zod'
import { logger } from './common/logger'
import { sendToUser, broadcast, sendToSession, setLiveServiceMode } from './lib/websocket'
import { attachLiveServer } from './lib/liveServer'

// ── Startup secret validation ─────────────────────────────────────────────────

function validateStartupSecrets(): void {
  const wsTicketSecret = process.env.WS_TICKET_SECRET
  const liveInternalSecret = process.env.LIVE_INTERNAL_SECRET
  const jwtSecret = process.env.JWT_SECRET

  if (!wsTicketSecret || wsTicketSecret.length < 32) {
    console.error(
      'FATAL: WS_TICKET_SECRET is missing or shorter than 32 characters. ' +
        'Generate one with: node -e "require(\'crypto\').randomBytes(32,(e,b)=>console.log(b.toString(\'hex\')))"',
    )
    process.exit(1)
  }
  if (!liveInternalSecret || liveInternalSecret.length < 32) {
    console.error(
      'FATAL: LIVE_INTERNAL_SECRET is missing or shorter than 32 characters. ' +
        'Generate one with: node -e "require(\'crypto\').randomBytes(32,(e,b)=>console.log(b.toString(\'hex\')))"',
    )
    process.exit(1)
  }
  // Each secret guards a different door (browser tickets, the internal publish
  // endpoint, access tokens), so leaking one must not open another.
  if (wsTicketSecret === jwtSecret || liveInternalSecret === jwtSecret || wsTicketSecret === liveInternalSecret) {
    console.error(
      'FATAL: WS_TICKET_SECRET, LIVE_INTERNAL_SECRET and JWT_SECRET must all be different. ' +
        'Use a distinct random secret for each.',
    )
    process.exit(1)
  }
}

// ── /internal/publish schema ──────────────────────────────────────────────────

const PublishSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('user'),
    event: z.string().min(1).max(64),
    data: z.unknown(),
    userId: z.number().int().positive(),
  }),
  z.object({
    type: z.literal('broadcast'),
    event: z.string().min(1).max(64),
    data: z.unknown(),
  }),
  z.object({
    type: z.literal('session'),
    event: z.string().min(1).max(64),
    data: z.unknown(),
    participantIds: z.array(z.number().int().positive()).min(1).max(500),
  }),
])

type PublishBody = z.infer<typeof PublishSchema>

// ── Timing-safe secret comparison ────────────────────────────────────────────
// Hash both sides with SHA-256 before comparing so the byte-length of the
// actual secrets cannot be inferred from comparison timing (length oracle).

function secretsMatch(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest()
  const hb = crypto.createHash('sha256').update(b).digest()
  return crypto.timingSafeEqual(ha, hb)
}

// ── Body reader ───────────────────────────────────────────────────────────────

const BODY_LIMIT_BYTES = 64 * 1024 // 64 kB

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let body = ''
    let size = 0
    let tooLarge = false
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      if (tooLarge) return // keep draining so a 413 can still be sent; discard the rest
      size += Buffer.byteLength(chunk, 'utf8')
      if (size > BODY_LIMIT_BYTES) {
        tooLarge = true
        body = ''
        reject(new Error('PAYLOAD_TOO_LARGE'))
        return
      }
      body += chunk
    })
    req.on('end', () => { if (!tooLarge) resolve(body) })
    req.on('error', (err) => reject(err))
  })
}

// ── Live service factory ──────────────────────────────────────────────────────

export interface LiveService {
  server: http.Server
  start(port: number): Promise<void>
  stop(): Promise<void>
}

/**
 * Creates an http.Server that:
 *  - Responds to GET /health → 200 {"ok":true}
 *  - Handles POST /internal/publish with secret verification
 *  - Runs the WebSocket server via attachLiveServer
 *
 * Does NOT call process.exit or validate secrets — that happens only in the
 * main entrypoint guard below.  Export kept separate so tests can start the
 * service on ephemeral ports without side effects.
 */
export function createLiveService(): LiveService {
  // Mark this process as the live server so lib/websocket.ts never tries to
  // forward publish calls back to itself.
  setLiveServiceMode()

  const server = http.createServer()

  server.on('request', (req, res) => {
    // ── GET /health ──────────────────────────────────────────────────────────
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }

    // ── POST /internal/publish ───────────────────────────────────────────────
    if (req.method === 'POST' && req.url === '/internal/publish') {
      void handlePublish(req, res)
      return
    }

    res.writeHead(404)
    res.end()
  })

  attachLiveServer(server)

  return {
    server,
    start(port: number): Promise<void> {
      return new Promise<void>((resolve) => {
        server.listen(port, '0.0.0.0', resolve)
      })
    },
    stop(): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err)
          else resolve()
        })
      })
    },
  }
}

async function handlePublish(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const liveInternalSecret = process.env.LIVE_INTERNAL_SECRET ?? ''

  // ── Auth check ───────────────────────────────────────────────────────────
  const reqSecret = req.headers['x-internal-secret']
  if (
    typeof reqSecret !== 'string' ||
    !reqSecret ||
    !secretsMatch(reqSecret, liveInternalSecret)
  ) {
    res.writeHead(401, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false }))
    return
  }

  // ── Body ─────────────────────────────────────────────────────────────────
  // Reached only with the right secret, so only the trusted API can make this process read a body.
  const declared = Number(req.headers['content-length'] ?? 0)
  if (declared > BODY_LIMIT_BYTES) {
    res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' })
    res.end(JSON.stringify({ ok: false, reason: 'payload_too_large' }))
    req.resume()
    return
  }
  let raw: string
  try {
    raw = await readBody(req)
  } catch (err) {
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify({ ok: false, reason: 'payload_too_large' }))
      return
    }
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false }))
    return
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, reason: 'schema_error' }))
    return
  }

  const result = PublishSchema.safeParse(parsed)
  if (!result.success) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, reason: 'schema_error' }))
    return
  }

  const body = result.data as PublishBody

  // Log only type, event, and numeric userId/count — NEVER the data payload
  // (which may contain student information).
  if (body.type === 'user') {
    logger.info('live_publish', { type: body.type, event: body.event, userId: body.userId })
    sendToUser(body.userId, body.event, body.data)
  } else if (body.type === 'broadcast') {
    logger.info('live_publish', { type: body.type, event: body.event })
    broadcast(body.event, body.data)
  } else {
    logger.info('live_publish', {
      type: body.type,
      event: body.event,
      count: body.participantIds.length,
    })
    sendToSession(body.participantIds, body.event, body.data)
  }

  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ ok: true }))
}

// ── Main entrypoint ───────────────────────────────────────────────────────────

if (require.main === module) {
  validateStartupSecrets()

  const PORT = Number(process.env.PORT ?? '3002')
  const service = createLiveService()

  service
    .start(PORT)
    .then(() => {
      logger.info('live_server_started', { port: PORT, url: `http://0.0.0.0:${PORT}` })
    })
    .catch((err: unknown) => {
      logger.error('live_server_start_failed', {
        error: err instanceof Error ? err.message : String(err),
      })
      process.exit(1)
    })
}
