'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, Suspense } from 'react'
import Link from 'next/link'
import { useReducedMotion } from 'framer-motion'
import './chat.css'
import { api } from '../../../lib/api'
import { renderRichMarkdown } from './markdown'
import { usePerformanceMode } from '../../../lib/performanceMode'
import { useAiChat, toChatHistory, AGENT_MSG_PREFIX, TOOL_FALLBACK_LABELS, type ChatSession, type LiveAnswer } from '../../../components/providers/AiChatProvider'
import { StatusLine, StreamingMarkdown, useStatusSwap } from './live'
import { AnswerActions, StepSummary } from './answer'
import { useAgentSession } from '../../../components/agent/useAgentSession'
import { MenuIcon7, PlusIcon7, SendIcon7, WarnIcon7 } from '../../../components/v7/icons'

const SUGGESTIONS = [
  "What's due this week?",
  'Which class needs the most attention?',
  'How can I raise my lowest grade?',
  "What's my GPA right now?",
]

// Rendering helpers. AGENT_MSG_PREFIX is imported from AiChatProvider so
// the stored tag and the detection logic always stay in sync.

// Failed answers saved before Phase 3 carry this text instead of the error flag.
const LEGACY_ERROR_TEXT = 'Something went wrong. Please try again.'

function isAgentMessage(text: string): boolean {
  return text.startsWith(AGENT_MSG_PREFIX)
}

function stripAgentPrefix(text: string): string {
  return text.startsWith(AGENT_MSG_PREFIX) ? text.slice(AGENT_MSG_PREFIX.length) : text
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** Today, Yesterday, then everything older (chats are deleted after 7 days). */
function groupSessions(sessions: ChatSession[]): { label: string; items: ChatSession[] }[] {
  const today = dayStart(new Date())
  const groups: { label: string; items: ChatSession[] }[] = [
    { label: 'Today', items: [] },
    { label: 'Yesterday', items: [] },
    { label: 'Earlier', items: [] },
  ]
  for (const s of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const diff = Math.round((today - dayStart(new Date(s.updatedAt))) / 86400000)
    groups[diff <= 0 ? 0 : diff === 1 ? 1 : 2].items.push(s)
  }
  return groups.filter(g => g.items.length > 0)
}

/** "as of the 4:42 PM sync", or the date when the last sync was not today. */
function syncPhrase(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const sameDay = dayStart(d) === dayStart(new Date())
  const when = sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return `as of the ${when} sync`
}

const ClockIcon = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="10" cy="10" r="7" /><path d="M10 6v4.2l2.6 1.6" />
  </svg>
)

const StopIcon = () => (
  <svg viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" rx="2.5" fill="currentColor" /></svg>
)

/** The answer being generated: streamed text, then the status line under it. */
function LiveTurn({ live, showLabel, reduced, onStatus }: {
  live: LiveAnswer
  showLabel: boolean
  reduced: boolean
  onStatus: (label: string) => void
}) {
  const status = useStatusSwap(live.statusLabel)
  useEffect(() => { onStatus(status.current) }, [status.current, onStatus])
  return (
    <article className="ch-a enter">
      {showLabel && <div className="ch-nm">Futurely AI</div>}
      {live.text && <StreamingMarkdown text={live.text} reduced={reduced} />}
      <StatusLine current={status.current} prev={reduced ? null : status.prev} />
    </article>
  )
}

// Agent Mode's live turn: the same status line as the regular chat
// ("Reading your question…", then each lookup as it starts).
function AgentLiveTurn({ toolNames, reduced, onStatus }: {
  toolNames: string[]
  reduced: boolean
  onStatus: (label: string) => void
}) {
  const last = toolNames[toolNames.length - 1]
  const label = last ? (TOOL_FALLBACK_LABELS[last] ?? 'Looking that up…') : 'Reading your question…'
  const status = useStatusSwap(label)
  useEffect(() => { onStatus(status.current) }, [status.current, onStatus])
  return (
    <article className="ch-a enter">
      <div className="ch-nm">Futurely AI<span className="ch-ag">Agent</span></div>
      <StatusLine current={status.current} prev={reduced ? null : status.prev} />
    </article>
  )
}

