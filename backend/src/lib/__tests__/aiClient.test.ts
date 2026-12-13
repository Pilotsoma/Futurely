// jest.mock() calls are hoisted before all imports by ts-jest — the factories
// run when the mocked module is first required, which is before any test body.

jest.mock('openai', () => ({ __esModule: true, default: jest.fn() }))

jest.mock('../aiRequestContext', () => ({
  shouldSkipPrimaryModel: jest.fn().mockReturnValue(false),
  markFallbackUsed: jest.fn(),
}))

jest.mock('../../common/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}))

import OpenAI from 'openai'
import type { ChatCompletion } from 'openai/resources/chat/completions'
import { resolveTierForScore, createTieredChatCompletion, streamTieredChatCompletion, StreamPart } from '../aiClient'
import { shouldSkipPrimaryModel } from '../aiRequestContext'

const MockOpenAI = jest.mocked(OpenAI)
const mockShouldSkip = jest.mocked(shouldSkipPrimaryModel)

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFakeChatCompletion(content = 'ok'): ChatCompletion {
  return {
    id: 'test-id',
    object: 'chat.completion',
    created: 0,
    model: 'test-model',
    choices: [{
      index: 0,
      finish_reason: 'stop',
      logprobs: null,
      message: { role: 'assistant', content, refusal: null },
    }],
    usage: { prompt_tokens: 5, completion_tokens: 10, total_tokens: 15 },
  }
}

// Build a minimal OpenAI instance stub wired to the given jest.fn().
function makeClientStub(createFn: jest.Mock): OpenAI {
  return {
    chat: { completions: { create: createFn } },
  } as unknown as OpenAI
}

const BASIC_PARAMS = {
  messages: [{ role: 'user' as const, content: 'Hello' }],
  max_tokens: 100,
}

// ---------------------------------------------------------------------------
// Env helpers — restore on teardown
// ---------------------------------------------------------------------------

function setEnv(vars: Record<string, string | undefined>): () => void {
  const original: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(vars)) {
    original[k] = process.env[k]
    if (v === undefined) {
      delete process.env[k]
    } else {
      process.env[k] = v
    }
  }
  return () => {
    for (const [k, v] of Object.entries(original)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

// ---------------------------------------------------------------------------
// resolveTierForScore
// ---------------------------------------------------------------------------

describe('resolveTierForScore', () => {
  it('returns undefined when score is null (blocked/off-topic prompt)', () => {
    expect(resolveTierForScore(null)).toBeUndefined()
  })

  it("returns 'basic' for score 1 (bottom of basic band)", () => {
    expect(resolveTierForScore(1)).toBe('basic')
  })

  it("returns 'basic' for score 50 (top of basic band)", () => {
    expect(resolveTierForScore(50)).toBe('basic')
  })

  it("returns 'advanced' for score 51 (bottom of advanced band)", () => {
    expect(resolveTierForScore(51)).toBe('advanced')
  })

  it("returns 'advanced' for score 100 (top of advanced band)", () => {
    expect(resolveTierForScore(100)).toBe('advanced')
  })
})

// ---------------------------------------------------------------------------
// createTieredChatCompletion
// ---------------------------------------------------------------------------

// Mirrors the production constant so we can advance fake time past the
// cooldown window between tests, preventing any circuit opened in test N from
// bleeding into test N+1.
const CIRCUIT_COOLDOWN_MS = 3 * 60 * 1000

// A stable starting epoch (Nov 2023). Incremented by >CIRCUIT_COOLDOWN_MS
// before each test so the module-level `advancedTierCircuitOpenUntil` value
// left by a prior test is always in the past when the next test begins.
let currentTestTime = 1_700_000_000_000

describe('createTieredChatCompletion', () => {
  let restoreEnv: () => void

  beforeEach(() => {
    // Install fake timers and pin Date.now() to a value that is guaranteed to
    // be past the cooldown window set by any previous test, so module-level
    // circuit state never leaks across test boundaries (Bug 2 fix).
    jest.useFakeTimers()
    jest.setSystemTime(currentTestTime)
    currentTestTime += CIRCUIT_COOLDOWN_MS + 5_000

    jest.clearAllMocks()
    mockShouldSkip.mockReturnValue(false)
    restoreEnv = () => { /* overridden per-test below */ }
  })

  afterEach(() => {
    jest.useRealTimers()
    restoreEnv()
  })

  // (a) basic tier routes to OpenRouter with the basic model
  it('(a) basic tier calls the OpenRouter client with the basic model', async () => {
    restoreEnv = setEnv({
      OPENROUTER_API_KEY: 'or-test-key',
      AI_MODEL_BASIC: 'test/basic-model',
      NVIDIA_API_KEY: undefined,
    })

    const mockCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion())
    MockOpenAI.mockImplementation(() => makeClientStub(mockCreate))

    await createTieredChatCompletion('basic', BASIC_PARAMS)

    // Constructor must have been called with the OpenRouter baseURL and key
    expect(MockOpenAI).toHaveBeenCalledWith(expect.objectContaining({
      baseURL: 'https://openrouter.ai/api/v1',
      apiKey: 'or-test-key',
    }))

    // create() must have been called once with the configured basic model
    // (no second options arg — basic tier has no fail-fast timeout)
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'test/basic-model' }),
    )
  })

  // (b) advanced tier with NVIDIA_API_KEY set calls the NVIDIA client
  it('(b) advanced tier with NVIDIA_API_KEY set calls the NVIDIA client with NVIDIA_MODEL', async () => {
    restoreEnv = setEnv({
      NVIDIA_API_KEY: 'nvapi-test-key',
      NVIDIA_MODEL: 'nvidia/deepseek-test',
      OPENROUTER_API_KEY: 'or-test-key',
    })

    const mockCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion())
    MockOpenAI.mockImplementation(() => makeClientStub(mockCreate))

    await createTieredChatCompletion('advanced', BASIC_PARAMS)

    // At least one constructor call must have used the NVIDIA baseURL
    const nvidiaCall = MockOpenAI.mock.calls.find(
      ([opts]) => opts.baseURL === 'https://integrate.api.nvidia.com/v1'
    )
    expect(nvidiaCall).toBeDefined()
    expect(nvidiaCall?.[0]).toMatchObject({ apiKey: 'nvapi-test-key' })

    // create() called with the configured NVIDIA model
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'nvidia/deepseek-test' }),
      expect.objectContaining({ timeout: expect.any(Number) }),
    )
  })

  // (c) advanced tier with NVIDIA_API_KEY absent falls through to basic/OpenRouter
  it('(c) advanced tier with NVIDIA_API_KEY absent falls through to OpenRouter basic tier', async () => {
    restoreEnv = setEnv({
      NVIDIA_API_KEY: undefined,
      OPENROUTER_API_KEY: 'or-test-key',
      AI_MODEL_BASIC: 'test/basic-model',
    })

    const mockCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion())
    MockOpenAI.mockImplementation(() => makeClientStub(mockCreate))

    await createTieredChatCompletion('advanced', BASIC_PARAMS)

    // Must fall through to OpenRouter (no NVIDIA constructor call)
    const nvidiaCall = MockOpenAI.mock.calls.find(
      ([opts]) => opts.baseURL === 'https://integrate.api.nvidia.com/v1'
    )
    expect(nvidiaCall).toBeUndefined()

    const openRouterCall = MockOpenAI.mock.calls.find(
      ([opts]) => opts.baseURL === 'https://openrouter.ai/api/v1'
    )
    expect(openRouterCall).toBeDefined()

    // create() called once with the basic model (not NVIDIA model), no options arg
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'test/basic-model' }),
    )
  })

  // (d) The retired NVIDIA model is gone: with NVIDIA_API_KEY set but no
  //     NVIDIA_MODEL, the advanced tier must not call NVIDIA at all.
  it('(d) advanced tier with NVIDIA_API_KEY but no NVIDIA_MODEL skips NVIDIA and uses the basic tier', async () => {
    restoreEnv = setEnv({
      NVIDIA_API_KEY: 'nvapi-test-key',
      NVIDIA_MODEL: undefined,
      GEMINI_API_KEY: undefined,
      OPENROUTER_API_KEY: 'or-test-key',
      AI_MODEL_BASIC: 'test/basic-model',
    })

    const mockCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion())
    MockOpenAI.mockImplementation(() => makeClientStub(mockCreate))

    await createTieredChatCompletion('advanced', BASIC_PARAMS)

    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ model: 'test/basic-model' }))
    expect(mockCreate).not.toHaveBeenCalledWith(expect.objectContaining({ model: 'meta/llama-3.1-70b-instruct' }))
  })

  // (e) An empty answer (e.g. a reasoning model that spent its whole budget
  //     on hidden reasoning) counts as a failure, so the Gemini failsafe runs.
  it('(e) an empty basic-tier answer falls back to Gemini instead of being returned', async () => {
    restoreEnv = setEnv({
      AI_PROVIDER: undefined,
      GEMINI_API_KEY: 'gemini-test-key',
      OPENROUTER_API_KEY: 'or-test-key',
      AI_MODEL_BASIC: 'test/basic-model',
    })

    const openRouterCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion(null as unknown as string))
    const geminiCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion('gemini answer'))
    MockOpenAI.mockImplementation((opts) =>
      makeClientStub(opts?.baseURL === 'https://generativelanguage.googleapis.com/v1beta/openai/' ? geminiCreate : openRouterCreate))

    const result = await createTieredChatCompletion('basic', BASIC_PARAMS)

    expect(openRouterCreate).toHaveBeenCalledTimes(1)
    expect(geminiCreate).toHaveBeenCalledTimes(1)
    expect(result.choices[0]?.message?.content).toBe('gemini answer')
  })

  // (e2) A reply with tool calls but no text (agent mode) is not empty.
  it('(e2) a tool-call reply with no text is returned, not treated as empty', async () => {
    restoreEnv = setEnv({
      AI_PROVIDER: undefined,
      GEMINI_API_KEY: 'gemini-test-key',
      OPENROUTER_API_KEY: 'or-test-key',
      AI_MODEL_BASIC: 'test/basic-model',
    })

    const toolReply = makeFakeChatCompletion(null as unknown as string)
    toolReply.choices[0].message.tool_calls = [{ id: 't1', type: 'function', function: { name: 'x', arguments: '{}' } }]
    const openRouterCreate = jest.fn().mockResolvedValue(toolReply)
    const geminiCreate = jest.fn()
    MockOpenAI.mockImplementation((opts) =>
      makeClientStub(opts?.baseURL === 'https://generativelanguage.googleapis.com/v1beta/openai/' ? geminiCreate : openRouterCreate))

    const result = await createTieredChatCompletion('basic', BASIC_PARAMS)

    expect(geminiCreate).not.toHaveBeenCalled()
    expect(result.choices[0]?.message?.tool_calls).toHaveLength(1)
  })

  // (e3) AI_PROVIDER=gemini: an empty Gemini answer on the basic tier moves on
  //      to the basic-tier client rather than being returned.
  it('(e3) with AI_PROVIDER=gemini, an empty Gemini basic-tier answer moves on to the next provider', async () => {
    restoreEnv = setEnv({
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'gemini-test-key',
      OPENROUTER_API_KEY: 'or-test-key',
      AI_MODEL_BASIC: 'test/basic-model',
    })

    const geminiCreate = jest.fn()
      .mockResolvedValueOnce(makeFakeChatCompletion('   '))
      .mockResolvedValue(makeFakeChatCompletion('unused'))
    const openRouterCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion('openrouter answer'))
    MockOpenAI.mockImplementation((opts) =>
      makeClientStub(opts?.baseURL === 'https://generativelanguage.googleapis.com/v1beta/openai/' ? geminiCreate : openRouterCreate))

    const result = await createTieredChatCompletion('basic', BASIC_PARAMS)

    expect(openRouterCreate).toHaveBeenCalledTimes(1)
    expect(result.choices[0]?.message?.content).toBe('openrouter answer')
  })

  // (f) Regression: Gemini configured as the advanced-tier primary previously
  // had zero fallback protection — a bare, unguarded call meant any transient
  // Gemini failure threw straight through even though a working NVIDIA
  // fallback client sat right below it, unused. This surfaced in production
  // as "LLM call failed" in agent mode and occasional chat failures whenever
  // Gemini so much as hiccuped.
  it('(f) advanced tier with GEMINI_API_KEY set: a Gemini failure falls back to NVIDIA instead of throwing', async () => {
    restoreEnv = setEnv({
      GEMINI_API_KEY: 'gemini-test-key',
      NVIDIA_API_KEY: 'nvapi-test-key',
      NVIDIA_MODEL: 'meta/llama-3.1-70b-instruct',
      OPENROUTER_API_KEY: 'or-test-key',
    })

    const geminiCreate = jest.fn().mockRejectedValue(new Error('Gemini capacity exceeded'))
    const nvidiaCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion('nvidia fallback response'))

    MockOpenAI.mockImplementation((opts) => {
      if (opts?.baseURL === 'https://generativelanguage.googleapis.com/v1beta/openai/') {
        return makeClientStub(geminiCreate)
      }
      return makeClientStub(nvidiaCreate)
    })

    const result = await createTieredChatCompletion('advanced', BASIC_PARAMS)

    expect(geminiCreate).toHaveBeenCalledTimes(1)
    expect(nvidiaCreate).toHaveBeenCalled()
    expect(result.choices[0]?.message?.content).toBe('nvidia fallback response')
  })
})

