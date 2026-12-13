import OpenAI from 'openai'
import type { ChatCompletion, ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions'
import { logger } from '../common/logger'

// Provider-agnostic LLM client. Switch providers for local testing via
// AI_PROVIDER=openrouter|nvidia|gemini — defaults to openrouter (production).
interface ProviderConfig {
  baseURL: string
  apiKeyEnv: string
  modelEnv: string
  defaultModel: string
}

const PROVIDERS: Record<'openrouter' | 'nvidia' | 'gemini', ProviderConfig> = {
  openrouter: {
    baseURL: 'https://openrouter.ai/api/v1',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    modelEnv: 'AI_MODEL',
    defaultModel: 'openrouter/free',
  },
  nvidia: {
    baseURL: 'https://integrate.api.nvidia.com/v1',
    apiKeyEnv: 'NVIDIA_API_KEY',
    modelEnv: 'NVIDIA_MODEL',
    // No built-in model: NVIDIA retires NIM models without notice (the old
    // default, meta/llama-3.1-70b-instruct, now returns 410 Gone). Set
    // NVIDIA_MODEL explicitly to use this provider.
    defaultModel: '',
  },
  gemini: {
    // Google AI Studio exposes an OpenAI-compatible endpoint, so it drops
    // into the same OpenAI SDK client as the other providers.
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiKeyEnv: 'GEMINI_API_KEY',
    modelEnv: 'GEMINI_MODEL',
    defaultModel: 'gemini-2.5-flash',
  },
}

function activeProvider(): ProviderConfig {
  const raw = process.env.AI_PROVIDER
  const name = raw === 'nvidia' || raw === 'gemini' ? raw : 'openrouter'
  return PROVIDERS[name]
}

export function getAiClient(): OpenAI {
  const provider = activeProvider()
  const apiKey = process.env[provider.apiKeyEnv]
  if (!apiKey) {
    throw new Error(`${provider.apiKeyEnv} is not set — cannot call the LLM`)
  }
  // Without a timeout the SDK defaults to 10 minutes — a slow/degraded provider
  // would hang the request well past any client-side fetch timeout, surfacing
  // as an aborted/reset connection instead of a clean error. maxRetries: 0 keeps
  // the worst case at one timeout window, not a multiple of it.
  return new OpenAI({ apiKey, baseURL: provider.baseURL, timeout: 30000, maxRetries: 0 })
}

export function getAiModel(): string {
  const provider = activeProvider()
  const model = process.env[provider.modelEnv] ?? provider.defaultModel
  if (!model) throw new Error(`${provider.modelEnv} is not set — cannot call the LLM`)
  return model
}

// ── Tier type ──────────────────────────────────────────────────────────────
//
// 'basic'    → score 1-50  (HS-level questions, always routed to OpenRouter)
// 'advanced' → score 51-100 (college/complex questions, routed to NVIDIA NIM)
export type ChatTier = 'basic' | 'advanced'

/**
 * Resolves a chat tier from the complexity score returned by the intent
 * classifier.
 *
 * 1–50  → 'basic'    (basic HS-level questions, OpenRouter)
 * 51–100 → 'advanced' (complex / college-level questions, NVIDIA NIM)
 * null  → undefined   (prompt was off-topic or blocked)
 */
export function resolveTierForScore(score: number | null): ChatTier | undefined {
  if (score === null) return undefined
  if (score >= 1 && score <= 50) return 'basic'
  if (score >= 51 && score <= 100) return 'advanced'
  return undefined
}

// ── Tier-specific clients and models ──────────────────────────────────────

function getBasicTierClient(): OpenAI {
  const apiKey = process.env.OPENROUTER_API_KEY
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not set — cannot call the basic tier LLM')
  }
  return new OpenAI({ apiKey, baseURL: PROVIDERS.openrouter.baseURL, timeout: 30000, maxRetries: 0 })
}

function getAdvancedTierClient(): OpenAI | null {
  const apiKey = process.env.NVIDIA_API_KEY
  if (!apiKey) return null
  return new OpenAI({ apiKey, baseURL: PROVIDERS.nvidia.baseURL, timeout: 30000, maxRetries: 0 })
}

