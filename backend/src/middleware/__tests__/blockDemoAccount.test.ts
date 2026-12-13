jest.mock('../../lib/prisma', () => ({
  prisma: { user: { findUnique: jest.fn() } },
}))

import type { NextFunction, Response } from 'express'
import { prisma } from '../../lib/prisma'
import { blockDemoAccount } from '../blockDemoAccount'
import type { AuthRequest } from '../auth'

const mockFindUnique = prisma.user.findUnique as jest.Mock

function makeRes() {
  const res = { status: jest.fn(), json: jest.fn() }
  res.status.mockReturnValue(res)
  return res as unknown as Response & { status: jest.Mock; json: jest.Mock }
}

describe('blockDemoAccount', () => {
  beforeEach(() => jest.clearAllMocks())

  it('refuses the demo account with 403 DEMO_ACCOUNT_READ_ONLY', async () => {
    mockFindUnique.mockResolvedValue({ isDemoAccount: true })
    const res = makeRes()
    const next = jest.fn() as NextFunction
    await blockDemoAccount({ userId: 26 } as AuthRequest, res, next)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: expect.objectContaining({ code: 'DEMO_ACCOUNT_READ_ONLY' }),
    }))
    expect(next).not.toHaveBeenCalled()
  })

  it('lets a real account through', async () => {
    mockFindUnique.mockResolvedValue({ isDemoAccount: false })
    const res = makeRes()
    const next = jest.fn() as NextFunction
    await blockDemoAccount({ userId: 6 } as AuthRequest, res, next)
    expect(next).toHaveBeenCalledWith()
    expect(res.status).not.toHaveBeenCalled()
  })

  it('passes a database error to the error handler instead of letting the request through', async () => {
    const err = new Error('db down')
    mockFindUnique.mockRejectedValue(err)
    const next = jest.fn() as NextFunction
    await blockDemoAccount({ userId: 26 } as AuthRequest, makeRes(), next)
    expect(next).toHaveBeenCalledWith(err)
  })
})
