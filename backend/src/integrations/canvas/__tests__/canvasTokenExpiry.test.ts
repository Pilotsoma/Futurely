/**
 * Reading a Canvas token's expiry (fetchCanvasTokenExpiry) and the wording of
 * the "expires soon" warning (expiresInText).
 */
import axios from 'axios'

jest.mock('axios', () => {
  const actual = jest.requireActual('axios')
  return { __esModule: true, ...actual, default: { ...actual.default, get: jest.fn() }, AxiosError: actual.AxiosError }
})
jest.mock('../../../lib/prisma', () => ({ prisma: {} }))
jest.mock('../../../lib/notifications', () => ({ createAndSendNotification: jest.fn() }))

import { fetchCanvasTokenExpiry } from '../canvasClient'
import { expiresInText } from '../../../services/canvasTokenExpiry.service'

const get = axios.get as unknown as jest.Mock
const TOKEN = '1234~abcdeFGHIJklmnoPQRST'

beforeEach(() => get.mockReset())

describe('fetchCanvasTokenExpiry', () => {
  it('reads expires_at using the hint after the "~"', async () => {
    get.mockResolvedValueOnce({ data: { token_hint: 'abcde', expires_at: '2027-01-10T05:00:00Z' } })
    const at = await fetchCanvasTokenExpiry('school.instructure.com', TOKEN)
    expect(at?.toISOString()).toBe('2027-01-10T05:00:00.000Z')
    expect(get.mock.calls[0][0]).toBe('https://school.instructure.com/api/v1/users/self/tokens/abcde')
  })

  it('falls back to the first 5 characters of the whole token', async () => {
    get.mockRejectedValueOnce(new Error('404'))
    get.mockResolvedValueOnce({ data: { token_hint: '1234~', expires_at: '2027-01-10T05:00:00Z' } })
    const at = await fetchCanvasTokenExpiry('school.instructure.com', TOKEN)
    expect(at).toBeInstanceOf(Date)
    expect(get.mock.calls[1][0]).toBe('https://school.instructure.com/api/v1/users/self/tokens/1234~')
  })

  it('returns null when Canvas says the token never expires', async () => {
    get.mockResolvedValueOnce({ data: { token_hint: 'abcde', expires_at: null } })
    expect(await fetchCanvasTokenExpiry('school.instructure.com', TOKEN)).toBeNull()
  })

  it('ignores an answer about a different token', async () => {
    get.mockResolvedValue({ data: { token_hint: 'zzzzz', expires_at: '2027-01-10T05:00:00Z' } })
    expect(await fetchCanvasTokenExpiry('school.instructure.com', TOKEN)).toBeUndefined()
  })

  it('returns undefined when the school blocks the lookup', async () => {
    get.mockRejectedValue(new Error('403'))
    expect(await fetchCanvasTokenExpiry('school.instructure.com', TOKEN)).toBeUndefined()
  })
})

describe('expiresInText', () => {
  const now = new Date('2026-12-14T12:00:00Z')
  const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000)
  it.each([
    [5, 'today'],
    [30, 'tomorrow'],
    [50, 'in 2 days'],
    [72, 'in 3 days'],
  ])('%i hours left reads "%s"', (h, text) => {
    expect(expiresInText(inHours(h), now)).toBe(text)
  })
})
