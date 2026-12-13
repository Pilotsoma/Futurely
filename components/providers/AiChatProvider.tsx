'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { INITIAL_PACER, prefersReducedMotionNow, stepPacer, type PacerState } from '../../lib/textPacer'

// ── Exported types (moved from app/(app)/ai/page.tsx) ────────────────────────

// Prefix stored on AI messages that were produced by an agent session.
// Using a zero-width space so it is invisible in raw text but reliably
// detectable; exported so the page can use the same constant for detection.
export const AGENT_MSG_PREFIX = '​[AGENT]'

export interface Msg {
  id: string
  role: 'user' | 'ai'
  text: string
  /** The student stopped this answer partway; `text` is what had arrived. */
  stopped?: boolean
  /** The request failed; `text` is whatever arrived before it did. */
  error?: boolean
  /** The student's thumbs rating. */
  rating?: 'up' | 'down'
  /**
   * What a personalized answer read, for its step summary.
   * Old format (flag-off path): classes/deadlines counts.
   * New format (tool-loop path): list of tool names executed.
   * Both shapes carry `ms` (round-trip time).
   */
  steps?: { classes: number; deadlines: number; ms: number } | { tools: string[]; ms: number }
}

/** What the backend is doing right now (POST /api/ai/chat/stream stages). */
export type LiveStage = 'classifying' | 'classes' | 'deadlines' | 'writing' | 'tool'

/** The answer currently being generated. Null when nothing is in flight. */
export interface LiveAnswer {
  stage: LiveStage
  /** Human-readable label to show in the status line (computed by the provider). */
  statusLabel: string
  text: string
}

export interface ChatSession {
  id: string
  title: string
  messages: Msg[]
  createdAt: number
  updatedAt: number
}

// ── Server sync ────────────────────────────────────────────────────────────
// Chat history is persisted on the user's account (GET/PUT /api/ai/sessions)
// so it follows them across devices — it used to live only in localStorage,
// which meant a fresh browser/machine always started with an empty history.

/**
 * The chat so far as the AI sees it: the last 10 turns, oldest first, without
 * failed answers or the internal Agent tag. Quick AI and Agent Mode both send
 * this, so either mode can read a follow-up against what the other answered.
 */
export function toChatHistory(msgs: Msg[]): Array<{ role: 'user' | 'assistant'; content: string }> {
  return msgs
    .filter(m => !m.error)
    .map(m => ({
      role: m.role === 'ai' ? 'assistant' as const : 'user' as const,
      content: m.text.startsWith(AGENT_MSG_PREFIX) ? m.text.slice(AGENT_MSG_PREFIX.length) : m.text,
    }))
    .filter(m => m.content.trim())
    .slice(-10)
}

function newSessionId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

// Message ids only need to be unique within a session; the random part stops
// a user message and its answer (or a quick follow-up) sharing a timestamp id.
const newMsgId = newSessionId

// Each status stays on screen at least this long, "Writing…" included.
const STATUS_HOLD_MS = 600

/** Human-readable label for each named (non-tool) stage. */
const NAMED_STAGE_LABELS: Record<Exclude<LiveStage, 'tool'>, string> = {
  classifying: 'Reading your question…',
  classes: 'Reading your classes…',
  deadlines: 'Looking at your deadlines…',
  writing: 'Writing…',
}

/** Default label per tool name when the backend does not supply a label. */
export const TOOL_FALLBACK_LABELS: Record<string, string> = {
  get_current_grades: 'Looking at your grades…',
  get_grades_period: 'Looking at your grades…',
  get_report_card: 'Looking at your report card…',
  get_progress_report: 'Looking at your progress report…',
  get_transcript: 'Looking at your transcript…',
  get_attendance: 'Looking at your attendance…',
  get_gpa: 'Looking up your GPA…',
  get_assignments: 'Looking at your assignments…',
  get_profile: 'Looking at your profile…',
  get_college_list: 'Looking at your college list…',
  get_college_insights: 'Looking at your college insights…',
  get_counselor_recommendations: 'Looking at your counselor recommendations…',
  get_roadmap: 'Looking at your graduation roadmap…',
  get_app_guide: 'Looking up what I can do…',
  get_semester_grades: 'Pulling up your semester grades…',
  get_gpa_by_year: 'Looking at your grades year by year…',
  calculate_final_needed: 'Working out what you need on the final…',
  // Agent Mode's own tools
  planner_get_tasks: 'Looking at your planner…',
  planner_get_upcoming_deadlines: 'Looking at your deadlines…',
  gpa_get_current_gpa: 'Looking up your GPA…',
  gpa_simulate_what_if: 'Running a what-if on your GPA…',
  gpa_get_grades_by_course: 'Looking at your grades…',
  gpa_get_grade_history: 'Looking at your grade history…',
  roadmap_get_current_plan: 'Looking at your course plan…',
  roadmap_suggest_courses: 'Finding course suggestions…',
  roadmap_get_graduation_requirements: 'Checking graduation requirements…',
  roadmap_get_college_readiness: 'Checking your college readiness…',
}

