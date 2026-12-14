// Which background-sync failures count toward the "your school portal is down" notice.

import { Prisma } from '@prisma/client'
import { AuthenticationError, PortalUnreachableError, ScrapeError } from '../errors'
import {
  SyncDeadlineError,
  beforeDeadline,
  classifySyncFailure,
  countsAsPortalFailure,
  syncErrorCode,
} from '../syncFailure'

const axiosError = (over: { code?: string; status?: number }) =>
  Object.assign(new Error('request failed'), {
    isAxiosError: true,
    code: over.code,
    response: over.status ? { status: over.status } : undefined,
  })

describe('classifySyncFailure', () => {
  it('counts a rejected login and an unreachable portal', () => {
    expect(classifySyncFailure(new AuthenticationError('Invalid credentials'))).toBe('portal_auth')
    expect(classifySyncFailure(new PortalUnreachableError('Connection refused by HAC'))).toBe('portal_unreachable')
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN']) {
      expect(classifySyncFailure(axiosError({ code }))).toBe('portal_unreachable')
    }
    expect(classifySyncFailure(axiosError({ status: 503 }))).toBe('portal_unreachable')
    for (const t of ['portal_auth', 'portal_unreachable'] as const) expect(countsAsPortalFailure(t)).toBe(true)
  })

  it('does not count our own failures', () => {
    expect(classifySyncFailure(new SyncDeadlineError())).toBe('deadline')
    // Requests in flight while the server was frozen time out when it resumes.
    expect(classifySyncFailure(axiosError({ code: 'ECONNABORTED' }), { suspended: true })).toBe('server_suspended')
    expect(classifySyncFailure(new Prisma.PrismaClientKnownRequestError("Can't reach database server", { code: 'P1001', clientVersion: 'x' }))).toBe('database')
    expect(classifySyncFailure(new Error('Timed out fetching a new connection from the pool'))).toBe('internal')
    expect(classifySyncFailure(axiosError({ status: 404 }))).toBe('internal')
    expect(classifySyncFailure(new ScrapeError('Could not find login form'))).toBe('internal')
    for (const t of ['deadline', 'server_suspended', 'database', 'internal'] as const) {
      expect(countsAsPortalFailure(t)).toBe(false)
      expect(syncErrorCode(t)).not.toBe('UNREACHABLE')
    }
  })

  it('still counts a rejected login made while the server was frozen', () => {
    expect(classifySyncFailure(new AuthenticationError('Invalid credentials'), { suspended: true })).toBe('portal_auth')
  })
})

describe('beforeDeadline', () => {
  it('passes the result through when the work finishes in time', async () => {
    await expect(beforeDeadline(Promise.resolve(7), Date.now() + 1_000)).resolves.toBe(7)
  })

  it('rejects with SyncDeadlineError when the deadline passes first', async () => {
    await expect(beforeDeadline(new Promise(() => {}), Date.now() + 10)).rejects.toBeInstanceOf(SyncDeadlineError)
    await expect(beforeDeadline(Promise.resolve(1), Date.now() - 1)).rejects.toBeInstanceOf(SyncDeadlineError)
  })
})