function getBasicTierModel(): string {
  return process.env.AI_MODEL_BASIC ?? process.env.AI_MODEL ?? PROVIDERS.openrouter.defaultModel
}

function getAdvancedTierModel(): string {
  return process.env.NVIDIA_MODEL ?? PROVIDERS.nvidia.defaultModel
}

function getGeminiClient(): OpenAI | null {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) return null
  return new OpenAI({ apiKey, baseURL: PROVIDERS.gemini.baseURL, timeout: 30000, maxRetries: 0 })
}

function getGeminiModel(): string {
  return process.env.GEMINI_MODEL ?? PROVIDERS.gemini.defaultModel
}

// ── Empty answers count as failures ─────────────────────────────────────────
//
// A provider can "succeed" with nothing in it: OpenRouter's free auto-router
// sometimes lands on a reasoning model that spends the whole max_tokens budget
// on hidden reasoning and returns content: null. Treat that like an error, so
// the next provider in the chain answers instead of the caller showing
// "Sorry, I could not generate a response". A reply that carries tool calls
// (agent mode) is not empty even when it has no text.
export class EmptyCompletionError extends Error {
  constructor(model: string | undefined) {
    super(`Model ${model ?? 'unknown'} returned an empty response`)
    this.name = 'EmptyCompletionError'
  }
}

function requireContent(completion: ChatCompletion): ChatCompletion {
  const message = completion.choices?.[0]?.message
  const hasText = typeof message?.content === 'string' && message.content.trim().length > 0
  const hasToolCalls = Array.isArray(message?.tool_calls) && message.tool_calls.length > 0
  if (!hasText && !hasToolCalls) throw new EmptyCompletionError(completion.model)
  return completion
}

function errorType(err: unknown): string {
  return err instanceof Error ? err.constructor.name : 'UnknownError'
}

// Last-resort failsafe shared by every AI feature (chat, roadmap insights,
// college insights, parent AI, GPA check-in, the agent orchestrator — they
// all funnel through this file). If whatever provider/tier a call was
// configured for fails outright (bad key, dead model, outage) or answers with
// nothing, and a Gemini key is present, retry once against Gemini rather than
// surfacing a 500 to the feature. If GEMINI_API_KEY is unset this is a no-op
// passthrough. Gemini's own answer is returned as it is: there is nothing
// left to fall back to.
async function withGeminiFailsafe(
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'>,
  attempt: () => Promise<ChatCompletion>
): Promise<ChatCompletion> {
  try {
    return requireContent(await attempt())
  } catch (err) {
    const geminiClient = getGeminiClient()
    if (!geminiClient) throw err
    logger.warn('AI call failed on all configured providers, falling back to Gemini failsafe', {
      errorType: errorType(err),
    })
    return await geminiClient.chat.completions.create({ ...params, model: getGeminiModel() })
  }
}

// NVIDIA is only used when both NVIDIA_API_KEY and NVIDIA_MODEL are set.
// There is deliberately no built-in NVIDIA model any more: the old default
// and same-provider retry target, meta/llama-3.1-70b-instruct, was retired by
// NVIDIA (410 Gone), and retrying into it turned every transient Gemini
// hiccup into a 500.
//
// The primary attempt still gets a shorter timeout than the client default,
// so a hung NVIDIA call reaches the Gemini failsafe sooner.
const PRIMARY_FAIL_FAST_TIMEOUT_MS = 18000

/**
 * Drop-in replacement for `getAiClient().chat.completions.create({ model: getAiModel(), ... })`.
 * Calls the configured provider (AI_PROVIDER) and, on an error or an empty
 * answer, falls back once to Gemini when GEMINI_API_KEY is set.
 *
 * `retryOnFailure` is kept for call-site compatibility; there is no longer a
 * same-provider retry, so it no longer changes behavior.
 */