// Agent Mode's answer arrives whole (the agent runs as a session, not a
// stream), so it is typed out here the way the quick AI's streamed answer
// appears: same fading text, same "Writing…" line. Short answers type at
// about streaming speed; long ones finish within ~2.5s.
const TYPE_TICK_MS = 28
const TYPE_MAX_TICKS = 90

function AgentTypingTurn({ text, reduced, onDone, onStatus }: {
  text: string
  reduced: boolean
  onDone: () => void
  onStatus: (label: string) => void
}) {
  const [shown, setShown] = useState(reduced ? text.length : 0)
  const done = shown >= text.length
  const status = useStatusSwap('Writing…')
  useEffect(() => { onStatus(status.current) }, [status.current, onStatus])

  useEffect(() => {
    if (done) { onDone(); return }
    const step = Math.max(4, Math.ceil(text.length / TYPE_MAX_TICKS))
    const t = setTimeout(() => {
      let next = Math.min(text.length, shown + step)
      // End on a word boundary so words don't appear in pieces.
      const space = text.indexOf(' ', next)
      if (space !== -1 && space - next < 12) next = space + 1
      setShown(next)
    }, TYPE_TICK_MS)
    return () => clearTimeout(t)
  }, [shown, done, text, onDone])

  return (
    <article className="ch-a enter">
      <div className="ch-nm">Futurely AI<span className="ch-ag">Agent</span></div>
      <StreamingMarkdown text={text.slice(0, shown)} reduced={reduced} />
      {!done && <StatusLine current={status.current} prev={reduced ? null : status.prev} />}
    </article>
  )
}

const PulseIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
  </svg>
)

