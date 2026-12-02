'use client'

import { useEffect, useMemo, useRef, useState, Suspense } from 'react'
import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import './chat.css'
import { api } from '../../../lib/api'
import { renderChatMarkdown } from '../../../lib/chatMarkdown'
import { usePerformanceMode } from '../../../lib/performanceMode'
import { useAiChat, AGENT_MSG_PREFIX, type ChatSession } from '../../../components/providers/AiChatProvider'
import { useAgentSession } from '../../../components/agent/useAgentSession'
import { AiSymbol, MenuIcon7, PlusIcon7, SendIcon7, WarnIcon7 } from '../../../components/v7/icons'

const CHIPS = [
  'What is my GPA?',
  'Upcoming assignments?',
  'College prep advice',
  'Study tips for finals',
  'Weakest subject?',
]

// Rendering helpers. AGENT_MSG_PREFIX is imported from AiChatProvider so
// the stored tag and the detection logic always stay in sync.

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

const PulseIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
  </svg>
)

const Sym = () => <span className="ch-sym" aria-hidden="true"><AiSymbol /></span>

function AIChatInner() {
  const {
    sessions,
    activeId,
    messages,
    sending,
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
      const cached = JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { role?: string } | null
      setCanUseAgent(cached?.role === 'DEV' || cached?.role === 'ADMIN')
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
    startSession,
    confirmAction,
    reset: resetAgent,
  } = useAgentSession()

  // Read and immediately clear the curtain-enter flag written by the dashboard
  // when the user submits a query via AiBar. When set, the page rises from below
  // to continue the upward-sweep motion started by the dashboard exit animation.
  // Lazy initializer runs once on first client render, safe for SSR.
  const [curtainEnter] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    const flag = sessionStorage.getItem('ai_curtain_enter') === '1'
    if (flag) sessionStorage.removeItem('ai_curtain_enter')
    return flag
  })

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
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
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

  // Keep the newest turn in view. Scrolls the conversation only, never the page.
  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const t = setTimeout(() => el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion ? 'auto' : 'smooth' }), 60)
    return () => clearTimeout(t)
  }, [messages.length, sending, agentPhase, prefersReducedMotion])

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
    ctxStartNewChat()
    resetAgent()
    setInput('')
    setAgentMode(false)
    setHistoryOpen(false)
  }

  function openSession(session: ChatSession) {
    ctxOpenSession(session)
    resetAgent()
    setInput('')
    setAgentMode(false)
    setHistoryOpen(false)
  }

  // In agent mode the send button starts an agent session instead of the
  // regular api.chat() call.  We store the user's message here so the
  // completion effect below can persist the full Q&A pair.
  async function handleAgentSend(text: string) {
    const msg = text.trim()
    if (!msg) return
    setInput('')
    setLastAgentUserMsg(msg)
    await startSession('CHAT', msg)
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
  useEffect(() => {
    if (agentPhase === 'completed' && agentFinalResponse && lastAgentUserMsg) {
      persistAgentTurn(lastAgentUserMsg, agentFinalResponse)
      setLastAgentUserMsg(null)
      resetAgent()
    }
  }, [agentPhase, agentFinalResponse, lastAgentUserMsg, persistAgentTurn, resetAgent])

  const isEmpty = messages.length === 0 && agentPhase === 'idle' && !sending
  const agentActive = agentPhase !== 'idle'
  const busy = sending || agentPhase === 'running' || agentPhase === 'awaiting_confirm'
  const groups = useMemo(() => groupSessions(sessions), [sessions])
  const sync = syncPhrase(syncedAt)

  function setMode(agent: boolean) {
    if (agentActive || agent === agentMode) return // don't switch modes mid-session
    if (!agent) resetAgent()
    setAgentMode(agent)
  }

  function submit() {
    const text = input.trim()
    if (!text || busy) return
    if (agentMode) {
      void handleAgentSend(text)
    } else {
      setInput('')
      void handleSend(text)
    }
  }

  // Curtain-rise entry: when coming from dashboard AiBar submit, the page rises
  // from below to continue the upward sweep. Otherwise a simple fade suffices.
  const shellInitial = curtainEnter && !prefersReducedMotion
    ? { y: 56, opacity: 0 }
    : { opacity: 0 }
  const shellTransition = curtainEnter && !prefersReducedMotion
    ? { duration: 0.48, ease: [0.19, 1, 0.22, 1] as [number, number, number, number] }
    : { duration: 0.22, ease: 'easeOut' as const }

  const modeToggle = canUseAgent ? (
    <div className="t7-vs ch-mode" role="group" aria-label="AI mode">
      <button type="button" className={agentMode ? '' : 'on'} aria-pressed={!agentMode} onClick={() => setMode(false)}>Quick AI</button>
      <button type="button" className={agentMode ? 'on' : ''} aria-pressed={agentMode} onClick={() => setMode(true)} title="Deeper analysis. Changes need your approval.">Agent</button>
    </div>
  ) : null

  return (
    <motion.div
      className="ch-shell"
      initial={shellInitial}
      animate={{ y: 0, opacity: 1 }}
      transition={shellTransition}
    >
      {/* Chat history (a drawer on phones) */}
      <aside className={`t7-panel ch-side${historyOpen ? ' open' : ''}`} aria-label="Chat history">
        <button type="button" onClick={startNewChat} className="t7-btn pri ch-new"><PlusIcon7 />New chat</button>
        <div className="ch-list">
          {groups.length === 0 ? (
            <p className="ch-none">No chats yet. Ask something and it shows up here.</p>
          ) : groups.map(g => (
            <div key={g.label}>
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
      <section className="t7-panel ch-main" aria-label="Conversation">
        <header className={`ch-h${isEmpty ? ' bare' : ''}${isEmpty && !canUseAgent ? ' nodesk' : ''}`}>
          <button
            type="button"
            className="t7-x ch-hb"
            onClick={() => setHistoryOpen(v => !v)}
            aria-label={historyOpen ? 'Close chat history' : 'Open chat history'}
            aria-expanded={historyOpen}
          >
            <MenuIcon7 />
          </button>
          <div className="ch-hi">
            <Sym />
            <div>
              <h1 className="ch-title">Futurely AI</h1>
              <span className="ch-sub">Reads your classes, deadlines and plan{sync ? ` ${sync}` : ''}. It can be wrong, so check a number before you act on it.</span>
            </div>
          </div>
          {modeToggle}
        </header>

        {isEmpty ? (
          <div className="ch-e">
            <Sym />
            <h1>Ask about tonight, a class or your plan.</h1>
            <p>Uses AI. Reads your classes and grades, this week&apos;s deadlines and your study plan{sync ? `, ${sync}` : ''}.</p>
            <div className="t7-sug">
              {CHIPS.map(chip => (
                <button type="button" key={chip} onClick={() => void handleSend(chip)} disabled={sending}>{chip}</button>
              ))}
            </div>
          </div>
        ) : (
          <div className="ch-body" ref={bodyRef} role="log" aria-live="polite" aria-label="Conversation">
            {messages.map(m => {
              const isAgent = m.role === 'ai' && isAgentMessage(m.text)
              const displayText = isAgent ? stripAgentPrefix(m.text) : m.text
              if (m.role === 'user') return <div key={m.id} className="ch-u ch-row">{displayText}</div>
              return (
                <div key={m.id} className="ch-a ch-row">
                  <Sym />
                  <div>
                    <div className="nm">Futurely AI{isAgent && <span className="ch-ag">Agent</span>}</div>
                    <div className="tx" dangerouslySetInnerHTML={{ __html: renderChatMarkdown(displayText) }} />
                  </div>
                </div>
              )
            })}

            {/* Agent session: running */}
            {agentPhase === 'running' && (
              <div className="ch-a ch-row">
                <Sym />
                <div>
                  <div className="nm">Futurely AI<span className="ch-ag">Agent</span></div>
                  <div className="tx wait" aria-label="The Agent is working"><span className="ch-spin" aria-hidden="true" />Thinking</div>
                </div>
              </div>
            )}

            {/* Agent session: waiting for the student to approve a change */}
            {agentPhase === 'awaiting_confirm' && (
              <div className="ch-a ch-row">
                <Sym />
                <div>
                  <div className="nm">Futurely AI<span className="ch-ag">Agent</span></div>
                  <div className="tx">I will not change anything until you approve.</div>
                  {agentPendingConfirm && (
                    <div className="ch-ap" role="alert">
                      <div className="ch-ap-h"><WarnIcon7 />Needs approval</div>
                      <div className="ch-ap-b">
                        <span>{agentPendingConfirm.description}</span>
                        <small>Cancel stops this session.</small>
                      </div>
                      <div className="ch-ap-f">
                        <button type="button" className="t7-btn pri" onClick={() => void handleConfirmAgent(true)} disabled={confirmLoading}>
                          {confirmLoading ? 'Approving' : 'Approve'}
                        </button>
                        <button type="button" className="t7-btn" onClick={() => void handleConfirmAgent(false)} disabled={confirmLoading}>Cancel</button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Agent session: completed, shown inline until it is persisted and reset */}
            {agentPhase === 'completed' && agentFinalResponse && (
              <div className="ch-a ch-row">
                <Sym />
                <div>
                  <div className="nm">Futurely AI<span className="ch-ag">Agent</span></div>
                  <div className="tx" dangerouslySetInnerHTML={{ __html: renderChatMarkdown(agentFinalResponse) }} />
                </div>
              </div>
            )}

            {/* Agent session: error or COPPA block */}
            {(agentPhase === 'failed' || agentPhase === 'coppa_blocked') && (
              <div className="ch-a ch-row">
                <Sym />
                <div>
                  <div className="nm">Futurely AI<span className="ch-ag">Agent</span></div>
                  <div className="tx err" role="alert">
                    {agentPhase === 'coppa_blocked'
                      ? 'This feature requires parental consent. Please ask a parent or guardian to approve AI Check-ins in the Parent Portal.'
                      : (agentErrorMessage ?? 'The AI Agent encountered an error. Please try again.')}
                  </div>
                </div>
              </div>
            )}

            {sending && (
              <div className="ch-a ch-row">
                <Sym />
                <div>
                  <div className="nm">Futurely AI</div>
                  <div className="tx" aria-label="Futurely AI is thinking"><span className="ch-dots" aria-hidden="true"><i /><i /><i /></span></div>
                </div>
              </div>
            )}
          </div>
        )}

        <form className="ch-f" onSubmit={e => { e.preventDefault(); submit() }}>
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submit()
              }
            }}
            placeholder={agentMode ? 'Ask the Agent for a deeper look' : 'Ask about a class, a deadline or your plan'}
            disabled={busy}
            aria-label={agentMode ? 'Message the Agent' : 'Message Futurely AI'}
          />
          <button type="submit" disabled={busy || !input.trim()} aria-label="Send message"><SendIcon7 /></button>
        </form>
      </section>
    </motion.div>
  )
}

export default function AIChatPage() {
  return (
    <Suspense fallback={null}>
      <AIChatInner />
    </Suspense>
  )
}
