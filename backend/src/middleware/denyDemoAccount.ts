import type { NextFunction, Response } from 'express'
import { prisma } from '../lib/prisma'
import type { AuthRequest } from './auth'

export const DEMO_ACCOUNT_SOCIAL_MESSAGE =
  "The shared demo account can't post, trade, or play with other students. Create your own free account to do that."

/**
 * The demo login is public (anyone can sign in as it), so nothing it does may
 * reach other students: no posts, comments, likes, follows, listings, trades,
 * coin transfers or multiplayer games. Single-player features stay open so the
 * product remains explorable.
 */
export async function denyDemoAccount(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const userId = req.userId
  if (!userId) {
    next()
    return
  }
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { isDemoAccount: true } })
    if (user?.isDemoAccount) {
      res.status(403).json({ data: null, error: { code: 'DEMO_ACCOUNT', message: DEMO_ACCOUNT_SOCIAL_MESSAGE } })
      return
    }
    next()
  } catch (err) {
    next(err)
  }
}

/** Router-level variant: lets reads through and applies denyDemoAccount to every write. */
export function denyDemoAccountWrites(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next()
    return
  }
  void denyDemoAccount(req, res, next)
}
