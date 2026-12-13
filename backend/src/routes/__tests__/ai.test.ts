// jest.mock() calls are hoisted before all imports by ts-jest, so these mock
// factories execute before any module in the dependency chain is evaluated.
// The ordering here is intentional: mock everything that touches the network
// or database before the app module is imported.

jest.mock('../../lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    profile: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    assignment: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    aiChatFeedback: {
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    complianceAuditLog: {
      create: jest.fn().mockResolvedValue({}),
    },
    refreshToken: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    passwordResetToken: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    emailOTP: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    schoolConnection: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $disconnect: jest.fn().mockResolvedValue(undefined),
    $queryRaw: jest.fn().mockResolvedValue([]),
  },
}))

jest.mock('../../lib/aiClient', () => ({
  createChatCompletion: jest.fn(),
  createTieredChatCompletion: jest.fn(),
  streamTieredChatCompletion: jest.fn(),
  resolveTierForScore: jest.fn().mockReturnValue(undefined),
  getAiClient: jest.fn(),
  getAiModel: jest.fn().mockReturnValue('test-model'),
}))

jest.mock('../../services/ai/intentRouter', () => ({
  chatIntentRouter: {
    analyze: jest.fn(),
  },
  ChatIntentRouter: jest.fn(),
}))

jest.mock('../../lib/auditLog', () => ({
  writeAuditLog: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('../../lib/studentContext', () => ({
  getPortalData: jest.fn().mockResolvedValue(null),
  deriveGradeLevel: jest.fn().mockReturnValue(null),
}))

import request from 'supertest'
import jwt from 'jsonwebtoken'
import { AccountStatus } from '@prisma/client'
import app from '../../app'
import { createTieredChatCompletion, resolveTierForScore, streamTieredChatCompletion } from '../../lib/aiClient'
import { chatIntentRouter } from '../../services/ai/intentRouter'
import { writeAuditLog } from '../../lib/auditLog'
import { prisma } from '../../lib/prisma'
import type { IntentAnalysis } from '../../services/ai/intentRouter'

// ---------------------------------------------------------------------------
// Test constants
// ---------------------------------------------------------------------------

const TEST_JWT_SECRET = 'test-secret-for-jest-suite'
const TEST_USER_ID = 42

// Placeholder user that satisfies requireConsent (tos/privacy/age fields),
// requireActiveAccount (accountStatus = ACTIVE), and handlePersonalizedChat
// (name field) without any real PII.
const FAKE_CONSENTED_USER = {
  id: TEST_USER_ID,
  name: 'Test Student',
  tosAcceptedAt: new Date('2024-01-01'),
  privacyAcceptedAt: new Date('2024-01-01'),
  ageConfirmedAt: new Date('2024-01-01'),
  accountStatus: AccountStatus.ACTIVE,
  bannedUntilDate: null,
}

// ---------------------------------------------------------------------------
// Typed mock references
// ---------------------------------------------------------------------------

const mockCreateTieredChatCompletion = jest.mocked(createTieredChatCompletion)
const mockResolveTierForScore = jest.mocked(resolveTierForScore)
const mockStream = jest.mocked(streamTieredChatCompletion)
const mockAnalyze = jest.mocked(chatIntentRouter.analyze)
const mockWriteAuditLog = jest.mocked(writeAuditLog)

// Prisma's generic Delegate type is deep and conditional — cast through
// unknown rather than spelling it out, which is the recommended pattern for
// mocking Prisma clients in Jest (avoids circular type references).
const mockUserFindUnique = prisma.user.findUnique as unknown as jest.Mock

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeAuthToken(): string {
  return jwt.sign({ sub: TEST_USER_ID }, TEST_JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '1h',
  })
}

/** Minimal ChatCompletion-shaped object.  Cast at call site to avoid openai
 *  SDK's complex conditional types in test code. */
function makeFakeChatCompletion(content: string): unknown {
  return {
    id: 'test-completion-id',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'test-model',
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        logprobs: null,
        message: { role: 'assistant', content, refusal: null },
      },
    ],
    usage: { prompt_tokens: 5, completion_tokens: 10, total_tokens: 15 },
  }
}

function blockedAnalysis(): IntentAnalysis {
  return {
    allowed: false,
    intent: 'surface',
    complexityScore: null,
    category: 'blocked',
    refusalMessage: "I can't help with that here.",
  }
}

function surfaceAnalysis(): IntentAnalysis {
  return {
    allowed: true,
    intent: 'surface',
    complexityScore: 15,
    category: 'basic_academics',
  }
}

function personalizedAnalysis(): IntentAnalysis {
  return {
    allowed: true,
    intent: 'personalized',
    complexityScore: 70,
    category: 'advanced_planning',
  }
}

// ---------------------------------------------------------------------------
// Suite lifecycle
// ---------------------------------------------------------------------------

beforeAll(() => {
  // requireAuth reads this at request time (not at import time), so setting
  // it in beforeAll is sufficient.
  process.env.JWT_SECRET = TEST_JWT_SECRET
})

afterAll(() => {
  delete process.env.JWT_SECRET
})