// ---------------------------------------------------------------------------
// streamTieredChatCompletion (web chat streaming)
// ---------------------------------------------------------------------------

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/'

function chunk(content: string | null, finish: string | null = null) {
  return { choices: [{ index: 0, delta: content === null ? {} : { content }, finish_reason: finish }] }
}

async function* chunksOf(parts: unknown[], failAfter?: Error) {
  for (const p of parts) yield p
  if (failAfter) throw failAfter
}

async function collect(gen: AsyncGenerator<StreamPart>): Promise<StreamPart[]> {
  const out: StreamPart[] = []
  for await (const p of gen) out.push(p)
  return out
}

describe('streamTieredChatCompletion', () => {
  let restoreEnv: () => void = () => {}
  let geminiCreate: jest.Mock
  let openRouterCreate: jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    mockShouldSkip.mockReturnValue(false)
    restoreEnv = setEnv({
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'gemini-test-key',
      OPENROUTER_API_KEY: 'or-test-key',
      AI_MODEL_BASIC: 'test/basic-model',
    })
    geminiCreate = jest.fn()
    openRouterCreate = jest.fn().mockResolvedValue(makeFakeChatCompletion('fallback answer'))
    MockOpenAI.mockImplementation((opts) => makeClientStub(opts?.baseURL === GEMINI_URL ? geminiCreate : openRouterCreate))
  })

  afterEach(() => restoreEnv())

  it('streams Gemini text as it arrives, then the finish reason, with no fallback call', async () => {
    geminiCreate.mockResolvedValue(chunksOf([chunk('Hello'), chunk(' there.'), chunk(null, 'stop')]))

    const parts = await collect(streamTieredChatCompletion('basic', BASIC_PARAMS))

    expect(parts).toEqual([{ text: 'Hello' }, { text: ' there.' }, { finishReason: 'stop' }])
    expect(geminiCreate).toHaveBeenCalledTimes(1)
    expect(geminiCreate.mock.calls[0][0]).toMatchObject({ stream: true })
    expect(openRouterCreate).not.toHaveBeenCalled()
  })

  it('switches to the non-streaming chain when the Gemini stream fails before any text', async () => {
    // First call: the stream request fails. Later calls: the chain's own Gemini attempt fails too.
    geminiCreate.mockRejectedValue(new Error('Gemini capacity exceeded'))

    const parts = await collect(streamTieredChatCompletion('basic', BASIC_PARAMS))

    expect(parts).toEqual([{ text: 'fallback answer' }, { finishReason: 'stop' }])
    expect(openRouterCreate).toHaveBeenCalledTimes(1)
  })

  it('switches to the non-streaming chain when the Gemini stream ends with no text', async () => {
    geminiCreate
      .mockResolvedValueOnce(chunksOf([chunk(null), chunk('', 'stop')]))
      .mockRejectedValue(new Error('still down'))

    const parts = await collect(streamTieredChatCompletion('basic', BASIC_PARAMS))

    expect(parts).toEqual([{ text: 'fallback answer' }, { finishReason: 'stop' }])
    expect(openRouterCreate).toHaveBeenCalledTimes(1)
  })

  it('throws, with no fallback, when Gemini fails after text has started', async () => {
    geminiCreate.mockResolvedValue(chunksOf([chunk('Partial')], new Error('connection reset')))

    const seen: StreamPart[] = []
    await expect((async () => {
      for await (const p of streamTieredChatCompletion('basic', BASIC_PARAMS)) seen.push(p)
    })()).rejects.toThrow('connection reset')

    expect(seen).toEqual([{ text: 'Partial' }])
    expect(openRouterCreate).not.toHaveBeenCalled()
  })

  it('uses the non-streaming chain directly when Gemini is not first in line', async () => {
    restoreEnv()
    restoreEnv = setEnv({ AI_PROVIDER: undefined, GEMINI_API_KEY: undefined, OPENROUTER_API_KEY: 'or-test-key', AI_MODEL_BASIC: 'test/basic-model' })

    const parts = await collect(streamTieredChatCompletion('basic', BASIC_PARAMS))

    expect(parts).toEqual([{ text: 'fallback answer' }, { finishReason: 'stop' }])
    expect(geminiCreate).not.toHaveBeenCalled()
  })
})
