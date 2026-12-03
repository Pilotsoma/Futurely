// Loaded here, not in app.ts: this file is the entrypoint for local dev and
// the Render deployment, both of which need a .env file read into
// process.env before app.ts's module-level env checks run. The Vercel
// deployment imports app.ts directly (see api/index.ts) and never loads this
// file, so it gets its env vars from Vercel's own injection instead.
import dotenv from 'dotenv'

dotenv.config()

import app from './app'
import { logger } from './common/logger'
import http from 'http'
import { startScheduler, enqueueJobsForToday } from './services/agent/autonomousJobScheduler.service'
import { ensureDemoAccount } from './lib/demoAccount'
import { attachLiveServer } from './lib/liveServer'

// Provision the shared demo login in the background — never block server startup.
ensureDemoAccount().catch(err => logger.error('startup_demo_account_error', { error: err instanceof Error ? err.message : String(err) }))

const PORT = Number(process.env.PORT ?? '3001')

const server = http.createServer(app)

// Attach the WebSocket server (cookie auth in dev, ticket auth in prod).
// All BATTLE_* dispatch and Origin checking live inside attachLiveServer.
attachLiveServer(server)

server.listen(PORT, '0.0.0.0', () => {
  logger.info('NextStep API started', {
    port: PORT,
    url: `http://0.0.0.0:${PORT}`,
  })

  // Start the autonomous agent scheduler. No-op if AUTONOMOUS_AGENTS_ENABLED
  // is not "true". Runs only in persistent-server deployments (Render) —
  // the setInterval would not survive Vercel invocation boundaries.
  startScheduler()

  // Enqueue today's jobs immediately on startup so users with scheduled jobs
  // don't have to wait until the next midnight/7am window.
  enqueueJobsForToday().catch(err => {
    logger.error('startup_enqueue_error', {
      error: err instanceof Error ? err.message : String(err),
    })
  })
})