export async function createChatCompletion(
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'> & {
    model?: string
    // OpenRouter-specific, not part of the OpenAI SDK's type: lets a caller
    // suppress a reasoning model's chain-of-thought tokens. Without this, the
    // 'openrouter/free' auto-router can land on a reasoning model that spends
    // its entire max_tokens budget on invisible reasoning tokens, leaving
    // content null/truncated even though the call "succeeded".
    reasoning?: { enabled?: boolean }
  },
  _options: { retryOnFailure?: boolean } = {}
): Promise<ChatCompletion> {
  const client = getAiClient()
  const { model: modelOverride, ...rest } = params
  const model = modelOverride ?? getAiModel()
  const timeout = process.env.AI_PROVIDER === 'nvidia' ? { timeout: PRIMARY_FAIL_FAST_TIMEOUT_MS } : undefined
  return withGeminiFailsafe(rest, () => client.chat.completions.create({ ...rest, model }, timeout))
}

// ── Tier-specific completion helpers ──────────────────────────────────────

// AI_PROVIDER=gemini opts the tiered helpers (basic/advanced) into Gemini as
// the primary too, not just the failsafe — otherwise, with OpenRouter/NVIDIA
// both down, every tiered call would still burn a full timeout against a
// dead provider before withGeminiFailsafe rescues it.
function isGeminiPrimary(): boolean {
  return process.env.AI_PROVIDER === 'gemini'
}

async function createBasicTierCompletion(
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'>
): Promise<ChatCompletion> {
  if (isGeminiPrimary()) {
    const geminiClient = getGeminiClient()
    if (geminiClient) {
      try {
        return requireContent(await geminiClient.chat.completions.create({ ...params, model: getGeminiModel() }))
      } catch (err) {
        logger.warn('AI call failed on Gemini (basic tier primary), falling back to configured basic tier client', {
          errorType: errorType(err),
        })
        // Fall through to the basic-tier client below.
      }
    }
  }

  return withGeminiFailsafe(params, async () => {
    const client = getBasicTierClient()
    const model = getBasicTierModel()
    return client.chat.completions.create({ ...params, model })
  })
}

async function createAdvancedTierCompletion(
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'>
): Promise<ChatCompletion> {
  // NVIDIA NIM's free tier has proven unreliable in practice (models get
  // sunset without notice, live ones can hang), so Gemini is preferred
  // whenever it's configured. This must stay wrapped in try/catch: a
  // transient Gemini failure has to reach the fallbacks below, not throw.
  const geminiClient = getGeminiClient()
  if (geminiClient) {
    try {
      return requireContent(await geminiClient.chat.completions.create({ ...params, model: getGeminiModel() }))
    } catch (err) {
      logger.warn('AI call failed on Gemini (advanced tier primary), falling back to NVIDIA/basic', {
        errorType: errorType(err),
      })
      // Fall through to the NVIDIA/basic-tier logic below.
    }
  }

  const advancedClient = getAdvancedTierClient()
  const advancedModel = getAdvancedTierModel()
  if (advancedClient === null || !advancedModel) {
    // NVIDIA isn't configured (no key or no model) — a config gap, not a
    // transient failure. Per the architect's ruling, never block chat over
    // config gaps, so fall through to the basic tier instead of throwing.
    logger.warn('advanced_tier_nvidia_not_configured', { tier: 'advanced', action: 'fallback_to_basic' })
    return createBasicTierCompletion(params)
  }

  return withGeminiFailsafe(params, () =>
    advancedClient.chat.completions.create({ ...params, model: advancedModel }, { timeout: PRIMARY_FAIL_FAST_TIMEOUT_MS }))
}

/**
 * Routes a chat completion to the correct provider tier based on the
 * complexity score assigned by the intent classifier.
 *
 * undefined  → createChatCompletion (AI_PROVIDER routing)
 * 'basic'    → Gemini first when AI_PROVIDER=gemini, else OpenRouter
 *              (AI_MODEL_BASIC / AI_MODEL / provider default)
 * 'advanced' → Gemini first when GEMINI_API_KEY is set, then NVIDIA when
 *              NVIDIA_API_KEY and NVIDIA_MODEL are both set, else the basic tier.
 *
 * Every step treats an error or an empty answer as a failure and moves on,
 * ending with one Gemini failsafe attempt when GEMINI_API_KEY is set.
 */
