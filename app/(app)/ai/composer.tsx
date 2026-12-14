'use client'

// The chat composer, shared by the full Futurely AI page and the floating
// panel: a textarea that grows with its text, Enter to send, Shift+Enter for a
// new line, and a round Send button that turns into Stop while an answer comes.

import { useEffect, type RefObject } from 'react'
import { SendIcon7 } from '../../../components/v7/icons'

const StopIcon = () => (
  <svg viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" rx="2.5" fill="currentColor" /></svg>
)

export function ChatComposer({ value, onChange, onSubmit, canSend, answering, onStop, placeholder, label, textareaRef, maxHeight = 172, className }: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  canSend: boolean
  /** An answer is being generated: show Stop in place of Send. */
  answering: boolean
  onStop: () => void
  placeholder: string
  label: string
  textareaRef: RefObject<HTMLTextAreaElement | null>
  /** The textarea grows up to this height, then scrolls. */
  maxHeight?: number
  className?: string
}) {
  // Auto-grow the textarea up to maxHeight, then scroll internally.
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
  }, [value, maxHeight, textareaRef])

  return (
    <form className={`ch-in${className ? ` ${className}` : ''}`} onSubmit={e => { e.preventDefault(); onSubmit() }}>
      <textarea
        ref={textareaRef}
        rows={1}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          // Enter sends, Shift+Enter is a new line. Never send mid-IME composition.
          if (e.key !== 'Enter' || e.shiftKey) return
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          e.preventDefault()
          onSubmit()
        }}
        style={{ maxHeight }}
        placeholder={placeholder}
        aria-label={label}
      />
      {answering ? (
        <button type="button" className="ch-send ch-stop" onClick={() => { onStop(); textareaRef.current?.focus() }} aria-label="Stop answering" title="Stop">
          <StopIcon />
        </button>
      ) : (
        <button type="submit" className="ch-send" disabled={!canSend} aria-label="Send message"><SendIcon7 /></button>
      )}
    </form>
  )
}
