'use client'

import React from 'react'
import { useEffect, useState, useRef, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { api, type CounselorStudentSummary } from '../../../lib/api'
import { CheckIcon } from '@/components/icons'

interface StudentResult { id: number; name: string | null; hacUsername: string | null }

export default function CounselorDashboardPage() {
  const router = useRouter()
  const [students, setStudents] = useState<CounselorStudentSummary[]>([])
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)

  const [showForm, setShowForm]     = useState(false)
  const [adding, setAdding]         = useState(false)
  const [addError, setAddError]     = useState<string | null>(null)
  const [addNotice, setAddNotice]   = useState<string | null>(null)

  // Add-student search state
  const [searchQuery, setSearchQuery]     = useState('')
  const [searchResults, setSearchResults] = useState<StudentResult[]>([])
  const [searchOpen, setSearchOpen]       = useState(false)
  const [searchLoading, setSearchLoading] = useState(false)
  const [selected, setSelected]           = useState<StudentResult | null>(null)
  const searchRef = useRef<HTMLDivElement>(null)

  // Filter existing students list
  const [filterQuery, setFilterQuery] = useState('')

  useEffect(() => {
    void loadStudents()
  }, [])

  // Close add-student dropdown on outside click
  useEffect(() => {
    function onOutside(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setSearchOpen(false)
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [])

  // Debounced add-student search
  useEffect(() => {
    if (searchQuery.length < 2 || selected) { setSearchResults([]); setSearchOpen(false); return }
    const timer = setTimeout(async () => {
      setSearchLoading(true)
      try {
        const results = await api.counselorSearchStudents(searchQuery)
        setSearchResults(results)
        setSearchOpen(results.length > 0)
      } catch { setSearchResults([]) }
      finally { setSearchLoading(false) }
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery, selected])

  async function loadStudents() {
    setLoading(true)
    setError(null)
    try {
      const data = await api.counselorStudents()
      setStudents(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load students')
    } finally {
      setLoading(false)
    }
  }

  function pickStudent(s: StudentResult) {
    setSelected(s)
    setSearchQuery(s.hacUsername ?? s.name ?? '')
    setSearchOpen(false)
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    const id = selected?.id
    if (!id) { setAddError('Please search for and select a student.'); return }
    setAdding(true)
    setAddError(null)
    try {
      await api.counselorAddStudent(id)
      setAddNotice('Request sent. The student will see it on their Classroom page; their records appear here once they accept.')
      setSelected(null)
      setSearchQuery('')
      setShowForm(false)
      await loadStudents()
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Failed to add student')
    } finally {
      setAdding(false)
    }
  }

  const filtered = filterQuery.trim().length > 0
    ? students.filter(s => {
        const q = filterQuery.toLowerCase()
        return (s.name ?? '').toLowerCase().includes(q) || s.email.toLowerCase().includes(q)
      })
    : students

  const totalUnread = students.reduce((sum, s) => sum + (s.unreadCount ?? 0), 0)

  if (loading) {
    return (
      <div className="fade-up">
        <div style={S.pageHeader}>
          <div>
            <div className="shimmer" style={{ width: 160, height: 32, borderRadius: 8, marginBottom: 8 }} />
            <div className="shimmer" style={{ width: 100, height: 16, borderRadius: 6 }} />
          </div>
        </div>
        <div style={S.grid}>
          {[0, 1, 2].map(i => (
            <div key={i} className="ns-card" style={{ padding: 22, height: 130 }}>
              <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                <div className="shimmer" style={{ width: 40, height: 40, borderRadius: '50%', flexShrink: 0 }} />
                <div style={{ flex: 1 }}>
                  <div className="shimmer" style={{ width: '60%', height: 16, borderRadius: 6, marginBottom: 6 }} />
                  <div className="shimmer" style={{ width: '80%', height: 13, borderRadius: 6 }} />
                </div>
              </div>
              <div className="shimmer" style={{ width: '40%', height: 13, borderRadius: 6 }} />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="fade-up" style={{ padding: 40, textAlign: 'center' }}>
        <div style={S.errorBox}>{error}</div>
        <button className="ns-btn-primary" style={{ marginTop: 16 }} onClick={() => void loadStudents()}>Retry</button>
      </div>
    )
  }

  return (
    <div className="fade-up">
      <div style={S.pageHeader}>
        <div>
          <h1 style={S.title}>
            My Students
            {totalUnread > 0 && (
              <span style={S.bellBadge}>{totalUnread} new</span>
            )}
          </h1>
          <p style={S.subtitle}>
            {students.length === 0
              ? 'No students assigned yet.'
              : `${students.length} student${students.length > 1 ? 's' : ''} assigned`}
          </p>
        </div>
        <button
          className="ns-btn-primary"
          style={{ height: 40, padding: '0 18px', display: 'flex', alignItems: 'center', gap: 8 }}
          onClick={() => { setShowForm(v => !v); setAddError(null); setAddNotice(null) }}
        >
          {showForm ? (
            <>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              Cancel
            </>
          ) : (
            <>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add Student
            </>
          )}
        </button>
      </div>

      {addNotice && (
        <div role="status" className="ns-card" style={{ padding: '12px 16px', marginBottom: 16, fontSize: 13, color: 'var(--text-secondary)' }}>
          {addNotice}
        </div>
      )}

      {showForm && (
        <div className="ns-card" style={{ padding: 24, marginBottom: 24, maxWidth: 420 }}>
          <p style={S.cardLabel}>Add a student</p>
          <form onSubmit={e => void handleAdd(e)}>
            <div style={{ marginBottom: 14 }}>
              <label style={S.fieldLabel}>Search by HAC username</label>
              <div ref={searchRef} style={{ position: 'relative' }}>
                <input
                  className="ns-input"
                  type="text"
                  value={searchQuery}
                  onChange={e => { setSearchQuery(e.target.value); setSelected(null) }}
                  onFocus={() => { if (searchResults.length > 0 && !selected) setSearchOpen(true) }}
                  placeholder="Type student's HAC username…"
                  disabled={adding}
                  autoComplete="off"
                  style={S.input}
                />
                {searchLoading && (
                  <span style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 11, color: 'var(--text-muted)' }}>searching…</span>
                )}
                {selected && (
                  <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)' }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#22C55E" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                  </span>
                )}
                {searchOpen && searchResults.length > 0 && (
                  <div style={S.dropdown}>
                    {searchResults.map(s => (
                      <button
                        key={s.id}
                        type="button"
                        style={S.dropdownItem}
                        onMouseDown={e => { e.preventDefault(); pickStudent(s) }}
                      >
                        <div style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--primary-dim)', border: '1px solid var(--primary-glow)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: 'var(--primary)', flexShrink: 0 }}>
                          {(s.name ?? s.hacUsername ?? '?').charAt(0).toUpperCase()}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name ?? 'Student'}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>HAC: {s.hacUsername}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {selected && (
                <p style={{ fontSize: 11, color: '#22C55E', marginTop: 5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <CheckIcon size={11} color='#22C55E'/> {selected.name ?? 'Student'} — HAC: {selected.hacUsername}
                </p>
              )}
            </div>
            {addError && <div style={{ ...S.errorBox, marginBottom: 12 }}>{addError}</div>}
            <button
              type="submit"
              className="ns-btn-primary"
              style={{ width: '100%', height: 42, fontSize: 14, opacity: adding || !selected ? 0.6 : 1 }}
              disabled={adding || !selected}
            >
              {adding ? 'Adding…' : 'Add Student'}
            </button>
          </form>
        </div>
      )}

      {students.length === 0 ? (
        <div style={S.empty}>
          <div style={S.emptyIcon}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></svg>
          </div>
          <p style={S.emptyTitle}>No students assigned yet.</p>
          <p style={S.emptySub}>Search for a student by HAC username to start tracking their progress.</p>
          <button
            className="ns-btn-primary"
            style={{ marginTop: 20, height: 40, padding: '0 20px', fontSize: 14 }}
            onClick={() => { setShowForm(true); setAddError(null) }}
          >
            Add Student
          </button>
        </div>
      ) : (
        <>
          {/* Search filter */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ position: 'relative', maxWidth: 320 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }}><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input
                className="ns-input"
                type="text"
                value={filterQuery}
                onChange={e => setFilterQuery(e.target.value)}
                placeholder="Search students…"
                style={{ paddingLeft: 34, height: 38, fontSize: 13 }}
              />
            </div>
          </div>

          {filtered.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)', fontSize: 14 }}>
              No students match "{filterQuery}"
            </div>
          ) : (
            <div style={S.grid}>
              {filtered.map(s => (
                <div key={s.id} className="ns-card" style={{ padding: 22, position: 'relative' }}>
                  {/* Unread badge */}
                  {s.unreadCount > 0 && (
                    <div style={S.unreadBadge}>{s.unreadCount}</div>
                  )}

                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                    <div style={S.avatar}>{(s.name ?? s.email).slice(0, 2).toUpperCase()}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name ?? s.email}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.email}</div>
                    </div>
                  </div>

                  {s.profile && (
                    <div style={{ display: 'flex', gap: 16, marginBottom: 14 }}>
                      {s.profile.gradeLevel !== null && (
                        <div>
                          <div style={S.statVal}>Grade {s.profile.gradeLevel}</div>
                        </div>
                      )}
                      {s.profile.weightedGpa !== null && s.profile.weightedGpa > 0 && (
                        <div>
                          <div style={S.statVal}>{s.profile.weightedGpa.toFixed(2)} GPA</div>
                        </div>
                      )}
                      {s.profile.graduationYear !== null && (
                        <div>
                          <div style={S.statVal}>Class of {s.profile.graduationYear}</div>
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    className="ns-btn-ghost"
                    style={{ width: '100%', height: 36, fontSize: 13, ...(s.unreadCount > 0 ? { borderColor: '#EF4444', color: '#EF4444' } : {}) }}
                    onClick={() => router.push(`/counselor/students/${s.id}`)}
                  >
                    {s.unreadCount > 0 ? (
                      <>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style={{ marginRight: 5 }}><circle cx="12" cy="12" r="10"/></svg>
                        {s.unreadCount} new message{s.unreadCount > 1 ? 's' : ''}
                      </>
                    ) : (
                      <>
                        View
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginLeft: 6 }}><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  pageHeader:  { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 28 },
  title:       { fontSize: 26, fontWeight: 800, letterSpacing: '-0.5px', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 10 },
  subtitle:    { fontSize: 13, color: 'var(--text-secondary)' },
  bellBadge:   { fontSize: 11, fontWeight: 700, background: '#EF4444', color: '#fff', borderRadius: 20, padding: '2px 9px', letterSpacing: '0.3px' },
  cardLabel:   { fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.8px', color: 'var(--text-muted)', marginBottom: 14 },
  fieldLabel:  { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 },
  input:       { width: '100%', height: 42, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '0 12px', fontSize: 14, color: 'var(--text)', boxSizing: 'border-box' as const, boxShadow: 'var(--neo-inset)' },
  grid:        { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 18 },
  empty:       { textAlign: 'center', padding: '80px 0' },
  emptyIcon:   { width: 64, height: 64, borderRadius: '50%', background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' },
  emptyTitle:  { fontSize: 17, fontWeight: 700, marginBottom: 6 },
  emptySub:    { fontSize: 13, color: 'var(--text-secondary)' },
  avatar:      { width: 40, height: 40, borderRadius: '50%', background: 'linear-gradient(135deg,#2D6A4F,#2B4A8E)', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, fontWeight: 800, flexShrink: 0 },
  statVal:     { fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' },
  errorBox:    { background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: 8, padding: '12px 16px', color: '#DC2626', fontSize: 13 },
  dropdown:    { position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 100, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: 'var(--neo-raised), var(--shadow-md)', marginTop: 4, overflow: 'hidden' },
  dropdownItem: { display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 12px', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left' as const, transition: 'background 0.1s' },
  unreadBadge: { position: 'absolute', top: 12, right: 12, background: '#EF4444', color: '#fff', borderRadius: 20, padding: '2px 8px', fontSize: 11, fontWeight: 700, minWidth: 20, textAlign: 'center' as const },
}
