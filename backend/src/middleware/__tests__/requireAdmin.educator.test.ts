import type { Response, NextFunction } from 'express'
import type { AuthRequest } from '../auth'

const findUnique = jest.fn()
jest.mock('../../lib/prisma', () => ({ prisma: { user: { findUnique: (...args: unknown[]) => findUnique(...args) } } }))

import { requireCounselor, requireEducator, requireTeacher } from '../requireAdmin'

interface MockResponse {
  status: jest.Mock
  json: jest.Mock
}

function mockRes(): MockResponse {
  const res: MockResponse = { status: jest.fn(), json: jest.fn() }
  res.status.mockReturnValue(res)
  return res
}

async function run(
  guard: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>,
  user: { role: string; educatorRoleRequest: { status: string } | null } | null,
): Promise<{ next: jest.Mock; res: MockResponse }> {
  findUnique.mockResolvedValueOnce(user)
  const res = mockRes()
  const next = jest.fn()
  await guard({ userId: 7 } as AuthRequest, res as unknown as Response, next)
  return { next, res }
}

describe('educator guards require an approved role request', () => {
  beforeEach(() => findUnique.mockReset())

  it('blocks a self-registered counselor whose request is still pending', async () => {
    const { next, res } = await run(requireCounselor, { role: 'COUNSELOR', educatorRoleRequest: { status: 'PENDING' } })
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it('blocks a teacher with no role request at all', async () => {
    const { next, res } = await run(requireTeacher, { role: 'TEACHER', educatorRoleRequest: null })
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it('blocks an approved teacher from counselor routes', async () => {
    const { next, res } = await run(requireCounselor, { role: 'TEACHER', educatorRoleRequest: { status: 'APPROVED' } })
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it.each([
    ['requireTeacher', requireTeacher, 'TEACHER'],
    ['requireCounselor', requireCounselor, 'COUNSELOR'],
    ['requireEducator', requireEducator, 'TEACHER'],
    ['requireEducator', requireEducator, 'COUNSELOR'],
  ])('%s lets an approved %s through', async (_name, guard, role) => {
    const { next, res } = await run(guard, { role, educatorRoleRequest: { status: 'APPROVED' } })
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.status).not.toHaveBeenCalled()
  })

  it('blocks unknown users', async () => {
    const { next, res } = await run(requireEducator, null)
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
  })
})
