'use client'

// The answer while it is being generated: the status line and the streaming
// text. Spec: CHAT_REDESIGN.md sections 4.1 and 4.2.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LiveStage } from '../../../components/providers/AiChatProvider'
import { renderRichMarkdown } from './markdown'

// Each label names the step the backend is actually running (Decision 8).
export const STAGE_LABEL: Record<LiveStage, string> = {
  classifying: 'Reading your question…',
  classes: 'Reading your classes…',
  deadlines: 'Looking at your deadlines…',
  writing: 'Writing…',
}

const SWAP_MS = 180

/**
 * The status on screen, plus the one fading out during the 180ms crossfade.
 * The provider already holds each status for at least 600ms
 * (AiChatProvider, STATUS_HOLD_MS), so `stage` changes at most that often.
 */
export function useStatusSwap(stage: LiveStage): { current: LiveStage; prev: LiveStage | null } {
  const [state, setState] = useState<{ current: LiveStage; prev: LiveStage | null }>({ current: stage, prev: null })
  if (state.current !== stage) setState({ current: stage, prev: state.current })

  useEffect(() => {
    if (!state.prev) return
    const t = setTimeout(() => setState(s => ({ ...s, prev: null })), SWAP_MS)
    return () => clearTimeout(t)
  }, [state.prev])

  return state
}

export function StatusLine({ current, prev }: { current: LiveStage; prev: LiveStage | null }) {
  // The visible line is decorative for screen readers; the page announces the
  // same label once in its own polite live region.
  return (
    <div className="ch-st" aria-hidden="true">
      {prev && <span key={`out-${prev}`} className="ch-st-t out">{STAGE_LABEL[prev]}</span>}
      <span key={current} className={`ch-st-t status-shimmer${prev ? ' in' : ''}`}>{STAGE_LABEL[current]}</span>
    </div>
  )
}

const FADE_MS = 150

/** Wraps the text between DOM-text offsets [start, end) of `root` in fading spans. */
function wrapRange(root: HTMLElement, start: number, end: number, delayMs: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const hits: Array<{ node: Text; from: number; to: number }> = []
  let pos = 0
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const len = n.data.length
    const from = Math.max(start, pos)
    const to = Math.min(end, pos + len)
    if (from < to) hits.push({ node: n, from: from - pos, to: to - pos })
    pos += len
    if (pos >= end) break
  }
  for (const { node, from, to } of hits) {
    const mid = from > 0 ? node.splitText(from) : node
    if (to - from < mid.data.length) mid.splitText(to - from)
    const span = document.createElement('span')
    span.className = 'ch-in-fade'
    span.style.animationDelay = `${-delayMs}ms`
    mid.parentNode?.replaceChild(span, mid)
    span.appendChild(mid)
  }
}

/**
 * Markdown that re-renders as text arrives. Text added in each update fades in
 * over 150ms; a chunk still fading when the next one lands keeps its place in
 * the animation instead of restarting.
 */
export function StreamingMarkdown({ text, reduced }: { text: string; reduced: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const chunks = useRef<Array<{ start: number; at: number }>>([])
  const shown = useRef(0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.innerHTML = renderRichMarkdown(text)
    if (reduced) return
    const total = el.textContent?.length ?? 0
    const now = performance.now()
    if (total > shown.current) chunks.current.push({ start: shown.current, at: now })
    shown.current = total
    chunks.current = chunks.current.filter(c => now - c.at < FADE_MS && c.start < total)
    chunks.current.forEach((c, i) => {
      const end = chunks.current[i + 1]?.start ?? total
      if (end > c.start) wrapRange(el, c.start, end, now - c.at)
    })
  }, [text, reduced])

  return <div ref={ref} className="ch-md" />
}
