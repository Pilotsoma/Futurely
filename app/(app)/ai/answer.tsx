'use client'

// What sits around a finished answer: the step summary above it and the
// actions row under it. Spec: CHAT_REDESIGN.md sections 5.1 and 5.2.

import { useEffect, useId, useState } from 'react'
import type { Msg } from '../../../components/providers/AiChatProvider'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Type guard: distinguishes the tool-loop steps shape from the old classes/deadlines shape. */
function isToolSteps(steps: NonNullable<Msg['steps']>): steps is { tools: string[]; ms: number } {
  return 'tools' in steps
}

/** Short human-readable label for each tool name, used in the step summary. */
const TOOL_STEP_LABEL: Record<string, string> = {
  get_current_grades: 'grades',
  get_grades_period: 'grades',
  get_report_card: 'report card',
  get_progress_report: 'progress report',
  get_transcript: 'transcript',
  get_attendance: 'attendance',
  get_gpa: 'GPA',
  get_assignments: 'assignments',
  get_profile: 'profile',
  get_college_list: 'college list',
  get_college_insights: 'college insights',
  get_counselor_recommendations: 'counselor recommendations',
  get_roadmap: 'graduation roadmap',
  get_app_guide: 'app guide',
  get_semester_grades: 'semester grades',
  get_gpa_by_year: 'GPA by year',
  calculate_final_needed: 'final exam math',
  planner_get_tasks: 'planner',
  planner_get_upcoming_deadlines: 'deadlines',
  gpa_get_current_gpa: 'GPA',
  gpa_simulate_what_if: 'GPA what-if',
  gpa_get_grades_by_course: 'grades',
  gpa_get_grade_history: 'grade history',
  roadmap_get_current_plan: 'course plan',
  roadmap_suggest_courses: 'course suggestions',
  roadmap_get_graduation_requirements: 'graduation requirements',
  roadmap_get_college_readiness: 'college readiness',
}

function toolLabel(name: string): string {
  return TOOL_STEP_LABEL[name] ?? name.replace(/^get_/, '').replace(/_/g, ' ')
}

function joinList(items: string[]): string {
  if (items.length === 0) return ''
  if (items.length === 1) return items[0]
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}

const ChevronIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5" /></svg>
)

/**
 * Step summary for tool-loop answers: "Checked your grades and college list · 2.0s".
 * Rendered for new answers where `done.tools` was present.
 */
function ToolStepSummary({ steps }: { steps: { tools: string[]; ms: number } }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const secs = `${(steps.ms / 1000).toFixed(1)}s`
  // Deduplicate tool names (a tool may be called multiple times for different periods).
  const unique = [...new Set(steps.tools)]
  const labels = unique.map(toolLabel)
  const summary = `Checked your ${joinList(labels)} · ${secs}`
  const lines = unique.map(t => `Checked your ${toolLabel(t)}`)
  return (
    <div className="ch-sum">
      <button type="button" className="ch-sum-b" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
        {summary}
        <ChevronIcon />
      </button>
      <div className={`ch-sum-p${open ? ' open' : ''}`} id={id}>
        <ul inert={!open}>
          {lines.map(l => <li key={l}>{l}</li>)}
        </ul>
      </div>
    </div>
  )
}

/**
 * Step summary for old snapshot answers: "Read 6 classes and 5 deadlines · 2.0s".
 * Rendered for messages saved before the tool-loop feature shipped, and for
 * users with the tool flag off.
 */
function ClassDeadlineStepSummary({ steps }: { steps: { classes: number; deadlines: number; ms: number } }) {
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
        <ChevronIcon />
      </button>
      <div className={`ch-sum-p${open ? ' open' : ''}`} id={id}>
        <ul inert={!open}>
          {lines.map(l => <li key={l}>{l}</li>)}
        </ul>
      </div>
    </div>
  )
}

/**
 * Dispatches to the appropriate summary component based on steps shape.
 * Old messages with `{classes, deadlines, ms}` and old `classes`/`deadlines`
 * stages render exactly as before. New messages with `{tools, ms}` render
 * the tool summary.
 */
export function StepSummary({ steps }: { steps: NonNullable<Msg['steps']> }) {
  if (isToolSteps(steps)) return <ToolStepSummary steps={steps} />
  return <ClassDeadlineStepSummary steps={steps} />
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
