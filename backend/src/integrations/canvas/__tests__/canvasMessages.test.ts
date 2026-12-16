// New Canvas Inbox messages become bell notifications with sender and subject
// only, never twice for the same message. Prisma and the notifier are mocked.

type Earlier = { postId: number | null; preview: string | null; createdAt: Date }
const findMany = jest.fn(async (): Promise<Earlier[]> => [])
jest.mock('../../../lib/prisma', () => ({ prisma: { notification: { findMany: () => findMany() } } }))
const createAndSendNotification = jest.fn(async (_input: unknown) => true)
jest.mock('../../../lib/notifications', () => ({ createAndSendNotification: (i: unknown) => createAndSendNotification(i) }))
jest.mock('../../../common/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

import { notifyNewMessages, senderOf } from '../canvasMessages'

const USER = 7
const SELF = '900'
const SINCE = new Date('2026-12-14T12:00:00Z')
const me = { id: 900, name: 'Sam Student' }
const rivera = { id: 11, name: 'Maria Rivera' }
const conv = (id: number, subject: string | null, at: string, others = [rivera]) =>
  ({ id, subject, last_message_at: at, audience: others.map(p => p.id), participants: [me, ...others] })

beforeEach(() => { jest.clearAllMocks(); findMany.mockResolvedValue([]) })

describe('senderOf', () => {
  it('names the other person, never the student', () => {
    expect(senderOf(conv(1, 'x', '2026-12-14T13:00:00Z'), SELF)).toBe('Maria Rivera')
  })
  it('summarises a group message', () => {
    const c = conv(1, 'x', '2026-12-14T13:00:00Z', [rivera, { id: 12, name: 'Ken Lee' }, { id: 13, name: 'Ana Park' }])
    expect(senderOf(c, SELF)).toBe('Maria Rivera and 2 others')
  })
  it('falls back to the participants when there is no audience', () => {
    expect(senderOf({ id: 1, subject: 'x', last_message_at: null, participants: [me, rivera] }, SELF)).toBe('Maria Rivera')
  })
})

describe('notifyNewMessages', () => {
  it('sends sender and subject for each new message, with the conversation id', async () => {
    const sent = await notifyNewMessages(USER, [
      conv(5, 'Missing lab report', '2026-12-14T15:00:00Z'),
      conv(6, '', '2026-12-14T13:00:00Z'),
      conv(7, 'Before the last sync', '2026-12-14T11:00:00Z'),
    ], SELF, SINCE)
    expect(sent).toBe(2)
    expect(createAndSendNotification.mock.calls.map(c => c[0])).toEqual([
      { userId: USER, fromUserId: USER, type: 'CANVAS_MESSAGE', preview: 'Maria Rivera: New message', postId: 6 },
      { userId: USER, fromUserId: USER, type: 'CANVAS_MESSAGE', preview: 'Maria Rivera: Missing lab report', postId: 5 },
    ])
  })

  it('does not notify the same message twice', async () => {
    findMany.mockResolvedValue([{ postId: 5, preview: 'Maria Rivera: Missing lab report', createdAt: new Date('2026-12-14T15:01:00Z') }])
    const sent = await notifyNewMessages(USER, [conv(5, 'Missing lab report', '2026-12-14T15:00:00Z')], SELF, SINCE)
    expect(sent).toBe(0)
    expect(createAndSendNotification).not.toHaveBeenCalled()
  })

  it('notifies a new reply in a conversation notified before', async () => {
    findMany.mockResolvedValue([{ postId: 5, preview: 'Maria Rivera: Missing lab report', createdAt: new Date('2026-12-14T13:00:00Z') }])
    const sent = await notifyNewMessages(USER, [conv(5, 'Missing lab report', '2026-12-14T15:00:00Z')], SELF, SINCE)
    expect(sent).toBe(1)
  })

  it('sends one summary when many arrive at once', async () => {
    const many = Array.from({ length: 7 }, (_, i) => conv(i + 1, `Note ${i}`, `2026-12-14T${13 + i}:30:00Z`))
    const sent = await notifyNewMessages(USER, many, SELF, SINCE)
    expect(sent).toBe(1)
    expect(createAndSendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'CANVAS_MESSAGE', preview: '7 new Canvas messages' }))
  })
})
