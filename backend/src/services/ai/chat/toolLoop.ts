// Tool loop for the AI chat stream route.
//
// Implements the full agentic loop:
//   1. Send a tool-enabled Gemini call with the user's question.
//   2. If the model requests tool calls, dispatch them in parallel (allowlist,
//      timeouts, audit log, 4-call cap) and feed results back as 'tool' messages.
//   3. Loop until the model stops requesting tools (or the cap is exhausted).
//   4. Stream the final answer via streamStudentDataCompletion.
//   5. The whole question budget is 45s; on timeout, end with whatever was gathered.
//
// Gemini-only: all calls go through createStudentDataCompletion /
// streamStudentDataCompletion. Never the tiered/OpenRouter/NVIDIA helpers.

import type { ChatCompletionMessageParam, ChatCompletionToolMessageParam, ChatCompletionMessageFunctionToolCall } from 'openai/resources/chat/completions'
import { createStudentDataCompletion, streamStudentDataCompletion, type StreamPart } from '../../../lib/aiClient'
import { logger } from '../../../common/logger'
import { TOOL_DEFINITIONS, buildToolLoopSystemPrompt, getToolLabel } from './toolDefinitions'
import { dispatchToolBatch, TOOL_ALLOWLIST, type ToolCallRequest } from './toolDispatcher'
import type { ToolContext } from './toolImplementations'
import type { ChatTurn } from '../intentRouter'

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ToolLoopOptions {
  userMessage: string
  recentHistory: ChatTurn[]
  allowMarkdown: boolean
  ctx: ToolContext
  signal: AbortSignal
  /** When the route received the question (ms epoch); the 45s budget counts from here. */
  startedAt?: number
  /** Called when a tool call actually starts (for SSE stage events). */
  onToolStart?: (tool: string, label: string) => void
  /** Called for each streamed text token of the final answer. */
  onToken?: (text: string) => void
}

export interface ToolLoopResult {
  answer: string
  finishReason: string | null
  toolsUsed: string[]
  truncated: boolean
}

// ── Constants ─────────────────────────────────────────────────────────────────
const MAX_TOOL_CALLS = 4
// Harder questions (several lookups plus a live school-portal fetch) took
// 20s+ on Gemini and were cut off mid-sentence at a 20s limit.
const QUESTION_BUDGET_MS = 45_000
const FINAL_MAX_TOKENS = 400

// ── Helpers ───────────────────────────────────────────────────────────────────

function trimToSentenceBoundary(text: string): string {
  let lastBoundary = -1
  for (const punct of ['. ', '! ', '? ', '.\n', '!\n', '?\n']) {
    lastBoundary = Math.max(lastBoundary, text.lastIndexOf(punct))
  }
  if (lastBoundary === -1) return text
  return text.slice(0, lastBoundary + 1).trim()
}

// ── Tool loop ─────────────────────────────────────────────────────────────────

