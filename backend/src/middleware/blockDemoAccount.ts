import { NextFunction, Response } from 'express'
import { prisma } from '../lib/prisma'
import { AuthRequest } from './auth'

/**
 * Refuses school-portal and Canvas connections on the shared demo account.
 *
 * The demo login (backend/src/lib/demoAccount.ts) is public, so anything
 * connected to it is visible to everyone who uses it. Real student data
 * synced onto it once already (a Canvas connection with 75 assignments,
 * removed 2026-12-12), so the routes that store school or Canvas
 * credentials are closed to it. Reading the demo's sample data is unaffected.
 *
 * Apply per route, after authentication has set req.userId.
 */
export async function blockDemoAccount(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  if (req.userId === undefined) {
    next()
    return
  }
  try {
    const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { isDemoAccount: true } })
    if (user?.isDemoAccount) {
      res.status(403).json({
        data: null,
        error: {
          code: 'DEMO_ACCOUNT_READ_ONLY',
          message: "The demo account uses sample data and can't connect a school portal or Canvas. Create your own account to connect yours.",
        },
      })
      return
    }
    next()
  } catch (err) {
    next(err)
  }
}