export async function createTieredChatCompletion(
  tier: ChatTier | undefined,
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'>,
  options?: { retryOnFailure?: boolean }
): Promise<ChatCompletion> {
  if (tier === undefined) return createChatCompletion(params, options)
  if (tier === 'basic') return createBasicTierCompletion(params)
  return createAdvancedTierCompletion(params)
}

// ── Student-data calls: Gemini only ─────────────────────────────────────────
//
// The student AI chat (classifier, answers, and anything else that sees a
// student's message, chat history or records) must never reach OpenRouter's
// free models or NVIDIA: free third-party models may keep or train on
// prompts. These helpers call Gemini and nothing else — no fallback chain,
// whatever AI_PROVIDER says. If Gemini is not configured or fails, the call
// fails and the caller shows a "try again" message.
//
// Tiered/failsafe helpers above remain for features that send no student data.

export class StudentDataProviderUnavailableError extends Error {
  constructor() {
    super('GEMINI_API_KEY is not set — student-data AI calls are Gemini-only')
    this.name = 'StudentDataProviderUnavailableError'
  }
}

function requireGeminiClient(): OpenAI {
  const client = getGeminiClient()
  if (!client) throw new StudentDataProviderUnavailableError()
  return client
}

export async function createStudentDataCompletion(
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'>,
  options: { signal?: AbortSignal } = {},
): Promise<ChatCompletion> {
  const client = requireGeminiClient()
  return requireContent(await client.chat.completions.create(
    { ...params, model: getGeminiModel() },
    options.signal ? { signal: options.signal } : undefined,
  ))
}

/** Streaming twin of createStudentDataCompletion. Yields text parts, then one { finishReason }. */
export async function* streamStudentDataCompletion(
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'>,
  signal?: AbortSignal,
): AsyncGenerator<StreamPart> {
  const client = requireGeminiClient()
  const stream = await client.chat.completions.create(
    { ...params, model: getGeminiModel(), stream: true },
    { signal },
  )
  let finishReason: string | null = null
  for await (const chunk of stream) {
    const choice = chunk.choices?.[0]
    const text = choice?.delta?.content
    if (text) yield { text }
    if (choice?.finish_reason) finishReason = choice.finish_reason
  }
  yield { finishReason }
}

// ── Streaming (web chat page only) ─────────────────────────────────────────

export type StreamPart = { text: string } | { finishReason: string | null }

/**
 * Streams a chat answer for POST /ai/chat/stream. Same provider order as
 * createTieredChatCompletion: when that chain would try Gemini first
 * (AI_PROVIDER=gemini, or the 'advanced' tier with GEMINI_API_KEY set), the
 * Gemini answer is streamed as it arrives. If Gemini fails or stays empty
 * before any text, or the chain doesn't start with Gemini, the existing
 * non-streaming chain answers and its whole reply comes through as one part.
 * A failure after text has started is thrown: that text is already on screen.
 *
 * Yields text parts, then one final { finishReason }.
 */
export async function* streamTieredChatCompletion(
  tier: ChatTier | undefined,
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'>,
  signal?: AbortSignal,
): AsyncGenerator<StreamPart> {
  const gemini = getGeminiClient()
  if (gemini && (isGeminiPrimary() || tier === 'advanced')) {
    let started = false
    try {
      const stream = await gemini.chat.completions.create(
        { ...params, model: getGeminiModel(), stream: true },
        { signal },
      )
      let finishReason: string | null = null
      for await (const chunk of stream) {
        const choice = chunk.choices?.[0]
        const text = choice?.delta?.content
        if (text) { started = true; yield { text } }
        if (choice?.finish_reason) finishReason = choice.finish_reason
      }
      if (started) { yield { finishReason }; return }
      logger.warn('AI stream from Gemini was empty, falling back to the non-streaming chain', { tier })
    } catch (err) {
      if (started || signal?.aborted) throw err
      logger.warn('AI stream from Gemini failed before any text, falling back to the non-streaming chain', {
        tier,
        errorType: errorType(err),
      })
    }
  }

  const completion = await createTieredChatCompletion(tier, params)
  const choice = completion.choices[0]
  const text = choice?.message?.content ?? ''
  if (text) yield { text }
  yield { finishReason: choice?.finish_reason ?? null }
}
