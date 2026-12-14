'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { api, type StudentData } from '@/lib/api'
import { gpaError, useMyGpa, UNWEIGHTED_MAX } from '@/lib/myGpa'
import { SAT_MAX, SAT_MIN } from '@/lib/satAct'

// "Your numbers" on the Colleges tab of the school site (myfuturely.app),
// which has no school portal to read a GPA from. The student types in their
// unweighted GPA (kept on this device, lib/myGpa.ts) and SAT (saved to their
// account, the same field as Academic info in Settings). College chances
// update from these as soon as they are saved.

interface Props {
  me: StudentData | null
  meLoaded: boolean
  /** Reloads the account after the SAT changes, so the scores use it. */
  onSatSaved: () => Promise<void>
}

function satError(text: string): string | null {
  const t = text.trim()
  if (!t) return null
  const n = Number(t)
  return Number.isInteger(n) && n >= SAT_MIN && n <= SAT_MAX ? null : `Enter an SAT total from ${SAT_MIN} to ${SAT_MAX}.`
}

export default function SchoolNumbers({ me, meLoaded, onSatSaved }: Props): React.JSX.Element {
  const [myGpa, setMyGpa] = useMyGpa()
  const savedSat = me?.profile?.satScore && me.profile.satScore > 0 ? String(me.profile.satScore) : ''
  // What the student is typing; null while the fields show the saved numbers.
  const [draft, setDraft] = useState<{ gpa: string; sat: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)

  const gpaText = draft?.gpa ?? myGpa.unweighted
  const satText = draft?.sat ?? savedSat
  const gpaErr = gpaError(gpaText, UNWEIGHTED_MAX)
  const satErr = satError(satText)

  function edit(field: 'gpa' | 'sat', value: string): void {
    setDraft({ gpa: gpaText, sat: satText, [field]: value })
    setStatus(null)
  }

  async function save(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (gpaErr || satErr || draft === null) return
    setSaving(true)
    setMyGpa({ ...myGpa, unweighted: gpaText.trim() })
    try {
      if (satText.trim() !== savedSat) {
        await api.updateProfile({ satScore: satText.trim() ? Number(satText.trim()) : null })
        await onSatSaved()
      }
      setDraft(null)
      setStatus({ ok: true, text: 'Saved. Your chances below use these numbers now.' })
    } catch {
      setStatus({ ok: false, text: 'Your GPA is saved, but your SAT could not be saved. Try again.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="t7-panel mf-nums" aria-labelledby="mf-nums-h">
      <div>
        <h2 id="mf-nums-h">Your numbers</h2>
        <p>Your chances at each college come from your GPA and SAT. Type them in below.</p>
      </div>
      <form className="mf-nums-f" onSubmit={e => void save(e)} noValidate>
        <label className="t7-fd">
          Unweighted GPA
          <input className="t7-in" type="text" inputMode="decimal" placeholder="3.70" value={gpaText}
            aria-invalid={!!gpaErr} aria-describedby="mf-gpa-d" onChange={e => edit('gpa', e.target.value)} />
          <span id="mf-gpa-d" className={gpaErr ? 'mf-bad' : 'mf-hint'}>
            {gpaErr ?? <>On a 4.0 scale. Not sure? <Link href="/grades?calc=gpa">Work it out</Link>.</>}
          </span>
        </label>
        <label className="t7-fd">
          SAT total
          <input className="t7-in" type="text" inputMode="numeric" placeholder="1280" value={satText} disabled={!meLoaded}
            aria-invalid={!!satErr} aria-describedby="mf-sat-d" onChange={e => edit('sat', e.target.value)} />
          <span id="mf-sat-d" className={satErr ? 'mf-bad' : 'mf-hint'}>
            {satErr ?? <>{SAT_MIN} to {SAT_MAX}. Took the ACT? <Link href="/tools#sat-act">Convert it</Link>.</>}
          </span>
        </label>
        <button type="submit" className="t7-btn pri" disabled={saving || draft === null || !!gpaErr || !!satErr}>
          {saving ? 'Saving' : 'Save'}
        </button>
      </form>
      <p className={status && !status.ok ? 'mf-bad' : 'mf-hint'} role="status">
        {status?.text ?? 'Your GPA stays on this device. Your SAT is saved to your account, the same as in Settings.'}
      </p>
    </section>
  )
}