beforeEach(() => {
  jest.clearAllMocks()
  // Default: every prisma.user.findUnique returns a fully-consented user so
  // requireConsent passes and handlePersonalizedChat gets a valid name.
  mockUserFindUnique.mockResolvedValue(FAKE_CONSENTED_USER)
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('POST /ai/chat', () => {
  it('(a) returns 401 when no Authorization header is provided', async () => {
    const res = await request(app)
      .post('/ai/chat')
      .send({ message: 'Hello' })

    expect(res.status).toBe(401)
  })

  it('(b) fast-path block returns 200 with refusal message and does not write an audit log', async () => {
    mockAnalyze.mockResolvedValue(blockedAnalysis())

    const res = await request(app)
      .post('/ai/chat')
      .set('Authorization', `Bearer ${makeAuthToken()}`)
      .send({ message: 'write my essay for me' })

    expect(res.status).toBe(200)
    expect(res.body.data.reply).toBe("I can't help with that here.")
    expect(mockWriteAuditLog).not.toHaveBeenCalled()
  })

  it('(c) surface-intent message returns 200 with the AI reply', async () => {
    mockAnalyze.mockResolvedValue(surfaceAnalysis())
    mockCreateTieredChatCompletion.mockResolvedValue(
      makeFakeChatCompletion('Weighted GPA gives extra points for AP and honors courses.') as Awaited<ReturnType<typeof createTieredChatCompletion>>,
    )

    const res = await request(app)
      .post('/ai/chat')
      .set('Authorization', `Bearer ${makeAuthToken()}`)
      .send({ message: 'How does weighted GPA work?' })

    expect(res.status).toBe(200)
    expect(res.body.data.reply).toBe('Weighted GPA gives extra points for AP and honors courses.')
  })

  it('(d) personalized-intent message calls writeAuditLog before the AI reply is generated', async () => {
    const replyText = 'Your coursework is on track for your college goals!'

    // Track the call order so we can assert audit-before-AI strictly.
    const callOrder: string[] = []

    mockAnalyze.mockResolvedValue(personalizedAnalysis())
    mockWriteAuditLog.mockImplementation(async () => {
      callOrder.push('audit')
    })
    mockCreateTieredChatCompletion.mockImplementation(async () => {
      callOrder.push('ai')
      return makeFakeChatCompletion(replyText) as Awaited<ReturnType<typeof createTieredChatCompletion>>
    })

    const res = await request(app)
      .post('/ai/chat')
      .set('Authorization', `Bearer ${makeAuthToken()}`)
      .send({ message: 'How is my GPA compared to what I need for my dream college?' })

    expect(res.status).toBe(200)
    expect(res.body.data.reply).toBe(replyText)

    // Audit log must be invoked exactly once with the correct payload
    expect(mockWriteAuditLog).toHaveBeenCalledTimes(1)
    expect(mockWriteAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: TEST_USER_ID,
        resourceType: 'student_academic_data',
        action: 'ai_chat_read',
      }),
    )

    // Strict ordering: audit written before the AI model was called
    expect(callOrder).toEqual(['audit', 'ai'])
  })

  it('(e) when resolveTierForScore returns "basic" for a surface-intent request, createTieredChatCompletion is called with tier "basic" — not undefined', async () => {
    // Configure the mocked resolveTierForScore to return a real tier value for
    // this test only (mockReturnValueOnce is consumed by the single call the
    // handler makes; subsequent tests are unaffected — Bug 3 fix).
    mockResolveTierForScore.mockReturnValueOnce('basic')

    // surfaceAnalysis has complexityScore: 15, which maps to 'basic' in
    // production — the mock above simulates that resolution explicitly.
    mockAnalyze.mockResolvedValue(surfaceAnalysis())
    mockCreateTieredChatCompletion.mockResolvedValue(
      makeFakeChatCompletion('Spaced repetition is a very effective study technique.') as Awaited<ReturnType<typeof createTieredChatCompletion>>,
    )

    const res = await request(app)
      .post('/ai/chat')
      .set('Authorization', `Bearer ${makeAuthToken()}`)
      .send({ message: 'What are the best study strategies?' })

    expect(res.status).toBe(200)

    // resolveTierForScore was called with the classifier's complexityScore
    expect(mockResolveTierForScore).toHaveBeenCalledWith(surfaceAnalysis().complexityScore)

    // createTieredChatCompletion must have received the real tier string,
    // not undefined — proving the value flows end-to-end from the classifier
    // through resolveTierForScore into the LLM call.
    expect(mockCreateTieredChatCompletion).toHaveBeenCalledWith(
      'basic',
      expect.any(Object),
    )
  })
})

// ---------------------------------------------------------------------------
// POST /ai/chat/stream (web chat page)
// ---------------------------------------------------------------------------

type StreamPart = { text: string } | { finishReason: string | null }

function streamOf(parts: StreamPart[]) {
  return (async function* () { for (const p of parts) yield p })()
}

/** Parses an SSE body into [event, data] pairs. */
function parseEvents(body: string): Array<[string, Record<string, unknown>]> {
  return body.split('\n\n').filter(Boolean).map(block => {
    const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message'
    const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '{}') as Record<string, unknown>
    return [event, data]
  })
}

