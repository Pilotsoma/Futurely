import { Router, Response, NextFunction } from 'express'
import { AuthRequest } from '../../middleware/auth'
import { autoSync } from './autoSync'
import { SYNC_TRIGGERS, type SyncTrigger } from '../grades/syncFailure'

const router = Router()

// POST /integrations/auto-sync: start background syncs of whatever is stale (school portal,
// Canvas) and answer at once with what was started. The client calls it when the app opens and
// when it comes back into focus; it is cheap to call often (see autoSync.ts).
// Body: { trigger?: 'app_open' | 'tab_return' }, only used in the sync log line.
router.post('/', (req: AuthRequest, res: Response, next: NextFunction) => {
  const raw = (req.body as { trigger?: unknown } | undefined)?.trigger
  const trigger: SyncTrigger = SYNC_TRIGGERS.includes(raw as SyncTrigger) ? (raw as SyncTrigger) : 'unknown'
  autoSync(req.userId!, req.ip ?? 'unknown', trigger)
    .then(data => res.status(202).json({ data }))
    .catch(next)
})

export default router
