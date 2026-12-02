'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { ClEmpty, ClError, ClSkeleton, MailIcon, Mk, stripCode, teacherName } from '../cl-shared'

interface TeacherCourse { courseName: string; period: string }

interface Teacher {
  name: string
  email: string
  room: string
  building: string
  courses: TeacherCourse[]
}

const roomLabel = (r: string) => (!r ? '' : /^\d/.test(r) ? `Rm ${r}` : r)

export default function ContactTeachersPage() {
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
              <th><span className="cl-sr">Send email</span></th>
            </tr>
          </thead>
          <tbody>
            {teachers.flatMap((t, i) => {
              // One row per class, so a teacher with two classes shows both.
              const courses: TeacherCourse[] = t.courses?.length ? t.courses : [{ courseName: '', period: '' }]
              const building = t.building && t.building !== 'Seven Lakes HS' ? t.building : ''
              const room = [roomLabel(t.room), building].filter(Boolean).join(', ')
              return courses.map((c, j) => {
                const cname = stripCode(c.courseName)
                return (
                  <tr key={`${i}-${j}`}>
                    <td><b className="cl-tn">{teacherName(t.name)}</b></td>
                    <td>{cname ? <div className="cl-cn cl-cn-s"><Mk name={cname} /><span>{cname}</span></div> : '-'}</td>
                    <td className="cl-num">{c.period || '-'}</td>
                    <td>{room || '-'}</td>
                    <td className="cl-mut">{t.email || 'Not listed'}</td>
                    <td className="r">
                      {t.email ? (
                        <a className="t7-btn cl-mailbtn" href={`mailto:${t.email}`} aria-label={`Email ${teacherName(t.name)}`}><MailIcon />Email</a>
                      ) : null}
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
