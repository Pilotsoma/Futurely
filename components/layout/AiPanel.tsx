'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AGENT_MSG_PREFIX, useAiChat, type Msg } from '@/components/providers/AiChatProvider'

// A failed answer keeps any text that arrived; the panel adds the error line.
function panelText(m: Msg): string {
  const text = m.text.replace(AGENT_MSG_PREFIX, '')
  if (!m.error) return text
  return text ? `${text}\n\nSomething went wrong. Please try again.` : 'Something went wrong. Please try again.'
}
import { renderChatMarkdown } from '@/lib/chatMarkdown'
import { AiSymbol, ChevIcon7, CloseIcon7, SendIcon7 } from '@/components/v7/icons'

const SUGGESTIONS = [
  'What should I do first tonight?',
  'Which class should I focus on this week?',
  'Am I on track for finals week?',
]

/**
 * Floating Futurely AI button plus its side chat panel. It shares state with
 * the full /ai page through AiChatProvider, so "Open full chat" continues the
 * same conversation.
 */
export default function AiPanel({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { messages, sending, live, handleSend } = useAiChat()
  const [input, setInput] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const fabRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)

  // Focus the composer on open, return focus to the button on close.
  useEffect(() => {
    if (open) inputRef.current?.focus()
    else if (wasOpen.current) fabRef.current?.focus()
    wasOpen.current = open
  }, [open])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, sending, open, live?.text])

  function send(text: string) {
    const t = text.trim()
    if (!t || sending) return
    setInput('')
    void handleSend(t)
  }

  return (
    <>
      {open && (
        <div className="t7-chat" id="t7-chat" role="dialog" aria-label="Futurely AI">
          <div className="t7-chat-h">
            <span className="sym"><AiSymbol /></span>
            <b>Futurely AI</b>
            <span className="grow" />
            <Link href="/ai" className="t7-ofc" onClick={onClose}>Open full chat<ChevIcon7 /></Link>
            <button type="button" className="t7-x" onClick={onClose} aria-label="Close"><CloseIcon7 /></button>
          </div>
          <div className="t7-chat-b" ref={listRef} aria-live="polite" aria-busy={sending}>
            {messages.length === 0 ? (
              <>
                <p>Uses AI. It can read your classes, grades and deadlines. It can be wrong, so check a number in Classes before you act on it.</p>
                <h4>You could ask</h4>
                <div className="t7-sug">
                  {SUGGESTIONS.map(s => (
                    <button type="button" key={s} onClick={() => send(s)}>{s}</button>
                  ))}
                </div>
              </>
            ) : (
              <>
                {messages.map(m => (
                  m.role === 'user'
                    ? <div key={m.id} className="t7-msg u">{m.text}</div>
                    : <div key={m.id} className="t7-msg a" dangerouslySetInnerHTML={{ __html: renderChatMarkdown(panelText(m)) }} />
                ))}
                {/* The answer as it is revealed word by word; "Thinking" until the first words. */}
                {sending && (live?.text
                  ? <div className="t7-msg a" dangerouslySetInnerHTML={{ __html: renderChatMarkdown(live.text) }} />
                  : <div className="t7-msg a wait">Thinking</div>)}
              </>
            )}
          </div>
          <form className="t7-chat-f" onSubmit={e => { e.preventDefault(); send(input) }}>
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="Ask about a class, a deadline or your plan"
              aria-label="Message Futurely AI"
            />
            <button type="submit" aria-label="Send" disabled={sending || !input.trim()}><SendIcon7 /></button>
          </form>
        </div>
      )}
      <button
        ref={fabRef}
        type="button"
        className="t7-fab"
        onClick={onToggle}
        aria-label="Open Futurely AI"
        aria-expanded={open}
        aria-controls="t7-chat"
      >
        <AiSymbol />
      </button>
    </>
  )
}
