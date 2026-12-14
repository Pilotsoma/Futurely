// Auto-relogin must only run the HAC, PowerSchool or Infinite Campus login for rows of that type.
// A ClassLink row (districtUrl is a slug like "pausd") used to fall through to
// loginPowerSchool with the student's ClassLink password. Prisma and the portal
// clients are mocked; nothing touches the network or the database.

const schoolConnection = { findUnique: jest.fn(), update: jest.fn(() => Promise.resolve({})) }
jest.mock('../prisma', () => ({ prisma: { schoolConnection } }))
jest.mock('../../common/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const loginHAC = jest.fn()
const loginPowerSchool = jest.fn()
jest.mock('../../integrations/grades/hacClient', () => ({ loginHAC: (...a: unknown[]) => loginHAC(...a) }))
jest.mock('../../integrations/grades/powerSchoolClient', () => ({ loginPowerSchool: (...a: unknown[]) => loginPowerSchool(...a) }))
const reloginInfiniteCampus = jest.fn()
jest.mock('../../integrations/infiniteCampus/icClient', () => ({ reloginInfiniteCampus: (...a: unknown[]) => reloginInfiniteCampus(...a) }))
const decryptPassword = jest.fn(() => 'pw')
jest.mock('../../integrations/grades/credentialCrypto', () => ({ decryptPassword: () => decryptPassword() }))

import { autoReloginDetailed } from '../sessionResolver'
import { reloginSystemFor } from '../../integrations/grades/sessionStore'
import { ClasslinkLoginError } from '../../integrations/infiniteCampus/classlinkSso'

const row = (over: Record<string, unknown>) => ({
  userId: 7, hacUsername: 'student', encryptedPassword: 'enc', cachedSession: null, ...over,
})

beforeEach(() => jest.clearAllMocks())

describe('reloginSystemFor', () => {
  it.each([
    ['HAC', 'HAC'],
    ['PowerSchool', 'PowerSchool'],
    ['InfiniteCampus', 'InfiniteCampus'],
    ['CLASSLINK', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('%p -> %p', (input, expected) => {
    expect(reloginSystemFor(input as string | null | undefined)).toBe(expected)
  })
})

describe('autoReloginDetailed', () => {
  it('skips a ClassLink connection without decrypting or sending its password anywhere', async () => {
    schoolConnection.findUnique.mockResolvedValue(row({ systemType: 'CLASSLINK', districtUrl: 'pausd' }))

    const out = await autoReloginDetailed(7)

    expect(out).toEqual({ entry: null, reason: 'no_credentials' })
    expect(decryptPassword).not.toHaveBeenCalled()
    expect(loginPowerSchool).not.toHaveBeenCalled()
    expect(loginHAC).not.toHaveBeenCalled()
  })

  it('still uses the HAC login for a HAC row', async () => {
    schoolConnection.findUnique.mockResolvedValue(row({ systemType: 'HAC', districtUrl: 'https://homeaccess.katyisd.org' }))
    loginHAC.mockRejectedValue(new Error('network down'))

    const out = await autoReloginDetailed(7)

    expect(loginHAC).toHaveBeenCalledWith('https://homeaccess.katyisd.org/', 'student', 'pw', 7)
    expect(loginPowerSchool).not.toHaveBeenCalled()
    expect(out.reason).toBe('unreachable')
  })

  it('still uses the PowerSchool login for a PowerSchool row', async () => {
    schoolConnection.findUnique.mockResolvedValue(row({ systemType: 'PowerSchool', districtUrl: 'https://ps.example.edu' }))
    loginPowerSchool.mockRejectedValue(new Error('network down'))

    await autoReloginDetailed(7)

    expect(loginPowerSchool).toHaveBeenCalledWith('https://ps.example.edu/', 'student', 'pw', 7)
    expect(loginHAC).not.toHaveBeenCalled()
  })

  it('signs an Infinite Campus row in through ClassLink SSO, and nothing else', async () => {
    schoolConnection.findUnique.mockResolvedValue(row({ systemType: 'InfiniteCampus', districtUrl: 'https://pausdca.infinitecampus.org/' }))
    reloginInfiniteCampus.mockRejectedValue(new Error('network down'))

    await autoReloginDetailed(7)

    expect(reloginInfiniteCampus).toHaveBeenCalledWith('https://pausdca.infinitecampus.org/', 'student', 'pw', 7)
    expect(loginHAC).not.toHaveBeenCalled()
    expect(loginPowerSchool).not.toHaveBeenCalled()
  })

  it('reports no_credentials for an Infinite Campus row with no SSO district at its origin', async () => {
    schoolConnection.findUnique.mockResolvedValue(row({ systemType: 'InfiniteCampus', districtUrl: 'https://other.infinitecampus.org/' }))
    reloginInfiniteCampus.mockResolvedValue(null)

    expect(await autoReloginDetailed(7)).toEqual({ entry: null, reason: 'no_credentials' })
  })

  it('treats a ClassLink CAPTCHA or MFA stop as auth_failed, so background sync pauses', async () => {
    schoolConnection.findUnique.mockResolvedValue(row({ systemType: 'InfiniteCampus', districtUrl: 'https://pausdca.infinitecampus.org/' }))
    reloginInfiniteCampus.mockRejectedValue(new ClasslinkLoginError('captcha_required', 'ClassLink returned 429.1'))

    const out = await autoReloginDetailed(7)

    expect(out.reason).toBe('auth_failed')
    expect(schoolConnection.update).toHaveBeenCalledWith({
      where: { userId: 7 },
      data: { syncStatus: 'error', syncError: 'CREDENTIALS_REJECTED' },
    })
  })

  it('does not try ClassLink again once it has refused the saved credentials', async () => {
    schoolConnection.findUnique.mockResolvedValue(row({
      systemType: 'InfiniteCampus', districtUrl: 'https://pausdca.infinitecampus.org/', syncError: 'CREDENTIALS_REJECTED',
    }))

    expect(await autoReloginDetailed(7)).toEqual({ entry: null, reason: 'auth_failed' })
    expect(reloginInfiniteCampus).not.toHaveBeenCalled()
  })
})
