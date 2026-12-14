import { Router, Response, NextFunction } from 'express'
import { AuthRequest } from '../../middleware/auth'
import { autoSync } from './autoSync'
import { SYNC_TRIGGERS, type SyncTrigger } from '../grades/syncFailure'
import { siteModeFromHeaders } from '../../lib/siteMode'

const router = Router()

// POST /integrations/auto-sync: start background syncs of whatever is stale (school portal,
// Canvas) and answer at once with what was started. The client calls it when the app opens and
// when it comes back into focus; it is cheap to call often (see autoSync.ts).
// Body: { trigger?: 'app_open' | 'tab_return' }, only used in the sync log line.
// On the school site (myfuturely.app) only Canvas syncs: that site has no school portal connection.
router.post('/', (req: AuthRequest, res: Response, next: NextFunction) => {
  const raw = (req.body as { trigger?: unknown } | undefined)?.trigger
  const trigger: SyncTrigger = SYNC_TRIGGERS.includes(raw as SyncTrigger) ? (raw as SyncTrigger) : 'unknown'
  const portal = siteModeFromHeaders(req.headers) !== 'school'
  autoSync(req.userId!, req.ip ?? 'unknown', trigger, { portal })
    .then(data => res.status(202).json({ data }))
    .catch(next)
})

export default router
