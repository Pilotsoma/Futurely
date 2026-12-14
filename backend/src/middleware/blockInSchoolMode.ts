import { NextFunction, Request, Response } from 'express'
import { siteModeFromHeaders } from '../lib/siteMode'

/**
 * Refuses the request when it arrived on the school site (myfuturely.app).
 *
 * The school site has no AI features: school content filters block AI
 * tools, and the school version exists to stay unblocked. Hiding the UI is
 * not enough, so every AI endpoint is mounted behind this check too.
 *
 * Mount it before authentication, so a school-site request never reaches the
 * AI code path at all. The error message deliberately avoids the word "AI".
 */
export function blockInSchoolMode(req: Request, res: Response, next: NextFunction): void {
  if (siteModeFromHeaders(req.headers) === 'school') {
    res.status(403).json({
      data: null,
      error: {
        code: 'NOT_AVAILABLE_ON_SCHOOL_SITE',
        message: 'This feature is not available on the school version of myFuturely.',
      },
    })
    return
  }
  next()
}