// Fire-and-forget save — the UI already reflects the change optimistically via
// local state, so a transient network failure here just means that one turn
// doesn't make it to the server; it's retried implicitly on the next turn's
// save since each save sends the session's full message list.
function persistToServer(session: ChatSession): void {
  api.saveAiChatSession(session.id, session.title, session.messages).catch(err => {
    console.warn('[AI CHAT] Failed to sync session to server:', err instanceof Error ? err.message : String(err))
  })
}

// ── Context ───────────────────────────────────────────────────────────────────

interface AiChatContextValue {
  sessions: ChatSession[]
  activeId: string | null
  messages: Msg[]
  sending: boolean
  /** The in-flight answer: its current stage and the text streamed so far. */
  live: LiveAnswer | null
  /** Stop the in-flight answer, keeping the text that already arrived. */
  stop: () => void
  /** Ask the latest question again, replacing its answer (Regenerate and Retry). */
  regenerate: () => Promise<void>
  /** Set or clear the thumbs rating on an answer in the open chat. */
  rate: (msgId: string, rating: 'up' | 'down' | null) => void
  handleSend: (text: string) => Promise<void>
  submitPendingMessage: (msg: string) => void
  startNewChat: () => void
  openSession: (session: ChatSession) => void
  /**
   * Add a completed agent-mode turn to the open chat (starting one if none
   * is open) and save it to the server. The agentText is stored with
   * AGENT_MSG_PREFIX prepended so that the rendering layer can badge it.
   * Returns the chat's session id.
   */
  persistAgentTurn: (userText: string, agentText: string, steps?: { tools: string[]; ms: number }) => string
}

const AiChatContext = createContext<AiChatContextValue | null>(null)

// ── Provider ──────────────────────────────────────────────────────────────────

