'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import '@/app/(app)/ai/chat.css'
import './ai-panel.css'
import { AGENT_MSG_PREFIX, useAiChat, type LiveAnswer } from '@/components/providers/AiChatProvider'
import { renderRichMarkdown } from '@/app/(app)/ai/markdown'
import { StatusLine, StreamingMarkdown, useStatusSwap } from '@/app/(app)/ai/live'
import { AnswerActions, StepSummary } from '@/app/(app)/ai/answer'
import { ChatComposer } from '@/app/(app)/ai/composer'
import { usePerformanceMode } from '@/lib/performanceMode'
import { CloseIcon7 } from '@/components/v7/icons'

// Failed answers saved before the error flag existed carry this text instead.
const LEGACY_ERROR_TEXT = 'Something went wrong. Please try again.'

/** Three questions that fit the page the student is on. */
function suggestionsFor(pathname: string): string[] {
  if (pathname.startsWith('/grades')) return [
    'Which class is pulling my GPA down?',
    'What do I need on my next test to raise my lowest grade?',
    'How have my grades changed this semester?',
  ]
  if (pathname.startsWith('/planner')) return [
    "What's due this week?",
    'What should I do first tonight?',
    'Am I behind on anything?',
  ]
  if (pathname.startsWith('/colleges') || pathname.startsWith('/roadmap')) return [
    'Which colleges on my list fit my GPA?',
    'What can I do this year to strengthen my applications?',
    'Am I on track to graduate?',
  ]
  return [
    'What should I focus on today?',
    'Which class needs the most attention?',
    "What's due this week?",
  ]
}

// ⌘K on Apple devices, Ctrl+K elsewhere. Read after hydration, so the server
// render and the first client render agree.
const noopSubscribe = () => () => {}
function useIsApple(): boolean | null {
  return useSyncExternalStore(
    noopSubscribe,
    () => /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent),
    () => null,
  )
}

/** The myFuturely "F" mark. */
function FMark({ size }: { size: number }) {
  return <Image src="/logo.png" alt="" width={Math.round(size * 1706 / 2048)} height={size} className="fa-mark" />
}

const ExpandIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
  </svg>
)

const ArrowIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 8h10M9 4l4 4-4 4" />
  </svg>
)

/** The answer being generated: streamed text, then the status line under it. */
function LiveTurn({ live, reduced, onStatus }: { live: LiveAnswer; reduced: boolean; onStatus: (label: string) => void }) {
  const status = useStatusSwap(live.statusLabel)
  useEffect(() => { onStatus(status.current) }, [status.current, onStatus])
  return (
    <article className="ch-a enter">
      {live.text && <StreamingMarkdown text={live.text} reduced={reduced} />}
      <StatusLine current={status.current} prev={reduced ? null : status.prev} />
    </article>
  )
}

/**
 * Floating Futurely AI launcher plus its chat panel. It shares state with the
 * full /ai page through AiChatProvider, so expanding to the full chat
 * continues the same conversation. ⌘K / Ctrl+K toggles it; Esc closes it.
 */