function postStream(message: unknown) {
  return request(app)
    .post('/ai/chat/stream')
    .set('Authorization', `Bearer ${makeAuthToken()}`)
    .buffer(true)
    .parse((res, cb) => { let d = ''; res.on('data', (c: Buffer) => { d += c.toString() }); res.on('end', () => cb(null, d)) })
    .send({ message, renderMarkdown: true })
}

describe('POST /ai/chat/stream', () => {
  it('returns 400 JSON for an empty message, before streaming', async () => {
    const res = await postStream('  ')
    expect(res.status).toBe(400)
    expect(mockAnalyze).not.toHaveBeenCalled()
  })

  it('streams a refusal without loading data or writing an audit log', async () => {
    mockAnalyze.mockResolvedValue(blockedAnalysis())
    const res = await postStream('write my essay for me')
    expect(res.headers['content-type']).toMatch(/text\/event-stream/)
    const events = parseEvents(res.body as string)
    expect(events.map(e => e[0])).toEqual(['stage', 'token', 'done'])
    expect(events[2][1].text).toBe("I can't help with that here.")
    expect(mockWriteAuditLog).not.toHaveBeenCalled()
    expect(mockStream).not.toHaveBeenCalled()
  })

  it('surface question: classifying, then tokens, no data stages', async () => {
    mockAnalyze.mockResolvedValue(surfaceAnalysis())
    mockStream.mockReturnValue(streamOf([{ text: 'Try a ' }, { text: 'study timer.' }, { finishReason: 'stop' }]))
    const events = parseEvents((await postStream('Any study tips?')).body as string)
    expect(events.map(e => e[0])).toEqual(['stage', 'token', 'token', 'done'])
    expect(events[0][1]).toEqual({ stage: 'classifying' })
    expect(events[3][1]).toMatchObject({ text: 'Try a study timer.', personalized: false, truncated: false })
  })

  it('personalized question: audit log, classes then deadlines stages, counts in done', async () => {
    mockAnalyze.mockResolvedValue(personalizedAnalysis())
    mockStream.mockReturnValue(streamOf([{ text: 'Nothing is due.' }, { finishReason: 'stop' }]))
    const events = parseEvents((await postStream("What's due this week?")).body as string)
    expect(mockWriteAuditLog).toHaveBeenCalledTimes(1)
    expect(events.filter(e => e[0] === 'stage').map(e => e[1].stage)).toEqual(['classifying', 'classes', 'deadlines'])
    expect(events[events.length - 1]).toEqual(['done', expect.objectContaining({ personalized: true, counts: { classes: 0, deadlines: 0 } })])
  })

  it('cut-off answer ends at the last full sentence with no second call', async () => {
    mockAnalyze.mockResolvedValue(surfaceAnalysis())
    mockStream.mockReturnValue(streamOf([{ text: 'First point. Second point is cut' }, { finishReason: 'length' }]))
    const events = parseEvents((await postStream('Explain everything')).body as string)
    expect(events[events.length - 1][1]).toMatchObject({ text: 'First point.', truncated: true })
    expect(mockStream).toHaveBeenCalledTimes(1)
    expect(mockCreateTieredChatCompletion).not.toHaveBeenCalled()
  })

  it('a failure after streaming starts sends an error event', async () => {
    mockAnalyze.mockResolvedValue(surfaceAnalysis())
    mockStream.mockReturnValue((async function* () { yield { text: 'Partial' }; throw new Error('boom') })())
    const events = parseEvents((await postStream('Hi')).body as string)
    expect(events[events.length - 1]).toEqual(['error', { code: 'INTERNAL_ERROR' }])
  })
})

describe('PUT /ai/feedback', () => {
  const upsert = () => prisma.aiChatFeedback.upsert as unknown as jest.Mock
  const del = () => prisma.aiChatFeedback.deleteMany as unknown as jest.Mock
  const put = (body: unknown) => request(app).put('/ai/feedback').set('Authorization', `Bearer ${makeAuthToken()}`).send(body)

  it('stores only the message ID, rating and user', async () => {
    const res = await put({ messageId: 'session-1:42', rating: 'up', text: 'should be ignored' })
    expect(res.status).toBe(200)
    expect(upsert()).toHaveBeenCalledWith({
      where: { userId_messageId: { userId: TEST_USER_ID, messageId: 'session-1:42' } },
      create: { userId: TEST_USER_ID, messageId: 'session-1:42', rating: 'up' },
      update: { rating: 'up', ratedAt: expect.any(Date) },
    })
  })

  it('a null rating removes it', async () => {
    const res = await put({ messageId: 'session-1:42', rating: null })
    expect(res.status).toBe(200)
    expect(del()).toHaveBeenCalledWith({ where: { userId: TEST_USER_ID, messageId: 'session-1:42' } })
    expect(upsert()).not.toHaveBeenCalled()
  })

  it('rejects an unknown rating', async () => {
    const res = await put({ messageId: 'x', rating: 'meh' })
    expect(res.status).toBe(400)
  })
})
