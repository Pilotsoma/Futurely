'use client'

import React, { useState } from 'react'
import Sheet from './Sheet'
import { parseDay } from './planUtils'

export interface NewTaskFields {
  title: string
  subject: string
  startDate: string
  dueDate: string
  dueTime: string
}

interface AddTaskSheetProps {
  classOptions: string[]
  /** YYYY-MM-DD to prefill the due date with, or empty. */
  defaultDue: string
  onClose: () => void
  /** Rejects with an Error whose message is shown under the form. */
  onCreate: (fields: NewTaskFields) => Promise<void>
}

const OTHER_CLASS = '__other__'

function whenLine(dueDate: string): string {
  const d = dueDate ? parseDay(dueDate) : null
  if (!d) return 'Pick a due date. The task shows in Plan on that day and on Today when it is due.'
  const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `It will show in Plan on ${label} and on Today when it is due.`
}

export default function AddTaskSheet({ classOptions, defaultDue, onClose, onCreate }: AddTaskSheetProps) {
  const [title, setTitle] = useState('')
  const [subject, setSubject] = useState('')
  const [customSubject, setCustomSubject] = useState('')
  const [startDate, setStartDate] = useState('')
  const [dueDate, setDueDate] = useState(defaultDue)
  const [dueTime, setDueTime] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const finalSubject = subject === OTHER_CLASS ? customSubject.trim() : subject
  const canSubmit = !submitting && title.trim() !== '' && dueDate !== '' && finalSubject !== ''

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      await onCreate({ title: title.trim(), subject: finalSubject, startDate, dueDate, dueTime })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create the task')
      setSubmitting(false)
    }
  }

  return (
    <Sheet
      title="Add task"
      onClose={onClose}
      footer={
        <>
          <button type="submit" form="pl-add-form" className="t7-btn pri" disabled={!canSubmit}>
            {submitting ? 'Adding' : 'Add task'}
          </button>
          <button type="button" className="t7-btn" onClick={onClose}>Cancel</button>
        </>
      }
    >
      <form id="pl-add-form" className="t7-sheet-b" onSubmit={e => void submit(e)}>
        <label className="t7-fd">
          Name
          <input className="t7-in" type="text" placeholder="Math homework" value={title} onChange={e => setTitle(e.target.value)} required />
        </label>
        <label className="t7-fd">
          Class
          <select className="t7-in" value={subject} onChange={e => setSubject(e.target.value)} required>
            <option value="" disabled>Select a class</option>
            {classOptions.map(name => <option key={name} value={name}>{name}</option>)}
            <option value={OTHER_CLASS}>Other</option>
          </select>
        </label>
        {subject === OTHER_CLASS && (
          <label className="t7-fd">
            Class name
            <input className="t7-in" type="text" placeholder="Enter the class name" value={customSubject} onChange={e => setCustomSubject(e.target.value)} required />
          </label>
        )}
        <div className="t7-f2">
          <label className="t7-fd">
            Start date (optional)
            <input className="t7-in" type="date" value={startDate} max={dueDate || undefined} onChange={e => setStartDate(e.target.value)} />
          </label>
          <label className="t7-fd">
            Due date
            <input className="t7-in" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} required />
          </label>
        </div>
        <label className="t7-fd">
          Time (optional)
          <input className="t7-in" type="time" value={dueTime} onChange={e => setDueTime(e.target.value)} />
        </label>
        <p>{whenLine(dueDate)}</p>
        {error && <p className="pl-err" role="alert">{error}</p>}
      </form>
    </Sheet>
  )
}