export default function AiPanel({ open, onToggle, onClose, firstName }: {
  open: boolean
  onToggle: () => void
  onClose: () => void
  firstName?: string | null
}) {
  const { messages, sending, live, stop, regenerate, rate, handleSend } = useAiChat()
  const pathname = usePathname()
  const [input, setInput] = useState('')
  const [statusText, setStatusText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const colRef = useRef<HTMLDivElement>(null)
  const launcherRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  const atBottom = useRef(true)
  const isApple = useIsApple()
  const osReduced = useReducedMotion()
  const appReduced = usePerformanceMode()
  const reduced = !!osReduced || appReduced

  // Focus the composer on open, return focus to the launcher on close.
  useEffect(() => {
    if (open) textareaRef.current?.focus()
    else if (wasOpen.current) launcherRef.current?.focus()
    wasOpen.current = open
  }, [open])

  // ⌘K / Ctrl+K toggles the panel from anywhere; Esc closes it.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onToggle()
      } else if (open && e.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onToggle, onClose])

  // Follow the conversation while the reader is at the bottom.
  const isEmpty = messages.length === 0 && !live
  useEffect(() => {
    const el = bodyRef.current
    const col = colRef.current
    if (!open || !el || !col) return
    atBottom.current = true
    el.scrollTop = el.scrollHeight
    const ro = new ResizeObserver(() => { if (atBottom.current) el.scrollTop = el.scrollHeight })
    ro.observe(col)
    return () => ro.disconnect()
  }, [open, isEmpty])

  const lastRole = messages[messages.length - 1]?.role
  useEffect(() => { if (lastRole === 'user') atBottom.current = true }, [lastRole, messages.length])
  useEffect(() => { if (!live) setStatusText('') }, [live])

  function onBodyScroll() {
    const el = bodyRef.current
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 60
  }

  function send(text: string) {
    const t = text.trim()
    if (!t || sending) return
    setInput('')
    void handleSend(t)
    textareaRef.current?.focus()
  }

  const greeting = firstName ? `Hi ${firstName}, what can I help with?` : 'Hi, what can I help with?'
  const hint = isApple === null ? null : isApple ? '⌘K' : 'Ctrl K'
  const shortcutLabel = isApple === null ? undefined : isApple ? 'Meta+K' : 'Control+K'

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            key="panel"
            className="fa-panel"
            id="fa-panel"
            role="dialog"
            aria-label="Futurely AI"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: reduced ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformOrigin: 'bottom right' }}
          >
            <header className="fa-h">
              <FMark size={20} />
              <h2 className="fa-title">Futurely AI</h2>
              <Link href="/ai" className="fa-ib" onClick={onClose} aria-label="Open full chat" title="Open full chat">
                <ExpandIcon />
              </Link>
              <button type="button" className="fa-ib" onClick={onClose} aria-label="Close Futurely AI" title="Close (Esc)">
                <CloseIcon7 />
              </button>
            </header>

            {isEmpty ? (
              <div className="fa-empty">
                <p className="fa-hi">{greeting}</p>
                <div className="fa-sug">
                  {suggestionsFor(pathname).map(s => (
                    <button type="button" key={s} onClick={() => send(s)} disabled={sending}>
                      <span>{s}</span><ArrowIcon />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="fa-body" ref={bodyRef} onScroll={onBodyScroll} role="log" aria-live="polite" aria-busy={!!live} aria-label="Conversation">
                <div className="fa-col" ref={colRef}>
                  {messages.map((m, idx) => {
                    const key = `${idx}-${m.id}`
                    if (m.role === 'user') return <div key={key} className="ch-u">{m.text}</div>
                    const isAgent = m.text.startsWith(AGENT_MSG_PREFIX)
                    const latest = idx === messages.length - 1 && !live
                    const failed = !!m.error || m.text === LEGACY_ERROR_TEXT
                    const body = m.text === LEGACY_ERROR_TEXT ? '' : m.text.replace(AGENT_MSG_PREFIX, '')
                    return (
                      <article key={key} className={`ch-a${latest ? ' latest' : ''}`}>
                        {m.steps && !failed && <StepSummary steps={m.steps} />}
                        {body && <div className="ch-md" dangerouslySetInnerHTML={{ __html: renderRichMarkdown(body) }} />}
                        {m.stopped && <p className="ch-stopped">Stopped</p>}
                        {failed ? (
                          <p className="ch-err" role="alert">
                            Something went wrong.
                            {latest && !sending && <> <button type="button" className="ch-retry" onClick={() => void regenerate()}>Retry</button></>}
                          </p>
                        ) : (
                          <AnswerActions
                            text={body}
                            rating={m.rating}
                            canRegenerate={latest && !isAgent && !sending}
                            onRegenerate={() => void regenerate()}
                            onRate={r => rate(m.id, r)}
                            onCopied={() => setStatusText('Copied to clipboard')}
                          />
                        )}
                      </article>
                    )
                  })}
                  {live && <LiveTurn live={live} reduced={reduced} onStatus={setStatusText} />}
                </div>
              </div>
            )}

            <p className="ch-sr" aria-live="polite">{statusText}</p>

            <div className="fa-dock">
              <ChatComposer
                value={input}
                onChange={setInput}
                onSubmit={() => send(input)}
                canSend={!sending && input.trim().length > 0}
                answering={!!live}
                onStop={stop}
                placeholder="Ask about a class, a deadline or your plan"
                label="Message Futurely AI"
                textareaRef={textareaRef}
                maxHeight={144}
                className="fa-in"
              />
              <p className="fa-note">AI can make mistakes. Check numbers in Classes.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <button
        ref={launcherRef}
        type="button"
        className={`fa-launch${open ? ' hide' : ''}`}
        onClick={onToggle}
        aria-label="Ask Futurely"
        aria-keyshortcuts={shortcutLabel}
        aria-expanded={open}
        aria-controls="fa-panel"
        aria-hidden={open || undefined}
        tabIndex={open ? -1 : 0}
      >
        <FMark size={18} />
        <span>Ask Futurely</span>
        {hint && <kbd className="fa-kbd" aria-hidden="true">{hint}</kbd>}
      </button>
    </>
  )
}