export function AiChatProvider({ children }: { children: React.ReactNode }) {
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [sending, setSending] = useState(false)

  // Load this account's chat history from the server once on mount. Not
  // gated on auth state here — the request just 401s harmlessly for a
  // logged-out visitor and this provider only renders inside the
  // authenticated app layout anyway.
  useEffect(() => {
    api.aiChatSessions()
      .then(remote => {
        setSessions(remote.map(s => ({
          id: s.id,
          title: s.title,
          messages: s.messages as Msg[],
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        })))
      })
      .catch(() => {})
  }, [])

  // Internal helper — not exported. Upserts a session in local state and
  // syncs the new message list to the server so it's visible on other devices.
  const persistMessages = useCallback((msgs: Msg[], sessionId: string, title: string) => {
    setSessions(prev => {
      const exists = prev.some(s => s.id === sessionId)
      const next = exists
        ? prev.map(s => s.id === sessionId ? { ...s, messages: msgs, updatedAt: Date.now() } : s)
        : [{ id: sessionId, title, messages: msgs, createdAt: Date.now(), updatedAt: Date.now() }, ...prev]
      const updated = next.find(s => s.id === sessionId)
      if (updated) persistToServer(updated)
      return next
    })
  }, [])

  // ── Streaming turn ─────────────────────────────────────────────────────────
  // One answer at a time. Tokens are buffered and flushed to state once per
  // animation frame, so markdown re-renders at most 60×/s however fast the
  // model sends text.
  const [live, setLive] = useState<LiveAnswer | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  // The session on screen. A turn whose session is no longer open still
  // finishes and saves, but doesn't overwrite what's on screen.
  const activeIdRef = useRef<string | null>(null)
  useEffect(() => { activeIdRef.current = activeId }, [activeId])
  // Latest messages and sessions, for persistAgentTurn, which can run after
  // the page has unmounted (an answer still typing out when the student left).
  const messagesRef = useRef<Msg[]>([])
  useEffect(() => { messagesRef.current = messages }, [messages])
  const sessionsRef = useRef<ChatSession[]>([])
  useEffect(() => { sessionsRef.current = sessions }, [sessions])

  /** Sends `userMsg` after `prior` and streams the answer in. */
  const runTurn = useCallback(async (prior: Msg[], userMsg: Msg, sessionId: string, title: string): Promise<void> => {
    const withUser = [...prior, userMsg]
    setMessages(withUser)
    setSending(true)
    setLive({ stage: 'classifying', statusLabel: NAMED_STAGE_LABELS.classifying, text: '' })

    const controller = new AbortController()
    abortRef.current = controller
    // `text` is everything received; the pacer reveals it word by word
    // (lib/textPacer.ts), or all at once with reduced motion.
    let text = ''
    let streamDone = false
    let pacer: PacerState = INITIAL_PACER
    let lastChunkAt = 0
    const reduced = prefersReducedMotionNow()
    let frame = 0
    // The status on screen. The backend's latest label (`targetLabel`) replaces
    // the shown label only once it has been up for STATUS_HOLD_MS; intermediate
    // labels that came and went meanwhile are skipped.
    let shownLabel = NAMED_STAGE_LABELS.classifying
    let shownStage: LiveStage = 'classifying'
    let shownAt = performance.now()
    let targetLabel = shownLabel
    let targetStage: LiveStage = 'classifying'
    let holdTimer: ReturnType<typeof setTimeout> | null = null
    // One animation frame: advance the reveal, then render. Keeps running
    // while any received text is still hidden.
    const tick = (now: number) => {
      frame = 0
      pacer = reduced
        ? { ...INITIAL_PACER, shown: text.length }
        : stepPacer(pacer, text, now / 1000, lastChunkAt, streamDone)
      const pending = pacer.shown < text.length
      const visible = text.slice(0, pacer.shown)
      setLive(l => (l ? { stage: shownStage, statusLabel: shownLabel, text: visible } : l))
      if (pending) frame = requestAnimationFrame(tick)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(tick) }
    const advance = () => {
      holdTimer = null
      if (targetLabel === shownLabel) return
      const wait = STATUS_HOLD_MS - (performance.now() - shownAt)
      if (wait > 0) { holdTimer = setTimeout(advance, wait); return }
      shownLabel = targetLabel
      shownStage = targetStage
      shownAt = performance.now()
      schedule()
    }
    // Once we have started writing the final answer, block all further label changes.
    const WRITING_LABEL = NAMED_STAGE_LABELS.writing
    const want = (stage: LiveStage, label: string) => {
      if (targetLabel === WRITING_LABEL) return
      targetLabel = label
      targetStage = stage
      if (!holdTimer) advance()
    }

    // Assigned inside the event callback, so TypeScript can't narrow it.
    let final = null as { text: string; steps?: Msg['steps'] } | null
    let failed = false
    try {
      const history = toChatHistory(prior)
      await api.chatStream(userMsg.text, history, ({ event, data }) => {
        if (event === 'stage') {
          const stage = data.stage
          if (stage === 'classifying' || stage === 'classes' || stage === 'deadlines') {
            want(stage, NAMED_STAGE_LABELS[stage])
          } else if (stage === 'tool') {
            const tool = typeof data.tool === 'string' ? data.tool : ''
            const label = typeof data.label === 'string' && data.label
              ? data.label
              : TOOL_FALLBACK_LABELS[tool] ?? 'Looking that up…'
            want('tool', label)
          }
        } else if (event === 'token' && typeof data.text === 'string') {
          text += data.text
          lastChunkAt = performance.now() / 1000
          want('writing', WRITING_LABEL)
          schedule()
        } else if (event === 'done' && typeof data.text === 'string') {
          // New tool-loop format: `done.tools` is an array of executed tool names.
          const toolsArr = Array.isArray(data.tools)
            ? (data.tools as unknown[]).filter((t): t is string => typeof t === 'string')
            : undefined
          // Old snapshot format: `done.counts` with classes/deadlines.
          const counts = data.counts as { classes?: unknown; deadlines?: unknown } | undefined
          const steps: Msg['steps'] =
            toolsArr && toolsArr.length > 0 && typeof data.ms === 'number'
              ? { tools: toolsArr, ms: Math.round(data.ms) }
              : data.personalized === true && counts && typeof counts.classes === 'number' &&
                typeof counts.deadlines === 'number' && typeof data.ms === 'number'
                ? { classes: counts.classes, deadlines: counts.deadlines, ms: Math.round(data.ms) }
                : undefined
          final = { text: data.text, steps }
          // The final text is authoritative (it can be cut back to a full
          // sentence); reveal the rest of it, without the trailing-word hold.
          text = data.text
          pacer = { ...pacer, shown: Math.min(pacer.shown, text.length) }
          if (!lastChunkAt) lastChunkAt = performance.now() / 1000
          streamDone = true
          schedule()
        } else if (event === 'error') {
          failed = true
        }
      }, controller.signal)
      if (!final) failed = true
    } catch {
      if (!controller.signal.aborted) failed = true
    }

    // A finished answer always shows "Writing…" for at least the hold time,
    // even when it came back faster than that, and finishes revealing its
    // text (at most ~0.6s after the last chunk). Stop or leaving the chat
    // ends the wait at once.
    if (final && !failed) {
      want('writing', WRITING_LABEL)
      await new Promise<void>(resolve => {
        const check = () => {
          const revealed = pacer.shown >= text.length
          if (controller.signal.aborted || (revealed && shownLabel === WRITING_LABEL && performance.now() - shownAt >= STATUS_HOLD_MS)) resolve()
          else setTimeout(check, 40)
        }
        check()
      })
    }
    if (holdTimer) clearTimeout(holdTimer)
    if (frame) cancelAnimationFrame(frame)
    if (abortRef.current === controller) abortRef.current = null

    const done: { text: string; steps?: Msg['steps'] } | null = failed ? null : final
    let aiMsg: Msg
    if (done) {
      // Done arrived, so the answer is complete even if Stop came during the hold.
      aiMsg = { id: newMsgId(), role: 'ai', text: done.text, ...(done.steps ? { steps: done.steps } : {}) }
    } else if (controller.signal.aborted) {
      // Keep what the student had seen when they pressed Stop.
      aiMsg = { id: newMsgId(), role: 'ai', text: text.slice(0, pacer.shown), stopped: true }
    } else {
      // Keep whatever arrived before the failure; the page adds the error line.
      aiMsg = { id: newMsgId(), role: 'ai', text, error: true }
    }
    const finalMsgs = [...withUser, aiMsg]
    if (activeIdRef.current === sessionId) setMessages(finalMsgs)
    persistMessages(finalMsgs, sessionId, title)
    setLive(null)
    setSending(false)
  }, [persistMessages])

  const stop = useCallback((): void => { abortRef.current?.abort() }, [])

  // handleSend — the page passes its composer value and clears its own input.
  // Scrolling is handled by the page.
  const handleSend = useCallback(async (text: string): Promise<void> => {
    const msg = text.trim()
    if (!msg || sending) return

    let sessionId = activeId
    let sessionTitle = msg.length > 40 ? msg.slice(0, 40) + '…' : msg
    if (!sessionId) {
      sessionId = newSessionId()
      setActiveId(sessionId)
      activeIdRef.current = sessionId
    } else {
      const existing = sessions.find(s => s.id === sessionId)
      if (existing) sessionTitle = existing.title
    }
    await runTurn(messages, { id: newMsgId(), role: 'user', text: msg }, sessionId, sessionTitle)
  }, [messages, sessions, activeId, sending, runTurn])

  // Regenerate and Retry: re-ask the latest question, replacing its answer.
  const regenerate = useCallback(async (): Promise<void> => {
    const sessionId = activeIdRef.current
    if (sending || !sessionId || messages[messages.length - 1]?.role !== 'ai') return
    let i = messages.length - 1
    while (i >= 0 && messages[i].role !== 'user') i--
    if (i < 0) return
    const title = sessions.find(s => s.id === sessionId)?.title ?? messages[i].text.slice(0, 40)
    await runTurn(messages.slice(0, i), messages[i], sessionId, title)
  }, [messages, sessions, sending, runTurn])

  // Thumbs: kept on the message (so it shows after a reload) and sent to the
  // feedback endpoint, which stores only the message id, rating, user and time.
  const rate = useCallback((msgId: string, rating: 'up' | 'down' | null): void => {
    const sessionId = activeIdRef.current
    if (!sessionId) return
    const next = messages.map(m => {
      if (m.id !== msgId || m.role !== 'ai') return m
      const copy: Msg = { ...m }
      if (rating) copy.rating = rating
      else delete copy.rating
      return copy
    })
    setMessages(next)
    persistMessages(next, sessionId, '')
    api.aiFeedback(`${sessionId}:${msgId}`, rating).catch(err => {
      console.warn('[AI CHAT] Failed to save feedback:', err instanceof Error ? err.message : String(err))
    })
  }, [messages, persistMessages])

  // submitPendingMessage — called once per page mount when ai_pending_msg is
  // present in sessionStorage (sent from the dashboard AiBar). The request
  // lives in this provider, so it keeps going across navigations.
  const submitPendingMessage = useCallback((msg: string): void => {
    if (sending) return
    const sessionId = newSessionId()
    const title = msg.length > 40 ? msg.slice(0, 40) + '…' : msg
    setActiveId(sessionId)
    activeIdRef.current = sessionId
    void runTurn([], { id: newMsgId(), role: 'user', text: msg }, sessionId, title)
  }, [sending, runTurn])

  // persistAgentTurn — adds a completed agent-mode exchange to the open chat
  // (or starts one if none is open), so Quick AI and Agent turns share one
  // conversation, and saves it to the server. The AI text is stored with
  // AGENT_MSG_PREFIX so that reopening the session via openSession() still
  // renders the "Agent" badge in the message list.
  const persistAgentTurn = useCallback((userText: string, agentText: string, steps?: { tools: string[]; ms: number }): string => {
    const userMsg: Msg = { id: newMsgId(), role: 'user', text: userText }
    const aiMsg: Msg = {
      id: newMsgId(),
      role: 'ai',
      text: AGENT_MSG_PREFIX + agentText,
      ...(steps ? { steps } : {}),
    }
    const newTitle = userText.length > 40 ? userText.slice(0, 40) + '…' : userText
    const openId = activeIdRef.current
    const sessionId = openId ?? newSessionId()
    const msgs: Msg[] = openId ? [...messagesRef.current, userMsg, aiMsg] : [userMsg, aiMsg]
    const title = (openId && sessionsRef.current.find(s => s.id === openId)?.title) || newTitle
    activeIdRef.current = sessionId
    messagesRef.current = msgs
    setActiveId(sessionId)
    setMessages(msgs)
    persistMessages(msgs, sessionId, title)
    return sessionId
  }, [persistMessages])

  // startNewChat — only handles provider-owned state. Page-local state (input,
  // historyOpen) is cleared by the page's own wrapper around this function.
  const startNewChat = useCallback((): void => {
    abortRef.current?.abort()
    activeIdRef.current = null
    setActiveId(null)
    setMessages([])
  }, [])

  // openSession — only handles provider-owned state. Page-local state is
  // cleared by the page's own wrapper.
  const openSession = useCallback((session: ChatSession): void => {
    abortRef.current?.abort()
    activeIdRef.current = session.id
    setActiveId(session.id)
    setMessages(session.messages)
  }, [])

  const value = useMemo<AiChatContextValue>(() => ({
    sessions,
    activeId,
    messages,
    sending,
    live,
    stop,
    regenerate,
    rate,
    handleSend,
    submitPendingMessage,
    startNewChat,
    openSession,
    persistAgentTurn,
  }), [sessions, activeId, messages, sending, live, stop, regenerate, rate, handleSend, submitPendingMessage, startNewChat, openSession, persistAgentTurn])

  return <AiChatContext.Provider value={value}>{children}</AiChatContext.Provider>
}

// ── Consumer hook ─────────────────────────────────────────────────────────────

export function useAiChat(): AiChatContextValue {
  const ctx = useContext(AiChatContext)
  if (!ctx) throw new Error('useAiChat must be used within AiChatProvider')
  return ctx
}
