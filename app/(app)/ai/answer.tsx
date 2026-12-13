'use client'

// What sits around a finished answer: the step summary above it and the
// actions row under it. Spec: CHAT_REDESIGN.md sections 5.1 and 5.2.

import { useEffect, useId, useState } from 'react'
import type { Msg } from '../../../components/providers/AiChatProvider'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * "Read 6 classes and 5 deadlines · 2.0s". Only for personalized answers, and
 * only from the counts the backend reported for that answer (Decision 8).
 */
export function StepSummary({ steps }: { steps: NonNullable<Msg['steps']> }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const secs = `${(steps.ms / 1000).toFixed(1)}s`
  const lines = [
    'Read your question',
    steps.classes ? `Read ${plural(steps.classes, 'class', 'classes')} and their grades` : 'Looked for your classes (none on record)',
    steps.deadlines ? `Looked at ${plural(steps.deadlines, 'upcoming deadline', 'upcoming deadlines')}` : 'Looked for upcoming deadlines (none pending)',
    'Wrote the answer',
  ]
  return (
    <div className="ch-sum">
      <button type="button" className="ch-sum-b" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
        Read {plural(steps.classes, 'class', 'classes')} and {plural(steps.deadlines, 'deadline', 'deadlines')} · {secs}
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5" /></svg>
      </button>
      <div className={`ch-sum-p${open ? ' open' : ''}`} id={id}>
        <ul inert={!open}>
          {lines.map(l => <li key={l}>{l}</li>)}
        </ul>
      </div>
    </div>
  )
}

const Icon = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const CopyIcon = () => <Icon><rect x="5.5" y="5.5" width="8" height="8" rx="1.8" /><path d="M10.5 3.5v-.3A1.7 1.7 0 0 0 8.8 1.5H4.2a1.7 1.7 0 0 0-1.7 1.7v4.6a1.7 1.7 0 0 0 1.7 1.7h.3" /></Icon>
const CheckIcon = () => <Icon><path d="m3.5 8.5 3 3 6-7" /></Icon>
const RegenIcon = () => <Icon><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" /><path d="M13.5 2.5v3h-3" /></Icon>
const ThumbUpIcon = ({ on }: { on: boolean }) => (
  <Icon><path d="M5 7v6.5H3a.5.5 0 0 1-.5-.5V7.5A.5.5 0 0 1 3 7h2Zm0 0 2.6-4.6a1.2 1.2 0 0 1 2.2.8L9.3 6h3a1.5 1.5 0 0 1 1.5 1.8l-.9 4.5a1.5 1.5 0 0 1-1.5 1.2H5" fill={on ? 'currentColor' : 'none'} /></Icon>
)
const ThumbDownIcon = ({ on }: { on: boolean }) => (
  <Icon><path d="M11 9V2.5h2a.5.5 0 0 1 .5.5v5.5a.5.5 0 0 1-.5.5h-2Zm0 0-2.6 4.6a1.2 1.2 0 0 1-2.2-.8L6.7 10h-3a1.5 1.5 0 0 1-1.5-1.8l.9-4.5a1.5 1.5 0 0 1 1.5-1.2H11" fill={on ? 'currentColor' : 'none'} /></Icon>
)

/** Copy, Regenerate (latest answer only), thumbs up and down. */
export function AnswerActions({ text, rating, canRegenerate, onRegenerate, onRate, onCopied }: {
  text: string
  rating: Msg['rating']
  canRegenerate: boolean
  onRegenerate?: () => void
  onRate: (rating: 'up' | 'down' | null) => void
  onCopied: () => void
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      onCopied()
    } catch { /* clipboard blocked: leave the icon as it was */ }
  }

  return (
    <div className="ch-acts" role="group" aria-label="Answer actions">
      {text && (
        <button type="button" className={`ch-act${copied ? ' tip-on' : ''}`} onClick={() => void copy()}
          aria-label={copied ? 'Copied' : 'Copy answer'} data-tip={copied ? 'Copied' : 'Copy'}>
          {copied ? <CheckIcon /> : <CopyIcon />}
        </button>
      )}
      {canRegenerate && onRegenerate && (
        <button type="button" className="ch-act" onClick={onRegenerate} aria-label="Regenerate answer" data-tip="Regenerate">
          <RegenIcon />
        </button>
      )}
      <button type="button" className={`ch-act${rating === 'up' ? ' on' : ''}`} onClick={() => onRate(rating === 'up' ? null : 'up')}
        aria-label="Good answer" aria-pressed={rating === 'up'} data-tip="Good answer">
        <ThumbUpIcon on={rating === 'up'} />
      </button>
      <button type="button" className={`ch-act${rating === 'down' ? ' on' : ''}`} onClick={() => onRate(rating === 'down' ? null : 'down')}
        aria-label="Bad answer" aria-pressed={rating === 'down'} data-tip="Bad answer">
        <ThumbDownIcon on={rating === 'down'} />
      </button>
    </div>
  )
}
