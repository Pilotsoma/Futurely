import { Router, Response, NextFunction } from 'express'
import { AuthRequest } from '../../middleware/auth'
import { autoSync } from './autoSync'

const router = Router()

// POST /integrations/auto-sync: start background syncs of whatever is stale (school portal,
// Canvas) and answer at once with what was started. The client calls it when the app opens and
// when it comes back into focus; it is cheap to call often (see autoSync.ts).
router.post('/', (req: AuthRequest, res: Response, next: NextFunction) => {
  autoSync(req.userId!, req.ip ?? 'unknown')
    .then(data => res.status(202).json({ data }))
    .catch(next)
})

export default router