function AIChatInner() {
  const {
    sessions,
    activeId,
    messages,
    sending,
    live,
    stop,
    regenerate,
    rate,
    handleSend,
    startNewChat: ctxStartNewChat,
    openSession: ctxOpenSession,
    submitPendingMessage,
    persistAgentTurn,
  } = useAiChat()

  const [input, setInput]                     = useState('')
  const [historyOpen, setHistoryOpen]         = useState(false)
  const [agentMode, setAgentMode]             = useState(false)
  // Agent Mode is an agentic/tool-calling feature gated server-side to DEV/ADMIN
  // until a premium tier exists (regular chat is unaffected). Mirrors the same
  // check here so the toggle simply doesn't appear for users who'd get a 403.
  const [canUseAgent, setCanUseAgent] = useState(false)
  useEffect(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { role?: string; isDemoAccount?: boolean } | null
      setCanUseAgent(cached?.role === 'DEV' || cached?.role === 'ADMIN' || cached?.isDemoAccount === true)
    } catch { /* leave hidden */ }
  }, [])
  const [confirmLoading, setConfirmLoading]   = useState(false)
  // Captures the user's message for the in-flight agent session so we can
  // persist it alongside the final response when the session completes.
  const [lastAgentUserMsg, setLastAgentUserMsg] = useState<string | null>(null)
  const [syncedAt, setSyncedAt]               = useState<string | null>(null)
  const bodyRef     = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const osReducedMotion = useReducedMotion()
  const appReducedMotion = usePerformanceMode()
  const prefersReducedMotion = osReducedMotion || appReducedMotion

  const {
    phase: agentPhase,
    finalResponse: agentFinalResponse,
    pendingConfirm: agentPendingConfirm,
    errorMessage: agentErrorMessage,
    toolNames: agentToolNames,
    durationMs: agentDurationMs,
    startSession,
    confirmAction,
    reset: resetAgent,
  } = useAgentSession()

  // Messages already on screen when the page mounts or a saved chat opens
  // appear without the entry animation; only newly sent ones animate.
  const [staticIds, setStaticIds] = useState<Set<string>>(() => new Set(messages.map(m => m.id)))

  // Fill the screen below wherever the panels start (the test-account banner
  // and the 0.92 page zoom at 1440px+ both move that point), leaving 24px.
  const shellRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = shellRef.current
    if (!el) return
    function fit() {
      if (!el || window.innerWidth < 761) { el?.style.removeProperty('height'); return }
      const rect = el.getBoundingClientRect()
      const zoom = el.offsetHeight ? rect.height / el.offsetHeight : 1
      const h = Math.max(560, Math.floor((window.innerHeight - rect.top - 24) / zoom))
      if (el.style.height !== `${h}px`) el.style.height = `${h}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(document.documentElement)
    window.addEventListener('resize', fit)
    return () => { ro.disconnect(); window.removeEventListener('resize', fit) }
  }, [])

  // Last school sync time, shown in the "reads your data" line. Optional: no time when it fails.
  useEffect(() => {
    let live = true
    api.portalStatus().then(s => { if (live) setSyncedAt(s.connected ? s.lastSynced : null) }).catch(() => null)
    return () => { live = false }
  }, [])

  // Auto-grow the composer textarea up to a max height, then scroll internally.
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 172)}px`
  }, [input])

  // Auto-send a message passed from the dashboard AiBar via sessionStorage.
  // Fires once per page mount ([] deps). The provider's submitPendingMessage
  // owns the async logic and keeps state alive across navigations.
  // sessionStorage is cleared *before* the call so that React 18 Strict Mode's
  // double-invocation (effect, cleanup, effect) reads null on the second
  // fire and exits early, preventing duplicate API requests.
  useEffect(() => {
    const msg = sessionStorage.getItem('ai_pending_msg')?.trim()
    if (!msg) return
    sessionStorage.removeItem('ai_pending_msg')
    submitPendingMessage(msg)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Follow the conversation only while the reader is near the bottom (80px).
  // If they've scrolled up, leave them there and offer "Jump to latest".
  const colRef = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const jumping = useRef(false)
  const [showJump, setShowJump] = useState(false)

  function onBodyScroll() {
    const el = bodyRef.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight <= 80
    if (jumping.current) {
      if (near) jumping.current = false
      return
    }
    atBottom.current = near
    setShowJump(!near)
  }

  function jumpToLatest() {
    const el = bodyRef.current
    if (!el) return
    atBottom.current = true
    jumping.current = true
    setShowJump(false)
    el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion ? 'auto' : 'smooth' })
    setTimeout(() => { jumping.current = false }, 1000)
  }

  // Sending a message or opening a chat always goes to the bottom.
  const lastRole = messages[messages.length - 1]?.role
  useEffect(() => {
    if (lastRole === 'user' || messages.length === 0) { atBottom.current = true; setShowJump(false) }
  }, [lastRole, messages.length, activeId])

  const isEmptyView = messages.length === 0 && agentPhase === 'idle' && !sending
  useEffect(() => {
    const el = bodyRef.current
    const col = colRef.current
    if (!el || !col) return
    // Content grew (new message, streamed text, status line): stay pinned if
    // the reader was at the bottom, otherwise show the pill.
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight
      else if (el.scrollHeight - el.scrollTop - el.clientHeight > 80) setShowJump(true)
    })
    ro.observe(col)
    return () => ro.disconnect()
  }, [isEmptyView])

  // The status line is announced from here, outside the conversation log,
  // which stays quiet (aria-busy) until the answer is complete.
  const [statusText, setStatusText] = useState('')
  useEffect(() => { if (!live) setStatusText('') }, [live])

  // Close the mobile history drawer with Escape.
  useEffect(() => {
    if (!historyOpen) return
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setHistoryOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [historyOpen])

  // Page-local wrappers add UI cleanup (input, history panel) on top of the
  // provider-owned state changes.
  function startNewChat() {
    setStaticIds(new Set())
    ctxStartNewChat()
    resetAgent()
    setInput('')
    setAgentMode(false)
    setHistoryOpen(false)
  }

  function openSession(session: ChatSession) {
    setStaticIds(new Set(session.messages.map(m => m.id)))
    ctxOpenSession(session)
    resetAgent()
    setInput('')
    setAgentMode(false)
    setHistoryOpen(false)
  }

  // In agent mode the send button starts an agent session instead of the
  // regular api.chat() call.  We store the user's message here so the
  // completion effect below can persist the full Q&A pair. The chat so far
  // (Quick AI and Agent turns alike) goes with it so a follow-up is read
  // in context.
  async function handleAgentSend(text: string) {
    const msg = text.trim()
    if (!msg) return
    setInput('')
    setLastAgentUserMsg(msg)
    await startSession('CHAT', msg, toChatHistory(messages))
  }

  async function handleConfirmAgent(confirmed: boolean) {
    setConfirmLoading(true)
    try {
      await confirmAction(confirmed)
    } finally {
      setConfirmLoading(false)
    }
  }

  // When the agent session finishes successfully, persist the Q&A pair to the
  // server (via the provider's persistAgentTurn) so it shows up in the
  // sidebar and survives navigation / page reloads / device switches.  After persisting we reset
  // the agent hook so the live agentPhase blocks disappear and the normal
  // messages.map() rendering takes over, which already handles the Agent badge
  // via isAgentMessage / stripAgentPrefix on the stored AGENT_MSG_PREFIX tag.
  // The answer is typed out first (AgentTypingTurn), then saved.
  const [agentTypedText, setAgentTypedText] = useState<string | null>(null)
  const agentAnswerReady = agentPhase === 'completed' && !!agentFinalResponse && !!lastAgentUserMsg
  useEffect(() => {
    if (agentAnswerReady && agentTypedText === agentFinalResponse) {
      persistAgentTurn(lastAgentUserMsg!, agentFinalResponse!, { tools: agentToolNames, ms: agentDurationMs ?? 0 })
      pendingAgentTurn.current = null
      setLastAgentUserMsg(null)
      setAgentTypedText(null)
      resetAgent()
    }
  }, [agentAnswerReady, agentTypedText, agentFinalResponse, lastAgentUserMsg, persistAgentTurn, resetAgent, agentToolNames, agentDurationMs])

  // Leaving the page while the answer is still typing must not lose it.
  const pendingAgentTurn = useRef<(() => void) | null>(null)
  pendingAgentTurn.current = agentAnswerReady
    ? () => persistAgentTurn(lastAgentUserMsg!, agentFinalResponse!, { tools: agentToolNames, ms: agentDurationMs ?? 0 })
    : null
  useEffect(() => () => { pendingAgentTurn.current?.() }, [])
  const finishAgentTyping = useCallback(() => setAgentTypedText(agentFinalResponse ?? null), [agentFinalResponse])

  const isEmpty = isEmptyView
  const agentActive = agentPhase !== 'idle'
  const busy = sending || agentPhase === 'running' || agentPhase === 'awaiting_confirm' || agentAnswerReady
  const groups = useMemo(() => groupSessions(sessions), [sessions])
  const sync = syncPhrase(syncedAt)

  function setMode(agent: boolean) {
    if (agentActive || agent === agentMode) return // don't switch modes mid-session
    if (!agent) resetAgent()
    setAgentMode(agent)
  }

  // The composer stays enabled while an answer is coming so it keeps focus;
  // sending is what's blocked.
  function sendText(raw: string) {
    const text = raw.trim()
    if (!text || busy) return
    if (agentMode) {
      void handleAgentSend(text)
    } else {
      setInput('')
      void handleSend(text)
    }
    textareaRef.current?.focus()
  }

  function submit() { sendText(input) }

  const modeToggle = canUseAgent ? (
    <div className="ch-seg" role="group" aria-label="AI mode">
      <button type="button" className={agentMode ? '' : 'on'} aria-pressed={!agentMode} onClick={() => setMode(false)}>Quick AI</button>
      <button type="button" className={agentMode ? 'on' : ''} aria-pressed={agentMode} onClick={() => setMode(true)} title="Deeper analysis. Changes need your approval.">Agent</button>
    </div>
  ) : null

  const canSend = !busy && input.trim().length > 0

  return (
    <div className="ch-shell" ref={shellRef}>
      {/* Chat history (a drawer on phones) */}
      <aside className={`ch-panel ch-side${historyOpen ? ' open' : ''}`} aria-label="Chat history">
        <button type="button" onClick={startNewChat} className="ch-new"><PlusIcon7 />New chat</button>
        <div className="ch-list">
          {groups.length === 0 ? (
            <p className="ch-none">No chats yet. Ask something and it shows up here.</p>
          ) : groups.map(g => (
            <div key={g.label} className="ch-grp">
              <h2 className="ch-g">{g.label}</h2>
              {g.items.map(s => (
                <button
                  type="button"
                  key={s.id}
                  onClick={() => openSession(s)}
                  className={`ch-it${activeId === s.id ? ' on' : ''}`}
                  aria-current={activeId === s.id ? 'true' : undefined}
                  title={s.title}
                >
                  {s.title}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="ch-foot">
          {canUseAgent && (
            <Link href="/ai/activity" className="ch-act"><PulseIcon />AI Activity</Link>
          )}
          <p className="ch-del"><ClockIcon /><span>Chats delete themselves after 7 days.</span></p>
        </div>
      </aside>
      {historyOpen && <button type="button" className="ch-scrim" onClick={() => setHistoryOpen(false)} aria-label="Close chat history" />}

      {/* Conversation */}
      <section className="ch-panel ch-main" aria-label="Conversation">
        <header className="ch-h">
          <button
            type="button"
            className="ch-hb"
            onClick={() => setHistoryOpen(v => !v)}
            aria-label={historyOpen ? 'Close chat history' : 'Open chat history'}
            aria-expanded={historyOpen}
          >
            <MenuIcon7 />
          </button>
          <div className="ch-hi">
            <h1 className="ch-title">Futurely AI</h1>
            <p className="ch-sub">Reads your classes, grades and upcoming deadlines{sync ? ` ${sync}` : ''}. It can be wrong, so check a number before you act on it.</p>
          </div>
          {modeToggle}
        </header>

        {isEmpty ? (
          <div className="ch-e">
            <h2>What do you want to figure out?</h2>
            <div className="ch-chips">
              {SUGGESTIONS.map(chip => (
                <button type="button" key={chip} onClick={() => sendText(chip)} disabled={busy}>{chip}</button>
              ))}
            </div>
          </div>
        ) : (
          <div className="ch-body" ref={bodyRef} onScroll={onBodyScroll} role="log" aria-live="polite" aria-busy={!!live} aria-label="Conversation">
            <div className="ch-col" ref={colRef}>
              {messages.map((m, idx) => {
                // Index in the key: ids are Date.now()-based and can repeat.
                const key = `${idx}-${m.id}`
                if (m.role === 'user') {
                  return <div key={key} className={`ch-u${staticIds.has(m.id) ? '' : ' enter'}`}>{m.text}</div>
                }
                // Answers already faded in while they were generated, so the
                // finished one replaces the live turn without a second fade.
                const isAgent = isAgentMessage(m.text)
                const showLabel = messages[idx - 1]?.role !== 'ai'
                const latest = idx === messages.length - 1 && !live
                const failed = !!m.error || m.text === LEGACY_ERROR_TEXT
                const body = m.text === LEGACY_ERROR_TEXT ? '' : stripAgentPrefix(m.text)
                return (
                  <article key={key} className={`ch-a${latest ? ' latest' : ''}`}>
                    {showLabel && <div className="ch-nm">Futurely AI{isAgent && <span className="ch-ag">Agent</span>}</div>}
                    {m.steps && !failed && <StepSummary steps={m.steps} />}
                    {body && <div className="ch-md" dangerouslySetInnerHTML={{ __html: renderRichMarkdown(body) }} />}
                    {m.stopped && <p className="ch-stopped">Stopped</p>}
                    {failed ? (
                      <p className="ch-err" role="alert">
                        Something went wrong.
                        {latest && !busy && <> <button type="button" className="ch-retry" onClick={() => void regenerate()}>Retry</button></>}
                      </p>
                    ) : (
                      <AnswerActions
                        text={body}
                        rating={m.rating}
                        canRegenerate={latest && !isAgent && !busy}
                        onRegenerate={() => void regenerate()}
                        onRate={r => rate(m.id, r)}
                        onCopied={() => setStatusText('Copied to clipboard')}
                      />
                    )}
                  </article>
                )
              })}

              {/* Agent session: the question, shown in the chat until the turn is saved */}
              {agentActive && lastAgentUserMsg && <div className="ch-u enter">{lastAgentUserMsg}</div>}

              {/* Agent session: running */}
              {agentPhase === 'running' && (
                <AgentLiveTurn toolNames={agentToolNames} reduced={prefersReducedMotion} onStatus={setStatusText} />
              )}

              {/* Agent session: finished — type the answer out, then it's saved */}
              {agentAnswerReady && (
                <AgentTypingTurn
                  key={agentFinalResponse!}
                  text={agentFinalResponse!}
                  reduced={!!prefersReducedMotion}
                  onDone={finishAgentTyping}
                  onStatus={setStatusText}
                />
              )}

              {/* Agent session: waiting for the student to approve a change */}
              {agentPhase === 'awaiting_confirm' && (
                <article className="ch-a enter">
                  <div className="ch-nm">Futurely AI<span className="ch-ag">Agent</span></div>
                  <div className="ch-md"><p>I will not change anything until you approve.</p></div>
                  {agentPendingConfirm && (
                    <div className="ch-ap" role="alert">
                      <div className="ch-ap-h"><WarnIcon7 />Needs approval</div>
                      <div className="ch-ap-b">
                        <span>{agentPendingConfirm.description}</span>
                        <small>Cancel stops this session.</small>
                      </div>
                      <div className="ch-ap-f">
                        <button type="button" className="ch-btn pri" onClick={() => void handleConfirmAgent(true)} disabled={confirmLoading}>
                          {confirmLoading ? 'Approving' : 'Approve'}
                        </button>
                        <button type="button" className="ch-btn" onClick={() => void handleConfirmAgent(false)} disabled={confirmLoading}>Cancel</button>
                      </div>
                    </div>
                  )}
                </article>
              )}

              {/* Agent session: completed, shown inline until it is persisted and reset */}
              {agentPhase === 'completed' && agentFinalResponse && (
                <article className="ch-a">
                  <div className="ch-nm">Futurely AI<span className="ch-ag">Agent</span></div>
                  <div className="ch-md" dangerouslySetInnerHTML={{ __html: renderRichMarkdown(agentFinalResponse) }} />
                </article>
              )}

              {/* Agent session: error or COPPA block */}
              {(agentPhase === 'failed' || agentPhase === 'coppa_blocked') && (
                <article className="ch-a">
                  <div className="ch-nm">Futurely AI<span className="ch-ag">Agent</span></div>
                  <p className="ch-err" role="alert">
                    {agentPhase === 'coppa_blocked'
                      ? 'This feature requires parental consent. Please ask a parent or guardian to approve AI Check-ins in the Parent Portal.'
                      : (agentErrorMessage ?? 'The AI Agent encountered an error. Please try again.')}
                  </p>
                </article>
              )}

              {/* The answer being generated */}
              {live && (
                <LiveTurn
                  live={live}
                  showLabel={messages[messages.length - 1]?.role !== 'ai'}
                  reduced={prefersReducedMotion}
                  onStatus={setStatusText}
                />
              )}
            </div>
          </div>
        )}

        <p className="ch-sr" aria-live="polite">{statusText}</p>

        <div className="ch-dock">
          {showJump && !isEmpty && (
            <button type="button" className="ch-jump" onClick={jumpToLatest}>Jump to latest ↓</button>
          )}
          <form className="ch-in" onSubmit={e => { e.preventDefault(); submit() }}>
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                // Enter sends, Shift+Enter is a new line. Never send mid-IME composition.
                if (e.key !== 'Enter' || e.shiftKey) return
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                e.preventDefault()
                submit()
              }}
              placeholder={agentMode ? 'Ask the Agent for a deeper look' : 'Ask about a class, a deadline or your plan'}
              aria-label={agentMode ? 'Message the Agent' : 'Message Futurely AI'}
            />
            {live ? (
              <button type="button" className="ch-send ch-stop" onClick={() => { stop(); textareaRef.current?.focus() }} aria-label="Stop answering" title="Stop">
                <StopIcon />
              </button>
            ) : (
              <button type="submit" className="ch-send" disabled={!canSend} aria-label="Send message"><SendIcon7 /></button>
            )}
          </form>
        </div>
      </section>
    </div>
  )
}

export default function AIChatPage() {
  return (
    <Suspense fallback={null}>
      <AIChatInner />
    </Suspense>
  )
}
