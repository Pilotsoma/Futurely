import type { Response } from 'express'

const findUnique = jest.fn()
jest.mock('../../lib/prisma', () => ({ prisma: { user: { findUnique: (...args: unknown[]) => findUnique(...args) } } }))

import { denyDemoAccount, denyDemoAccountWrites } from '../denyDemoAccount'
import type { AuthRequest } from '../auth'

function mockRes(): { status: jest.Mock; json: jest.Mock } {
  const res = { status: jest.fn(), json: jest.fn() }
  res.status.mockReturnValue(res)
  return res
}

const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

describe('denyDemoAccount', () => {
  beforeEach(() => findUnique.mockReset())

  it('blocks the shared demo account with 403 DEMO_ACCOUNT', async () => {
    findUnique.mockResolvedValueOnce({ isDemoAccount: true })
    const res = mockRes()
    const next = jest.fn()
    await denyDemoAccount({ userId: 3 } as AuthRequest, res as unknown as Response, next)
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.objectContaining({ code: 'DEMO_ACCOUNT' }) }))
  })

  it('lets a normal student through', async () => {
    findUnique.mockResolvedValueOnce({ isDemoAccount: false })
    const next = jest.fn()
    await denyDemoAccount({ userId: 4 } as AuthRequest, mockRes() as unknown as Response, next)
    expect(next).toHaveBeenCalledWith()
  })

  it('reads are never blocked by the router-level guard', async () => {
    const next = jest.fn()
    denyDemoAccountWrites({ userId: 3, method: 'GET' } as AuthRequest, mockRes() as unknown as Response, next)
    expect(next).toHaveBeenCalledWith()
    expect(findUnique).not.toHaveBeenCalled()
  })

  it('writes from the demo account are blocked by the router-level guard', async () => {
    findUnique.mockResolvedValueOnce({ isDemoAccount: true })
    const res = mockRes()
    const next = jest.fn()
    denyDemoAccountWrites({ userId: 3, method: 'POST' } as AuthRequest, res as unknown as Response, next)
    await flush()
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
  })
})
