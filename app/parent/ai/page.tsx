'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../../lib/api'
import { renderChatMarkdown } from '../../../lib/chatMarkdown'
import { AiSymbol, PlusIcon7, SendIcon7 } from '../../../components/v7/icons'

interface Msg { id: string; role: 'user' | 'ai'; text: string }

interface ChatSession {
  id: string
  title: string
  messages: Msg[]
  createdAt: number
  updatedAt: number
}

const CHIPS = [
  'How is my child doing overall?',
  'Any at-risk grades?',
  'What assignments are overdue?',
  'College readiness tips',
  'How to improve GPA?',
]

const STORAGE_KEY = 'ns_parent_ai_sessions'
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000

function loadSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const all: ChatSession[] = JSON.parse(raw)
    const cutoff = Date.now() - SESSION_TTL
    return all.filter(s => s.createdAt >= cutoff)
  } catch {
    return []
  }
}

function saveSessions(sessions: ChatSession[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions)) } catch {}
}

function newSessionId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function formatSessionDate(ts: number): string {
  const diffDays = Math.floor((Date.now() - ts) / 86400000)
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default function ParentAIChatPage() {
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [input, setInput]       = useState('')
  const [sending, setSending]   = useState(false)
  const [histOpen, setHistOpen] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const loaded = loadSessions()
    setSessions(loaded)
    saveSessions(loaded)
  }, [])

  useEffect(() => {
    const el = bodyRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [messages.length, sending])

  function startNewChat() {
    setActiveId(null); setMessages([]); setInput(''); setHistOpen(false)
  }

  function openSession(session: ChatSession) {
    setActiveId(session.id); setMessages(session.messages); setInput(''); setHistOpen(false)
  }

  function persistMessages(msgs: Msg[], sessionId: string, title: string) {
    setSessions(prev => {
      const exists = prev.some(s => s.id === sessionId)
      const next = exists
        ? prev.map(s => s.id === sessionId ? { ...s, messages: msgs, updatedAt: Date.now() } : s)
        : [{ id: sessionId, title, messages: msgs, createdAt: Date.now(), updatedAt: Date.now() }, ...prev]
      saveSessions(next)
      return next
    })
  }

  const handleSend = useCallback(async function handleSend(text?: string) {
    const msg = (text ?? input).trim()
    if (!msg || sending) return
    setInput('')

    const userMsg: Msg = { id: Date.now().toString(), role: 'user', text: msg }
    const withUser = [...messages, userMsg]
    setMessages(withUser)
    setSending(true)

    let sessionId = activeId
    let sessionTitle = msg.length > 40 ? msg.slice(0, 40) + '...' : msg
    if (!sessionId) {
      sessionId = newSessionId()
      setActiveId(sessionId)
    } else {
      const existing = sessions.find(s => s.id === sessionId)
      if (existing) sessionTitle = existing.title
    }

    try {
      const history = messages.slice(-10).map(m => ({ role: m.role === 'ai' ? 'assistant' as const : 'user' as const, content: m.text }))
      const { reply } = await api.chat(msg, history)
      const finalMsgs = [...withUser, { id: (Date.now() + 1).toString(), role: 'ai' as const, text: reply }]
      setMessages(finalMsgs)
      persistMessages(finalMsgs, sessionId, sessionTitle)
    } catch {
      const finalMsgs = [...withUser, { id: (Date.now() + 1).toString(), role: 'ai' as const, text: 'Something went wrong. Please try again.' }]
      setMessages(finalMsgs)
      persistMessages(finalMsgs, sessionId, sessionTitle)
    } finally {
      setSending(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, sending, messages, sessions, activeId])

  const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)

  return (
    <div className="pa-ai">
      <aside className={`t7-panel pa-side${histOpen ? ' open' : ''}`} aria-label="Chat history">
        <button type="button" className="t7-btn pri pa-new" onClick={startNewChat}><PlusIcon7 />New chat</button>
        <h2 className="pa-g">Recent</h2>
        <div className="pa-hist">
          {sorted.length === 0 ? (
            <p className="pa-note">No chats yet. Ask something and it shows up here.</p>
          ) : sorted.map(s => (
            <button
              key={s.id}
              type="button"
              onClick={() => openSession(s)}
              className={activeId === s.id ? 'on' : undefined}
              aria-current={activeId === s.id ? 'true' : undefined}
            >
              <span>{s.title}</span><small>{formatSessionDate(s.updatedAt)}</small>
            </button>
          ))}
        </div>
        <p className="pa-fine">Chats delete themselves after 7 days. For one student, open their report and use Ask AI.</p>
      </aside>

      <section className="t7-panel pa-chat" aria-label="Conversation">
        <header className="pa-chat-h">
          <span className="pa-sym" aria-hidden="true"><AiSymbol /></span>
          <div>
            <h1>Futurely AI</h1>
            <p>Parent advisor. It can be wrong, so check a number before you act on it.</p>
          </div>
          <button type="button" className="t7-btn sm pa-histb" aria-expanded={histOpen} onClick={() => setHistOpen(v => !v)}>
            {histOpen ? 'Hide history' : 'History'}
          </button>
        </header>

        <div className="pa-chat-b" ref={bodyRef} role="log" aria-live="polite">
          {messages.length === 0 && (
            <div className="pa-chat-e">
              <h2>How can I help today?</h2>
              <p>Ask about grades, college planning or ways to support your child.</p>
              <div className="t7-sug">
                {CHIPS.map(chip => (
                  <button key={chip} type="button" onClick={() => void handleSend(chip)} disabled={sending}>{chip}</button>
                ))}
              </div>
            </div>
          )}
          {messages.map(m => (
            m.role === 'ai'
              ? <div key={m.id} className="t7-msg a" dangerouslySetInnerHTML={{ __html: renderChatMarkdown(m.text) }} />
              : <div key={m.id} className="t7-msg u">{m.text}</div>
          ))}
          {sending && <div className="t7-msg a wait">Thinking...</div>}
        </div>

        <form className="pa-f" onSubmit={e => { e.preventDefault(); void handleSend() }}>
          <input
            className="t7-in"
            value={input}
            onChange={e => setInput(e.target.value)}
            placeholder="Ask about your child's classes"
            aria-label="Message Futurely AI"
            disabled={sending}
          />
          <button type="submit" disabled={sending || !input.trim()} aria-label="Send"><SendIcon7 /></button>
        </form>
      </section>
    </div>
  )
}
