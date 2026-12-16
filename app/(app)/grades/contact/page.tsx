'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { CheckIcon7 } from '@/components/v7/icons'
import { ClassName } from '../cl-motion'
import { ClEmpty, ClError, ClSkeleton, CopyIcon, displayClass, teacherName } from '../cl-shared'
import ClassicContactPage from '../_classic/ContactPage'
import { useUiLook } from '@/lib/uiLook'

interface TeacherCourse { courseName: string; period: string }

interface Teacher {
  name: string
  email: string
  room: string
  building: string
  courses: TeacherCourse[]
}

const roomLabel = (r: string) => (!r ? '' : /^\d/.test(r) ? `Rm ${r}` : r)

/** Copies an address; the icon shows a check and "Copied" for 1.5s. */
function CopyEmail({ email, who }: { email: string; who: string }) {
  const [done, setDone] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(email)
    } catch {
      return // Clipboard blocked: the address is still there to select.
    }
    setDone(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setDone(false), 1500)
  }
  return (
    <button type="button" className={`cl-copy${done ? ' done' : ''}`} onClick={copy} aria-label={done ? 'Copied' : `Copy ${who}'s email address`}>
      {done ? <><CheckIcon7 /><span>Copied</span></> : <CopyIcon />}
      <span className="cl-sr" aria-live="polite">{done ? 'Copied' : ''}</span>
    </button>
  )
}

/** The classic look by default, the sky look when chosen in Settings (lib/uiLook.ts). */
export default function ContactTeachersPage() {
  return useUiLook() === 'sky' ? <SkyContactTeachersPage /> : <ClassicContactPage />
}

function SkyContactTeachersPage() {
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    setError(null)
    // The portal returns more per teacher than the shared type lists.
    api.portalContactTeachers()
      .then(r => setTeachers(((r as unknown as { teachers?: Teacher[] }).teachers ?? [])))
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load teacher contacts'))
      .finally(() => setLoading(false))
  }, [])
  useEffect(() => { load() }, [load])

  if (loading) return <ClSkeleton rows={6} label="Loading teacher contacts" />
  if (error) return <ClError message={error} onRetry={load} />
  if (teachers.length === 0) {
    return <ClEmpty title="No teachers yet" body="Make sure your school account is connected and your teachers will be listed here." />
  }

  return (
    <div className="cl-tw">
      <div className="cl-scroll">
        <table className="cl-tbl cl-teach">
          <thead>
            <tr>
              <th>Teacher</th>
              <th>Class</th>
              <th>Period</th>
              <th>Room</th>
              <th>Email</th>
            </tr>
          </thead>
          <tbody>
            {teachers.flatMap((t, i) => {
              // One row per class, so a teacher with two classes shows both.
              const courses: TeacherCourse[] = t.courses?.length ? t.courses : [{ courseName: '', period: '' }]
              const building = t.building && t.building !== 'Seven Lakes HS' ? t.building : ''
              const room = [roomLabel(t.room), building].filter(Boolean).join(', ')
              return courses.map((c, j) => {
                const cname = displayClass(c.courseName)
                return (
                  <tr key={`${i}-${j}`}>
                    <td><b className="cl-tn">{teacherName(t.name)}</b></td>
                    <td>{cname ? <ClassName className="cl-cname" raw={c.courseName} /> : '-'}</td>
                    <td className="cl-num">{c.period || '-'}</td>
                    <td>{room || '-'}</td>
                    <td>
                      {t.email ? (
                        <span className="cl-em">
                          <a href={`mailto:${t.email}`}>{t.email}</a>
                          <CopyEmail email={t.email} who={teacherName(t.name)} />
                        </span>
                      ) : <span className="cl-mut">Not listed</span>}
                    </td>
                  </tr>
                )
              })
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
