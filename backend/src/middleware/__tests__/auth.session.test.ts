import type { Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'

const refreshFindUnique = jest.fn()
jest.mock('../../lib/prisma', () => ({
  prisma: {
    refreshToken: {
      findUnique: (...args: unknown[]) => refreshFindUnique(...args),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    user: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    passwordResetToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    emailOTP: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
  },
}))

import { requireAuth, verifyAccessToken, type AuthRequest } from '../auth'

const SECRET = 'test-secret-for-session-checks'

function sign(payload: Record<string, unknown>): string {
  return jwt.sign(payload, SECRET, { algorithm: 'HS256', expiresIn: '15m' })
}

const future = (): Date => new Date(Date.now() + 60 * 60 * 1000)

describe('verifyAccessToken', () => {
  beforeEach(() => refreshFindUnique.mockReset())

  it('accepts a token whose session is live', async () => {
    refreshFindUnique.mockResolvedValueOnce({ userId: 7, revokedAt: null, expiresAt: future() })
    await expect(verifyAccessToken(sign({ sub: 7, sid: 41 }), SECRET)).resolves.toEqual({ ok: true, userId: 7 })
    expect(refreshFindUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 41 } }))
  })

  it('rejects a token after its session was revoked (logout)', async () => {
    refreshFindUnique.mockResolvedValueOnce({ userId: 7, revokedAt: new Date(), expiresAt: future() })
    await expect(verifyAccessToken(sign({ sub: 7, sid: 41 }), SECRET)).resolves.toEqual({ ok: false, reason: 'session_ended' })
  })

  it('rejects a token whose session row is gone', async () => {
    refreshFindUnique.mockResolvedValueOnce(null)
    await expect(verifyAccessToken(sign({ sub: 7, sid: 41 }), SECRET)).resolves.toEqual({ ok: false, reason: 'session_ended' })
  })

  it('rejects a token whose session expired', async () => {
    refreshFindUnique.mockResolvedValueOnce({ userId: 7, revokedAt: null, expiresAt: new Date(Date.now() - 1000) })
    await expect(verifyAccessToken(sign({ sub: 7, sid: 41 }), SECRET)).resolves.toEqual({ ok: false, reason: 'session_ended' })
  })

  it("rejects a token pointing at another user's session", async () => {
    refreshFindUnique.mockResolvedValueOnce({ userId: 8, revokedAt: null, expiresAt: future() })
    await expect(verifyAccessToken(sign({ sub: 7, sid: 41 }), SECRET)).resolves.toEqual({ ok: false, reason: 'session_ended' })
  })

  it('still accepts a legacy token without a session id', async () => {
    await expect(verifyAccessToken(sign({ sub: 7 }), SECRET)).resolves.toEqual({ ok: true, userId: 7 })
    expect(refreshFindUnique).not.toHaveBeenCalled()
  })

  it('rejects a same-secret JWT that carries no user (e.g. OAuth state)', async () => {
    await expect(verifyAccessToken(sign({ ts: Date.now(), intent: 'login' }), SECRET)).resolves.toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a non-integer subject or session id', async () => {
    await expect(verifyAccessToken(sign({ sub: '7' }), SECRET)).resolves.toEqual({ ok: false, reason: 'invalid' })
    await expect(verifyAccessToken(sign({ sub: 7, sid: 'x' }), SECRET)).resolves.toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a token signed with another secret', async () => {
    const forged = jwt.sign({ sub: 7 }, 'other-secret', { algorithm: 'HS256' })
    await expect(verifyAccessToken(forged, SECRET)).resolves.toEqual({ ok: false, reason: 'invalid' })
  })
})

describe('requireAuth', () => {
  const originalSecret = process.env.JWT_SECRET
  beforeAll(() => { process.env.JWT_SECRET = SECRET })
  afterAll(() => { process.env.JWT_SECRET = originalSecret })
  beforeEach(() => refreshFindUnique.mockReset())

  function mockRes(): { status: jest.Mock; json: jest.Mock } {
    const res = { status: jest.fn(), json: jest.fn() }
    res.status.mockReturnValue(res)
    return res
  }

  it('returns 401 UNAUTHORIZED for a logged-out token so clients try a refresh', async () => {
    refreshFindUnique.mockResolvedValueOnce({ userId: 7, revokedAt: new Date(), expiresAt: future() })
    const req = { headers: { authorization: `Bearer ${sign({ sub: 7, sid: 41 })}` } } as unknown as AuthRequest
    const res = mockRes()
    const next = jest.fn() as unknown as NextFunction
    await requireAuth(req, res as unknown as Response, next)
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.objectContaining({ code: 'UNAUTHORIZED' }) }))
  })

  it('sets req.userId for a live session', async () => {
    refreshFindUnique.mockResolvedValueOnce({ userId: 7, revokedAt: null, expiresAt: future() })
    const req = { headers: { authorization: `Bearer ${sign({ sub: 7, sid: 41 })}` } } as unknown as AuthRequest
    const next = jest.fn()
    await requireAuth(req, mockRes() as unknown as Response, next)
    expect(next).toHaveBeenCalledWith()
    expect(req.userId).toBe(7)
  })

  it('passes a session lookup failure to the error handler instead of hanging', async () => {
    refreshFindUnique.mockRejectedValueOnce(new Error('db down'))
    const req = { headers: { authorization: `Bearer ${sign({ sub: 7, sid: 41 })}` } } as unknown as AuthRequest
    const next = jest.fn()
    await requireAuth(req, mockRes() as unknown as Response, next)
    expect(next).toHaveBeenCalledWith(expect.any(Error))
    expect(req.userId).toBeUndefined()
  })
})
