'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { api, type ParentStudentSummary } from '../../../lib/api'
import { SORTED_ISD_LIST, type ISDEntry } from '../../../lib/isds'
import { ChevIcon7, CloseIcon7, PlusIcon7, StudentsIcon7 } from '../../../components/v7/icons'
import { useIsSchoolSite } from '../../../components/providers/SiteModeProvider'
import GradeLetter from '@/components/ui/GradeLetter'

function initials(name: string | null, fallback: string) {
  const n = (name || fallback).trim()
  return n.split(/[\s,]+/).filter(Boolean).map(p => p.charAt(0)).join('').slice(0, 2).toUpperCase()
}

export default function ParentDashboard() {
  // Linking a student takes their Home Access Center login, and the school
  // site (myfuturely.app) has no school portal connection: no linking there.
  const schoolSite = useIsSchoolSite()
  const [students, setStudents] = useState<ParentStudentSummary[]>([])
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)

  const [showLinkForm, setShowLinkForm] = useState(false)
  const [linking, setLinking]           = useState(false)
  const [linkError, setLinkError]       = useState<string | null>(null)
  const [linkSuccess, setLinkSuccess]   = useState<string | null>(null)

  // Portal credentials form state
  const [districtUrl, setDistrictUrl]       = useState('')
  const [hacUsername, setHacUsername]       = useState('')
  const [hacPassword, setHacPassword]       = useState('')
  const [selectedIsd, setSelectedIsd]       = useState<ISDEntry | null>(null)
  const [isdSearch, setIsdSearch]           = useState('')
  const [isdOpen, setIsdOpen]               = useState(false)
  const [useCustomUrl, setUseCustomUrl]     = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.parentStudents()
      .then(setStudents)
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load students'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    function onOutsideClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setIsdOpen(false)
    }
    document.addEventListener('mousedown', onOutsideClick)
    return () => document.removeEventListener('mousedown', onOutsideClick)
  }, [])

  const filteredIsds = SORTED_ISD_LIST.filter(isd =>
    isd.name.toLowerCase().includes(isdSearch.toLowerCase()) ||
    isd.state.toLowerCase().includes(isdSearch.toLowerCase()),
  )

  function selectIsd(isd: ISDEntry) {
    setSelectedIsd(isd); setDistrictUrl(isd.hacUrl ?? ''); setUseCustomUrl(false); setIsdSearch(''); setIsdOpen(false)
  }
  function selectOther() {
    setSelectedIsd(null); setDistrictUrl(''); setUseCustomUrl(true); setIsdSearch(''); setIsdOpen(false)
  }

  function resetForm() {
    setDistrictUrl(''); setHacUsername(''); setHacPassword('')
    setSelectedIsd(null); setIsdSearch(''); setIsdOpen(false); setUseCustomUrl(false)
    setLinkError(null); setLinkSuccess(null)
  }

  async function handleLink(e: React.FormEvent) {
    e.preventDefault()
    setLinkError(null); setLinkSuccess(null)
    if (!districtUrl.trim() || !hacUsername.trim() || !hacPassword.trim()) {
      setLinkError('Please fill in all fields.')
      return
    }
    setLinking(true)
    try {
      const { student } = await api.parentLinkStudent({
        districtUrl: districtUrl.trim(),
        username: hacUsername.trim(),
        password: hacPassword,
      })
      setLinkSuccess(`${student.name ?? student.email} connected.`)
      const updated = await api.parentStudents()
      setStudents(updated)
      setTimeout(() => { setShowLinkForm(false); resetForm() }, 1800)
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'Failed to connect student')
    } finally {
      setLinking(false)
    }
  }

  async function handleUnlink(studentId: number, studentName: string | null) {
    if (!confirm(`Remove ${studentName ?? 'this student'} from your account?`)) return
    try {
      await api.parentUnlinkStudent(studentId)
      setStudents(prev => prev.filter(s => s.id !== studentId))
    } catch {
      alert('Failed to remove student')
    }
  }

  const isdLabel = useCustomUrl
    ? 'Other / Not listed'
    : selectedIsd ? `${selectedIsd.name} (${selectedIsd.state})` : ''
  const canSubmit = !linking && !!districtUrl && !!hacUsername && !!hacPassword

  if (loading) {
    return (
      <div className="t7-stack" aria-busy="true" aria-label="Opening student overview">
        <div className="pa-sk" style={{ height: 44, width: 'min(320px, 70%)' }} />
        <div className="pa-grid"><div className="pa-sk" style={{ height: 300 }} /></div>
      </div>
    )
  }
  if (error) {
    return (
      <div className="t7-panel pad" role="alert">
        <div className="t7-sec-h"><h2>Couldn&apos;t load your students</h2></div>
        <p className="pa-note">{error}</p>
      </div>
    )
  }

  return (
    <div className="t7-stack">
      <div className="t7-ph">
        <div>
          <h1>Your students</h1>
          <p>{students.length === 0 ? 'No students linked yet.' : `${students.length} ${students.length === 1 ? 'student' : 'students'} linked to your account`}</p>
        </div>
        {!schoolSite && (
          <button
            type="button"
            className={`t7-btn${showLinkForm ? '' : ' pri'}`}
            onClick={() => { if (showLinkForm) resetForm(); setShowLinkForm(v => !v) }}
          >
            {showLinkForm ? <><CloseIcon7 />Cancel</> : <><PlusIcon7 />Add student</>}
          </button>
        )}
      </div>

      {showLinkForm && !schoolSite && (
        <section className="t7-panel pad pa-link" aria-labelledby="pa-link-h">
          <div className="t7-sec-h"><h2 id="pa-link-h">Connect your child&apos;s school portal</h2></div>
          <p className="pa-note">Choose your child&apos;s school district and enter their Home Access Center login.</p>

          <form className="pa-form" onSubmit={e => void handleLink(e)}>
            <div className="t7-fd">
              <span id="pa-isd-l">School district</span>
              <div className="pa-dd" ref={dropdownRef}>
                <button
                  type="button"
                  className={`t7-in pa-dd-b${isdLabel ? '' : ' ph'}`}
                  aria-labelledby="pa-isd-l"
                  aria-expanded={isdOpen}
                  onClick={() => setIsdOpen(v => !v)}
                  disabled={linking}
                >
                  <span>{isdLabel || 'Search for your school district'}</span>
                  <ChevIcon7 />
                </button>
                {isdOpen && (
                  <div className="pa-dd-m">
                    <input
                      autoFocus
                      type="text"
                      className="t7-in"
                      value={isdSearch}
                      onChange={e => setIsdSearch(e.target.value)}
                      placeholder="Search districts"
                      aria-label="Search districts"
                    />
                    <div className="pa-dd-l">
                      {filteredIsds.length === 0 && <p className="pa-dd-e">No districts found</p>}
                      {filteredIsds.map(isd => (
                        <button
                          key={`${isd.name}|${isd.state}`}
                          type="button"
                          className={selectedIsd === isd ? 'on' : undefined}
                          onClick={() => selectIsd(isd)}
                        >
                          {isd.name}<small>{isd.state}</small>
                        </button>
                      ))}
                      <button type="button" onClick={selectOther}>Other / Not listed</button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {useCustomUrl && (
              <label className="t7-fd">
                Portal URL
                <input className="t7-in" type="url" value={districtUrl} onChange={e => setDistrictUrl(e.target.value)} placeholder="https://hac.yourschool.org" disabled={linking} />
              </label>
            )}

            <div className="t7-f2">
              <label className="t7-fd">
                HAC username (student ID)
                <input className="t7-in" type="text" value={hacUsername} onChange={e => setHacUsername(e.target.value)} placeholder="e.g. K2300001" autoComplete="username" disabled={linking} />
              </label>
              <label className="t7-fd">
                HAC password
                <input className="t7-in" type="password" value={hacPassword} onChange={e => setHacPassword(e.target.value)} placeholder="Your child's portal password" autoComplete="current-password" disabled={linking} />
              </label>
            </div>

            <p className="pa-fine">Credentials are encrypted and only used to read your child&apos;s grades.</p>
            {linkError && <p className="pa-err" role="alert">{linkError}</p>}
            {linkSuccess && <p className="pa-ok" role="status">{linkSuccess}</p>}

            <button className="t7-btn pri pa-submit" type="submit" disabled={!canSubmit}>
              {linking ? 'Connecting...' : 'Connect student portal'}
            </button>
          </form>
        </section>
      )}

      {students.length === 0 ? (
        <section className="t7-panel pa-empty">
          <span className="pa-empty-i"><StudentsIcon7 /></span>
          <h2>No students yet</h2>
          <p>
            {schoolSite
              ? 'Adding a student uses their school portal login, which this school version of myFuturely does not have. Add students on myfuturely.ai.'
              : 'Add a student and connect their school portal to see grades and deadlines here.'}
          </p>
        </section>
      ) : (
        <div className="pa-grid">
          {students.map(s => (
            <article key={s.id} className="t7-panel pa-card">
              <div className="pa-who">
                <span className="pa-av">{initials(s.name, s.email)}</span>
                <div>
                  <h2>{s.name ?? s.email}</h2>
                  {s.gradeLevel && <p>Grade {s.gradeLevel}{s.graduationYear ? `, class of ${s.graduationYear}` : ''}</p>}
                </div>
                <button type="button" className="t7-x" onClick={() => void handleUnlink(s.id, s.name)} aria-label={`Remove ${s.name ?? 'student'}`} title="Remove student">
                  <CloseIcon7 />
                </button>
              </div>

              <dl className="pa-nums">
                <div><dt>Weighted</dt><dd>{s.weightedGpa.toFixed(2)}</dd></div>
                <div><dt>Unweighted</dt><dd>{s.unweightedGpa.toFixed(2)}</dd></div>
                <div><dt>Pending</dt><dd className={s.pendingAssignments > 0 ? 'attn' : undefined}>{s.pendingAssignments}</dd></div>
              </dl>

              {s.courses.length > 0 && (
                <ul className="pa-courses" aria-label="Courses">
                  {s.courses.slice(0, 5).map((c, i) => (
                    <li key={i}>
                      <span>{c.name}</span>
                      <GradeLetter grade={c.letterGrade} empty="--" />
                    </li>
                  ))}
                  {s.courses.length > 5 && <li className="more">{s.courses.length - 5} more courses</li>}
                </ul>
              )}

              <Link href={`/parent/students/${s.id}`} className="t7-btn pa-open">Open full report<ChevIcon7 /></Link>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