export async function runToolLoop(opts: ToolLoopOptions): Promise<ToolLoopResult> {
  const { userMessage, recentHistory, allowMarkdown, ctx, signal, onToolStart, onToken } = opts
  // The 45s budget covers the whole question, so it starts when the route
  // received it (before the classifier), not when this loop starts.
  const startAt = opts.startedAt ?? Date.now()

  const toolsUsed: string[] = []
  const remainingCap = { count: MAX_TOOL_CALLS }

  // Build initial messages
  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: buildToolLoopSystemPrompt(allowMarkdown) },
    ...recentHistory.map((h): ChatCompletionMessageParam => ({ role: h.role, content: h.content })),
    { role: 'user', content: userMessage },
  ]

  // ── Agentic loop ───────────────────────────────────────────────────────────
  for (let iteration = 0; iteration < MAX_TOOL_CALLS; iteration++) {
    const elapsed = Date.now() - startAt
    if (elapsed >= QUESTION_BUDGET_MS) {
      logger.warn('tool_loop_budget_exceeded', { userId: ctx.userId, iteration })
      break
    }
    if (signal.aborted) break

    let completion: Awaited<ReturnType<typeof createStudentDataCompletion>>
    const callModel = () => createStudentDataCompletion(
      {
        messages,
        tools: TOOL_DEFINITIONS,
        tool_choice: 'auto',
        reasoning_effort: 'none',
        max_tokens: 1024,
      },
      // Cut the call off when the question's time runs out, not only
      // between calls: one slow Gemini call must not blow the 45s budget.
      { signal: AbortSignal.any([signal, AbortSignal.timeout(QUESTION_BUDGET_MS - (Date.now() - startAt))]) },
    )
    try {
      try {
        completion = await callModel()
      } catch (first) {
        // Gemini sometimes answers 500/502/503 when it's briefly overloaded.
        // Retry once after a short pause, if there's still time.
        const status = (first as { status?: number }).status
        const retryable = status === 500 || status === 502 || status === 503
        if (!retryable || signal.aborted || QUESTION_BUDGET_MS - (Date.now() - startAt) < 10_000) throw first
        logger.warn('tool_loop_completion_retry', { userId: ctx.userId, iteration, status })
        await new Promise(r => setTimeout(r, 1500))
        completion = await callModel()
      }
    } catch (e) {
      if (signal.aborted) break
      logger.warn('tool_loop_completion_error', {
        userId: ctx.userId,
        iteration,
        error: e instanceof Error ? e.message : String(e),
      })
      break
    }

    const choice = completion.choices[0]
    if (!choice) break

    // If the model returned text with no tool calls, we're done with the loop
    if (!choice.message.tool_calls?.length) {
      // Model answered directly (no tools needed); proceed to streaming
      break
    }

    // Filter to function-type, allowlisted tool calls only.
    // ChatCompletionMessageToolCall is a union; guard for the function variant.
    function isFunctionToolCall(tc: { type?: string }): tc is ChatCompletionMessageFunctionToolCall {
      return tc.type === 'function'
    }
    const validCalls: ToolCallRequest[] = choice.message.tool_calls
      .filter(isFunctionToolCall)
      .filter((tc) => TOOL_ALLOWLIST.has(tc.function.name))
      .map((tc) => ({
        id: tc.id,
        tool: tc.function.name,
        argumentsJson: tc.function.arguments,
      }))

    if (!validCalls.length) break

    // Emit SSE stage events before dispatching — use argument-aware label for
    // period-specific messages (e.g. "Checking your 1st Six Weeks grades…").
    if (onToolStart) {
      for (const c of validCalls.slice(0, remainingCap.count)) {
        const label = getToolLabel(c.tool, c.argumentsJson)
        onToolStart(c.tool, label)
      }
    }

    const batchResults = await dispatchToolBatch(validCalls, ctx, remainingCap)

    // Record which tools actually ran (non-cap-exceeded results)
    for (const r of batchResults) {
      if ((r.result as { reason?: string })?.reason !== 'cap_exceeded') {
        if (!toolsUsed.includes(r.tool)) toolsUsed.push(r.tool)
      }
    }

    // Append assistant message with tool_calls and tool result messages
    messages.push({
      role: 'assistant',
      content: choice.message.content ?? null,
      tool_calls: choice.message.tool_calls,
    })
    for (const r of batchResults) {
      const toolMsg: ChatCompletionToolMessageParam = {
        role: 'tool',
        tool_call_id: r.id,
        content: JSON.stringify(r.result),
      }
      messages.push(toolMsg)
    }

    // If cap is exhausted, tell the model no more tools are available
    if (remainingCap.count <= 0) {
      messages.push({
        role: 'user',
        content: 'No more tool calls are available. Please give your final answer now based on what you have.',
      })
      break
    }
  }

  // ── Stream the final answer ────────────────────────────────────────────────
  if (signal.aborted) {
    return { answer: '', finishReason: null, toolsUsed, truncated: false }
  }

  const remaining = QUESTION_BUDGET_MS - (Date.now() - startAt)
  if (remaining <= 0) {
    return {
      answer: "I'm taking too long — please try asking again.",
      finishReason: 'timeout',
      toolsUsed,
      truncated: false,
    }
  }

  // Final messages — append tool-less call instruction
  const finalMessages: ChatCompletionMessageParam[] = [
    ...messages,
  ]

  let answer = ''
  let finishReason: string | null = null
  let truncated = false

  try {
    const timeoutSignal = AbortSignal.timeout(remaining)
    // Compose abort from both the caller's signal and the budget timeout
    const combinedAbortController = new AbortController()
    const abortOnEither = () => combinedAbortController.abort()
    signal.addEventListener('abort', abortOnEither, { once: true })
    timeoutSignal.addEventListener('abort', abortOnEither, { once: true })

    const streamParams = {
      messages: finalMessages,
      max_tokens: FINAL_MAX_TOKENS,
      reasoning_effort: 'none' as const,
    }

    for await (const part of streamStudentDataCompletion(
      streamParams,
      combinedAbortController.signal,
    ) as AsyncGenerator<StreamPart>) {
      if (combinedAbortController.signal.aborted) break
      if ('text' in part) {
        answer += part.text
        if (onToken) onToken(part.text)
      } else {
        finishReason = part.finishReason
      }
    }

    signal.removeEventListener('abort', abortOnEither)
    timeoutSignal.removeEventListener('abort', abortOnEither)

    if (finishReason === 'length') {
      truncated = true
      logger.warn('tool_loop_final_truncated', { userId: ctx.userId })
    }
  } catch (e) {
    if (!signal.aborted) {
      logger.warn('tool_loop_stream_error', {
        userId: ctx.userId,
        error: e instanceof Error ? e.message : String(e),
      })
    }
  }

  const finalAnswer = answer.trim()
    ? (truncated ? trimToSentenceBoundary(answer) : answer)
    : "I wasn't able to look that up right now — please try again."

  return { answer: finalAnswer, finishReason, toolsUsed, truncated }
}
