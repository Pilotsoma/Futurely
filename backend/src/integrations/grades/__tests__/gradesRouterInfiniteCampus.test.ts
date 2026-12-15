// Grades routes for an Infinite Campus (ClassLink SSO) session: the Grades tab
// endpoints answer in the HAC shapes, never fall through to the PowerSchool
// client, and an IC session that expires early is signed in again once.
// Prisma, the cache and every portal client are mocked; no network, no DB.

const schoolConnection = { findUnique: jest.fn(), update: jest.fn(() => Promise.resolve({})), updateMany: jest.fn(() => Promise.resolve({ count: 0 })), findFirst: jest.fn() }
const profile = { upsert: jest.fn(() => Promise.resolve({})) }
jest.mock('../../../lib/prisma', () => ({
  prisma: { user: { findUnique: async () => ({ isDemoAccount: false }) }, schoolConnection, profile },
}))
const readHacCache = jest.fn(async (_u: number, _k: string, _t: number): Promise<unknown> => null)
const writeHacCache = jest.fn(async () => undefined)
jest.mock('../../../lib/hacCache', () => ({
  readHacCache: (...a: [number, string, number]) => readHacCache(...a),
  writeHacCache: (...a: unknown[]) => writeHacCache(...(a as [])),
  HAC_CACHE_TTL_MS: { transcript: 1, schedule: 1, contactTeachers: 1 },
  CLASSWORK_TTL_MS: 1, PAST_PERIOD_TTL_MS: 1, REPORT_CARD_TTL_MS: 1, ATTENDANCE_TTL_MS: 1, PROGRESS_TTL_MS: 1,
}))
const psGrades = jest.fn()
const psTranscript = jest.fn()
jest.mock('../powerSchoolClient', () => ({ loginPowerSchool: jest.fn(), getGrades: psGrades, getTranscript: psTranscript }))
jest.mock('../hacClient', () => ({}))
jest.mock('../../../lib/auditLog', () => ({ writeAuditLog: jest.fn() }))
jest.mock('../../../lib/dobVerification', () => ({}))
jest.mock('../credentialCrypto', () => ({ encryptPassword: () => 'enc', decryptPassword: () => 'pw' }))
jest.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => p }))
jest.mock('../../../common/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const getIcClasswork = jest.fn()
const getIcSchedule = jest.fn()
const reloginInfiniteCampus = jest.fn()
jest.mock('../../infiniteCampus/icClient', () => ({
  ...jest.requireActual('../../infiniteCampus/icClient'),
  getIcClasswork: (...a: unknown[]) => getIcClasswork(...a),
  getIcSchedule: (...a: unknown[]) => getIcSchedule(...a),
  getIcContactTeachers: jest.fn(),
  reloginInfiniteCampus: (...a: unknown[]) => reloginInfiniteCampus(...a),
}))

import express from 'express'
import request from 'supertest'
import gradesRouter from '../gradesRouter'
import { saveSession, deleteSessionByUserId } from '../sessionStore'
import { IcSessionExpiredError } from '../../infiniteCampus/icClient'

const USER = 42
const IC_ORIGIN = 'https://pausdca.infinitecampus.org/'
const CLASSWORK = {
  classes: [
    { name: 'AP Biology', period: '3', teacher: 'Lee, Ana', room: 'S-12', average: '95.00', scores: [] },
    { name: 'English 11', period: '1', teacher: 'Park, Jo', room: 'E-4', average: '85.00', scores: [] },
  ],
  availablePeriods: ['Q1', 'Q2'],
  currentPeriod: 'Q2',
}

const app = express()
app.use(express.json())
app.use((req, _res, next) => { (req as unknown as { userId: number }).userId = USER; next() })
app.use('/grades', gradesRouter)

let token: string
beforeEach(() => {
  jest.clearAllMocks()
  readHacCache.mockResolvedValue(null)
  token = saveSession(USER, 'InfiniteCampus', IC_ORIGIN, '{"cookies":[]}')
})
afterEach(() => deleteSessionByUserId(USER))

describe('Infinite Campus session on the grades routes', () => {
  it('GET /classwork serves IC classwork in the HAC shape and caches it', async () => {
    getIcClasswork.mockResolvedValue(CLASSWORK)

    const res = await request(app).get('/grades/classwork')

    expect(res.status).toBe(200)
    expect(res.body.data).toEqual(CLASSWORK)
    expect(getIcClasswork).toHaveBeenCalledWith(token, undefined)
    expect(writeHacCache).toHaveBeenCalledWith(USER, 'classwork:__default__', CLASSWORK)
  })

  it('GET /classwork serves a cached IC result without category weights', async () => {
    readHacCache.mockImplementation(async (_u, key) => (key === 'classwork:Q1' ? CLASSWORK : null))

    const res = await request(app).get('/grades/classwork?period=Q1')

    expect(res.status).toBe(200)
    expect(getIcClasswork).not.toHaveBeenCalled()
  })

  it('GET /classwork answers a finished period from its saved copy without signing in to the portal', async () => {
    deleteSessionByUserId(USER)
    const q1 = { ...CLASSWORK, currentPeriod: 'Q1' }
    readHacCache.mockImplementation(async (_u, key) => (key === 'classwork:__default__' ? CLASSWORK : key === 'classwork:Q1' ? q1 : null))

    const res = await request(app).get('/grades/classwork?period=Q1')

    expect(res.status).toBe(200)
    expect(res.body.data).toEqual(q1)
    expect(getIcClasswork).not.toHaveBeenCalled()
    expect(reloginInfiniteCampus).not.toHaveBeenCalled()
    expect(schoolConnection.findUnique).not.toHaveBeenCalled()
  })

  it('GET /classwork does not answer the current period from the long-lived saved copy', async () => {
    deleteSessionByUserId(USER)
    schoolConnection.findUnique.mockResolvedValue(null)
    readHacCache.mockImplementation(async (_u, key) => (key.startsWith('classwork:') ? CLASSWORK : null))

    const res = await request(app).get('/grades/classwork?period=Q2')

    expect(schoolConnection.findUnique).toHaveBeenCalled()
    expect(res.body.data).not.toEqual(CLASSWORK)
  })

  it('signs in again once when Infinite Campus has expired the session', async () => {
    schoolConnection.findUnique.mockResolvedValue({
      userId: USER, systemType: 'InfiniteCampus', districtUrl: IC_ORIGIN, hacUsername: 'student', encryptedPassword: 'enc',
    })
    let freshToken = ''
    reloginInfiniteCampus.mockImplementation(async (_url: string, _u: string, _p: string, userId: number) => {
      freshToken = saveSession(userId, 'InfiniteCampus', IC_ORIGIN, '{"cookies":[]}')
      return freshToken
    })
    getIcClasswork
      .mockRejectedValueOnce(new IcSessionExpiredError('resources/portal/grades'))
      .mockResolvedValueOnce(CLASSWORK)

    const res = await request(app).get('/grades/classwork')

    expect(res.status).toBe(200)
    expect(reloginInfiniteCampus).toHaveBeenCalledWith(IC_ORIGIN, 'student', 'pw', USER)
    expect(getIcClasswork).toHaveBeenCalledTimes(2)
    expect(getIcClasswork.mock.calls[1][0]).toBe(freshToken)
  })

  it('does not try ClassLink again once it has refused the saved credentials', async () => {
    deleteSessionByUserId(USER)
    schoolConnection.findUnique.mockResolvedValue({
      userId: USER, systemType: 'InfiniteCampus', districtUrl: IC_ORIGIN, hacUsername: 'student',
      encryptedPassword: 'enc', syncError: 'CREDENTIALS_REJECTED', cachedSession: null,
    })

    const res = await request(app).get('/grades/classwork')

    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('NO_SCHOOL_SESSION')
    expect(reloginInfiniteCampus).not.toHaveBeenCalled()
  })

  it('GET /schedule returns IC schedule rows', async () => {
    const rows = [{ courseCode: 'B1234 - 2', courseName: 'AP Biology', period: '3', teacher: 'Lee, Ana', room: 'S-12' }]
    getIcSchedule.mockResolvedValue(rows)

    const res = await request(app).get('/grades/schedule')

    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ schedule: rows })
  })

  it('GET /gpa computes from the IC course grades, never the PowerSchool client', async () => {
    getIcClasswork.mockResolvedValue(CLASSWORK)

    const res = await request(app).get('/grades/gpa')

    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ gpa: 3.5, unweightedGpa: 3.5, courseCount: 2, systemType: 'InfiniteCampus' })
    expect(psGrades).not.toHaveBeenCalled()
  })

  it('GET /transcript says it is unsupported instead of calling PowerSchool', async () => {
    const res = await request(app).get('/grades/transcript')

    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('UNSUPPORTED')
    expect(psTranscript).not.toHaveBeenCalled()
  })

  it('GET /current answers from the classwork cache without signing in to the portal', async () => {
    deleteSessionByUserId(USER) // a cold server: no portal session in memory
    schoolConnection.findUnique.mockResolvedValue({ systemType: 'InfiniteCampus' } as never)
    readHacCache.mockImplementation(async (_u, key) => (key === 'classwork:__default__' ? CLASSWORK : null))

    const res = await request(app).get('/grades/current')

    expect(res.status).toBe(200)
    expect(res.body.data.cached).toBe(true)
    expect(res.body.data.systemType).toBe('InfiniteCampus')
    expect(res.body.data.grades.map((g: { name: string }) => g.name)).toEqual(['AP Biology', 'English 11'])
    expect(getIcClasswork).not.toHaveBeenCalled()
    expect(reloginInfiniteCampus).not.toHaveBeenCalled()
  })

  it('GET /current fetches live without a cache, and caches what it fetched', async () => {
    schoolConnection.findUnique.mockResolvedValue({ systemType: 'InfiniteCampus' } as never)
    getIcClasswork.mockResolvedValue(CLASSWORK)

    const res = await request(app).get('/grades/current')

    expect(res.status).toBe(200)
    expect(res.body.data.cached).toBeUndefined()
    expect(res.body.data.grades).toHaveLength(2)
    expect(getIcClasswork).toHaveBeenCalledWith(token)
    expect(writeHacCache).toHaveBeenCalledWith(USER, 'classwork:__default__', CLASSWORK)
  })
})
