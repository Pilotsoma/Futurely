'use client'

// Colleges tab, sky look only (Settings → Appearance; lib/uiLook.ts). The classic look keeps CollegesTab.tsx.
// Display only: scores and labels come from the API (or scoreFor on the school site) exactly as before.
// Styles: future-sky.css (mfs- classes).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { api, ApiError, type CollegeInsights, type CollegeListItem, type CollegeSearchResult, type StudentData } from '@/lib/api'
import { CheckIcon7, CloseIcon7, PlusIcon7, WarnIcon7 } from '@/components/v7/icons'
import { fmtGpa, noDash, timeAgo } from './shared'
import { useAiEnabled, useIsSchoolSite } from '@/components/providers/SiteModeProvider'
import type { CollegeNumbers, CollegeScore } from '@/lib/collegeScore'
import { gpaNumber, useMyGpa, UNWEIGHTED_MAX } from '@/lib/myGpa'
import SchoolNumbers from './SchoolNumbers'

type InsightState =
  | { status: 'loading' }
  | { status: 'error-404' }
  | { status: 'error-503' }
  | { status: 'success'; data: CollegeInsights }

interface Props {
  me: StudentData | null
  meLoaded: boolean
  list: CollegeListItem[] | null
  listError: boolean
  onRetryList: () => void
  setList: React.Dispatch<React.SetStateAction<CollegeListItem[] | null>>
  /** Passed for parity with CollegesTab; the list arrives already scored (page.tsx). */
  scoreFor?: ((c: CollegeNumbers) => CollegeScore) | null
  onSatSaved: () => Promise<void>
}

// Bands, from least to most likely. The API's labels are 'Far Reach' | 'Reach' | 'Possible' | 'Likely'.
type Band = 'far' | 'reach' | 'possible' | 'likely' | 'none'
const BANDS: Array<{ id: Exclude<Band, 'none'>; api: string; label: string }> = [
  { id: 'far', api: 'far reach', label: 'Far reach' },
  { id: 'reach', api: 'reach', label: 'Reach' },
  { id: 'possible', api: 'possible', label: 'Possible' },
  { id: 'likely', api: 'likely', label: 'Likely' },
]
const BAND_LABEL: Record<Band, string> = { far: 'Far reach', reach: 'Reach', possible: 'Possible', likely: 'Likely', none: 'No score yet' }

function bandOf(c: CollegeListItem): Band {
  if (c.score === null) return 'none'
  const l = (c.label ?? '').toLowerCase()
  return BANDS.find(b => b.api === l)?.id ?? 'none'
}

type SortKey = 'chance-up' | 'chance-down' | 'name' | 'recent'
const SORTS: Array<{ id: SortKey; label: string }> = [
  { id: 'chance-up', label: 'Chance, reaches first' },
  { id: 'chance-down', label: 'Chance, likely first' },
  { id: 'name', label: 'Name' },
  { id: 'recent', label: 'Recently added' },
]

const UNDO_MS = 5000

function parseRank(raw: string | null | undefined): { rank: number; of: number } | null {
  const m = raw ? /(\d+)\D+(\d+)/.exec(raw) : null
  if (!m) return null
  const rank = Number(m[1])
  const of = Number(m[2])
  return rank > 0 && of >= rank ? { rank, of } : null
}

/** One plain sentence from the counts. No AI. */
function balanceLine(counts: Record<Band, number>): string {
  const scored = counts.far + counts.reach + counts.possible + counts.likely
  if (scored === 0) return 'None of your colleges has a score yet.'
  const reaches = counts.far + counts.reach
  const likely = counts.likely
  const advice = 'Most counselors suggest at least 2 to 3 likely schools.'
  if (likely === 0) return `${reaches} of ${scored} are reaches and none are likely. ${advice}`
  if (likely === 1) return `${reaches} of ${scored} are reaches and only 1 is likely. ${advice}`
  if (likely >= 2 && reaches === 0) return `No reaches yet. ${likely} of ${scored} are likely.`
  return `${reaches} of ${scored} are reaches and ${likely} are likely, in line with the 2 to 3 likely schools most counselors suggest.`
}

function SearchIcon(): React.JSX.Element {
  return (
    <svg className="mfs-si" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <circle cx="9" cy="9" r="5.6" /><path d="m13.2 13.2 3.6 3.6" />
    </svg>
  )
}

function FlagIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 17V3.5M5 4h9l-1.8 3 1.8 3H5" />
    </svg>
  )
}

function Chip({ band }: { band: Band }): React.JSX.Element {
  return <span className={`mfs-chip b-${band}`}><i aria-hidden="true" />{BAND_LABEL[band]}</span>
}

// ── Profile strip ────────────────────────────────────────────────────────────

function ProfileStrip({ me, meLoaded, rank }: { me: StudentData | null; meLoaded: boolean; rank: { rank: number; of: number } | null }): React.JSX.Element {
  if (!meLoaded) {
    return (
      <div className="mfs-card mfs-prof" aria-hidden="true">
        <div className="mfs-sk" style={{ height: 16, width: '55%' }} />
      </div>
    )
  }
  // The API scores with exactly these two: unweighted GPA and SAT from the profile
  // (backend/src/services/collegeChances.ts, fetchStudentStats). Rank and ACT are not used.
  const p = me?.profile ?? null
  const gpa = fmtGpa(p?.unweightedGpa)
  const sat = p?.satScore && p.satScore > 0 ? p.satScore : null
  const act = p?.actScore && p.actScore > 0 ? p.actScore : null
  return (
    <div className="mfs-card mfs-prof">
      <p>
        <span className="mfs-prof-l">Scores use</span>
        <span>GPA {gpa ? <b className="mfs-n">{gpa}</b> : <em>not added</em>}{gpa ? ' unweighted' : ''}</span>
        <span className="mfs-dot" aria-hidden="true">·</span>
        <span>SAT {sat ? <b className="mfs-n">{sat}</b> : <em>not added</em>}</span>
      </p>
      <p className="mfs-prof-x">
        <span className="mfs-prof-l">Not in the score</span>
        <span>{rank ? <>Rank <span className="mfs-n">{rank.rank}</span> of <span className="mfs-n">{rank.of}</span></> : 'Rank not synced'}</span>
        <span className="mfs-dot" aria-hidden="true">·</span>
        <span>{act ? <>ACT <span className="mfs-n">{act}</span></> : 'ACT not added'}</span>
      </p>
      <Link href="/settings#academic" className="mfs-link">Edit</Link>
    </div>
  )
}

// ── Balance ──────────────────────────────────────────────────────────────────

function Balance({ counts }: { counts: Record<Band, number> }): React.JSX.Element | null {
  const scored = counts.far + counts.reach + counts.possible + counts.likely
  if (scored === 0) return null
  return (
    <section className="mfs-card mfs-bal" aria-labelledby="mfs-bal-h">
      <div className="mfs-bal-hd">
        <h2 id="mfs-bal-h">List balance</h2>
        <p>{balanceLine(counts)}</p>
      </div>
      <div className="mfs-bar" role="img" aria-label={BANDS.map(b => `${counts[b.id]} ${b.label.toLowerCase()}`).join(', ')}>
        {BANDS.filter(b => counts[b.id] > 0).map(b => (
          <i key={b.id} className={`b-${b.id}`} style={{ flexGrow: counts[b.id] }} />
        ))}
      </div>
      <ul className="mfs-leg">
        {BANDS.map(b => (
          <li key={b.id} className={counts[b.id] === 0 ? 'zero' : undefined}>
            <i className={`b-${b.id}`} aria-hidden="true" />{b.label}<b className="mfs-n">{counts[b.id]}</b>
          </li>
        ))}
        {counts.none > 0 ? <li><i className="b-none" aria-hidden="true" />No score yet<b className="mfs-n">{counts.none}</b></li> : null}
      </ul>
    </section>
  )
}

// ── Detail drawer ────────────────────────────────────────────────────────────

function Breakdown({ item, gpa, sat }: { item: CollegeListItem; gpa: number | null; sat: number | null }): React.JSX.Element {
  const rate = item.admissionRate !== null ? Math.round(item.admissionRate * 100) : null
  const range = item.sat25th !== null && item.sat75th !== null ? { lo: item.sat25th, hi: item.sat75th } : null
  const satNote = sat === null || range === null
    ? null
    : sat < range.lo ? 'Below the middle half' : sat > range.hi ? 'Above the middle half' : 'Inside the middle half'
  const gpaNote = gpa === null ? null : gpa >= 3.5 ? 'At or above the 3.50 the model treats as a typical applicant' : 'Below the 3.50 the model treats as a typical applicant'
  return (
    <div className="mfs-bd">
      <h3>What goes into this score</h3>
      <dl>
        <div><dt>Admission rate</dt><dd>{rate !== null ? <><span className="mfs-n">{rate}%</span> of applicants admitted</> : 'Not published'}</dd></div>
        <div>
          <dt>SAT, middle half admitted</dt>
          <dd>{range ? <><span className="mfs-n">{range.lo}</span> to <span className="mfs-n">{range.hi}</span></> : 'Not published'}</dd>
        </div>
        <div>
          <dt>Your SAT</dt>
          <dd>{sat !== null ? <><span className="mfs-n">{sat}</span>{satNote ? <small>{satNote}</small> : null}</> : 'Not added, so the score leans on GPA'}</dd>
        </div>
        <div>
          <dt>Your GPA, unweighted</dt>
          <dd>{gpa !== null ? <><span className="mfs-n">{gpa.toFixed(2)}</span>{gpaNote ? <small>{gpaNote}</small> : null}</> : 'Not added, so the score leans on SAT'}</dd>
        </div>
      </dl>
      <p className="mfs-fine">An estimate from public admissions data. It starts from the admission rate and moves up or down with your SAT and GPA.</p>
    </div>
  )
}

function InsightsBody({ state, score, onRetry }: { state: InsightState | undefined; score: number | null; onRetry: () => void }): React.JSX.Element {
  if (state === undefined || state.status === 'loading') {
    return (
      <div className="mfs-ins" aria-hidden="true">
        <div className="mfs-sk" style={{ height: 14, width: 90 }} />
        <div className="mfs-sk" style={{ height: 14 }} />
        <div className="mfs-sk" style={{ height: 14, width: '88%' }} />
        <div className="mfs-sk" style={{ height: 14, width: '70%' }} />
      </div>
    )
  }
  if (state.status === 'error-404') {
    return <div className="mfs-note"><WarnIcon7 /><span>We do not have enough admissions data for this college yet.</span></div>
  }
  if (state.status === 'error-503') {
    return (
      <div className="mfs-note">
        <WarnIcon7 /><span>Insights are temporarily unavailable.</span>
        <button type="button" className="t7-btn sm mfs-pill" onClick={onRetry}>Try again</button>
      </div>
    )
  }
  const { data } = state
  const shown = data.score ?? score
  return (
    <div className="mfs-ins">
      <h3>{shown !== null ? <>Why <span className="mfs-n">{shown}</span></> : 'About this college'}</h3>
      <p>{noDash(data.narrativeSummary)}</p>
      {data.actionableSteps.length > 0 ? (
        <>
          <h3>Action steps</h3>
          <ol className="mfs-steps">
            {data.actionableSteps.map((s, i) => (
              <li key={i}>
                <span className="mfs-n">{i + 1}</span>
                <span>{noDash(s.step)}</span>
                {s.priority === 'high' ? <span className="mfs-flag"><FlagIcon />High</span> : <span />}
              </li>
            ))}
          </ol>
        </>
      ) : null}
      <p className="mfs-fine">Written {timeAgo(data.generatedAt)} by Futurely AI. It can be wrong.</p>
    </div>
  )
}

interface DrawerProps {
  item: CollegeListItem
  gpa: number | null
  sat: number | null
  insight: InsightState | undefined
  aiEnabled: boolean
  onRetryInsights: () => void
  onRemove: () => void
  onClose: () => void
}

function Drawer({ item, gpa, sat, insight, aiEnabled, onRetryInsights, onRemove, onClose }: DrawerProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const band = bandOf(item)
  const place = [item.city, item.state].filter(Boolean).join(', ')

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    ref.current?.focus()
    return () => { prev?.focus?.() }
  }, [])

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return }
    if (e.key !== 'Tab' || !ref.current) return
    // Keep focus inside the drawer.
    const f = ref.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')
    if (f.length === 0) return
    const first = f[0]
    const last = f[f.length - 1]
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  return (
    <div className="mfs-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div
        ref={ref}
        className="mfs-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mfs-dr-h"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="mfs-dr-top">
          <div>
            <h2 id="mfs-dr-h">{item.name}</h2>
            {place ? <p>{place}</p> : null}
          </div>
          <button type="button" className="t7-x" onClick={onClose} aria-label="Close"><CloseIcon7 /></button>
        </div>

        <div className="mfs-dr-score">
          {item.score !== null ? (
            <>
              <div className="mfs-big"><span className="mfs-n">{item.score}</span><small>of 100</small></div>
              <div className="mfs-dr-meter">
                <div className="mfs-meter lg" aria-hidden="true"><i className={`b-${band}`} style={{ width: `${item.score}%` }} /></div>
                <Chip band={band} />
              </div>
            </>
          ) : (
            <p className="mfs-fine">No score yet. {gpa === null && sat === null ? 'Add your GPA or SAT to see one.' : 'This college has no admissions data we can use.'}</p>
          )}
        </div>

        <Breakdown item={item} gpa={gpa} sat={sat} />

        {aiEnabled ? (
          <section className="mfs-dr-sec" aria-label="Insights">
            <InsightsBody state={insight} score={item.score} onRetry={onRetryInsights} />
          </section>
        ) : null}

        <div className="mfs-dr-foot">
          <button type="button" className="t7-btn sm mfs-pill" onClick={onRemove}>Remove from list</button>
        </div>
      </div>
    </div>
  )
}

// ── Tab ──────────────────────────────────────────────────────────────────────

export default function SkyCollegesTab({ me, meLoaded, list, listError, onRetryList, setList, onSatSaved }: Props): React.JSX.Element {
  const schoolSite = useIsSchoolSite()
  const aiEnabled = useAiEnabled()
  const [myGpa] = useMyGpa()
  const [rank, setRank] = useState<{ rank: number; of: number } | null>(null)

  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<CollegeSearchResult[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchedQuery, setSearchedQuery] = useState('')
  const [showDropdown, setShowDropdown] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [insightsCache, setInsightsCache] = useState<Record<number, InsightState>>({})

  const [sort, setSort] = useState<SortKey>('chance-up')
  const [grouped, setGrouped] = useState(true)
  const [filter, setFilter] = useState<Band | 'all'>('all')

  // Remove with undo: the row hides at once, the delete is sent after UNDO_MS unless undone.
  const [pending, setPending] = useState<{ id: number; name: string } | null>(null)
  const pendingRef = useRef<{ id: number; name: string; timer: ReturnType<typeof setTimeout> } | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const currentQueryRef = useRef('')

  useEffect(() => {
    if (schoolSite) return
    api.portalTranscript()
      .then(d => setRank(parseRank(d.transcript.classRank)))
      .catch(() => {})
  }, [schoolSite])

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current) }, [])

  const profile = me?.profile ?? null
  const sat = profile?.satScore && profile.satScore > 0 ? profile.satScore : null
  // The GPA the score uses: the profile's unweighted GPA on the full site, the typed-in one on the school site.
  const scoreGpa = schoolSite
    ? gpaNumber(myGpa.unweighted, UNWEIGHTED_MAX)
    : (profile?.unweightedGpa && profile.unweightedGpa > 0 ? profile.unweightedGpa : null)

  const addedNames = useMemo(() => new Set((list ?? []).map(l => l.name)), [list])
  const visible = useMemo(() => (list ?? []).filter(c => c.id !== pending?.id), [list, pending])

  const counts = useMemo(() => {
    const out: Record<Band, number> = { far: 0, reach: 0, possible: 0, likely: 0, none: 0 }
    for (const c of visible) out[bandOf(c)]++
    return out
  }, [visible])

  const sorted = useMemo(() => {
    const rows = filter === 'all' ? [...visible] : visible.filter(c => bandOf(c) === filter)
    const byScore = (a: CollegeListItem, b: CollegeListItem, dir: 1 | -1): number => {
      if (a.score === null && b.score === null) return a.name.localeCompare(b.name)
      if (a.score === null) return 1
      if (b.score === null) return -1
      return (a.score - b.score) * dir || a.name.localeCompare(b.name)
    }
    rows.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name)
      if (sort === 'recent') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      return byScore(a, b, sort === 'chance-down' ? -1 : 1)
    })
    return rows
  }, [visible, filter, sort])

  const groups = useMemo(() => {
    if (!grouped) return [{ band: null as Band | null, rows: sorted }]
    const order: Band[] = sort === 'chance-down'
      ? ['likely', 'possible', 'reach', 'far', 'none']
      : ['far', 'reach', 'possible', 'likely', 'none']
    return order
      .map(band => ({ band: band as Band | null, rows: sorted.filter(c => bandOf(c) === band) }))
      .filter(g => g.rows.length > 0)
  }, [grouped, sorted, sort])

  // ── Search ──
  function handleQueryChange(value: string): void {
    setQuery(value)
    setShowDropdown(true)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!value.trim()) {
      currentQueryRef.current = ''
      setSuggestions([])
      setSearchLoading(false)
      return
    }
    setSearchLoading(true)
    debounceRef.current = setTimeout(async () => {
      const q = value
      currentQueryRef.current = q
      try {
        const results = await api.collegeSearch(q)
        if (currentQueryRef.current === q) setSuggestions(results.slice(0, 8))
      } catch {
        if (currentQueryRef.current === q) setSuggestions([])
      } finally {
        if (currentQueryRef.current === q) {
          setSearchLoading(false)
          setSearchedQuery(q)
        }
      }
    }, 300)
  }

  function clearSearch(): void {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    currentQueryRef.current = ''
    setQuery('')
    setSuggestions([])
    setSearchLoading(false)
    setShowDropdown(false)
    inputRef.current?.focus()
  }

  async function handleAdd(name: string, scorecardUnitId?: string): Promise<void> {
    if (addedNames.has(name)) return
    setAdding(name)
    setActionError(null)
    try {
      const item = await api.collegeAdd(name, scorecardUnitId)
      setList(prev => [...(prev ?? []), item])
      clearSearch()
    } catch {
      setActionError(`We could not add ${name}. Try again.`)
    } finally {
      setAdding(null)
    }
  }

  // ── Remove with undo ──
  const commitRemove = useCallback(async (id: number, name: string): Promise<void> => {
    try {
      await api.collegeRemove(id)
      setList(prev => (prev ?? []).filter(i => i.id !== id))
      setInsightsCache(prev => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    } catch {
      setActionError(`We could not remove ${name}. It is back in your list.`)
    } finally {
      setPending(p => (p?.id === id ? null : p))
    }
  }, [setList])

  function flushPending(): void {
    const p = pendingRef.current
    if (!p) return
    clearTimeout(p.timer)
    pendingRef.current = null
    void commitRemove(p.id, p.name)
  }

  function handleRemove(id: number, name: string): void {
    flushPending()
    setActionError(null)
    if (openId === id) setOpenId(null)
    const timer = setTimeout(() => {
      pendingRef.current = null
      void commitRemove(id, name)
    }, UNDO_MS)
    pendingRef.current = { id, name, timer }
    setPending({ id, name })
  }

  function undoRemove(): void {
    const p = pendingRef.current
    if (p) clearTimeout(p.timer)
    pendingRef.current = null
    setPending(null)
  }

  // Leaving the page while a remove is waiting: send it now rather than drop it.
  useEffect(() => () => {
    const p = pendingRef.current
    if (p) { clearTimeout(p.timer); void api.collegeRemove(p.id).catch(() => {}) }
  }, [])

  // ── Insights ──
  async function fetchInsights(id: number): Promise<void> {
    setInsightsCache(prev => ({ ...prev, [id]: { status: 'loading' } }))
    try {
      const data = await api.collegeInsights(id)
      setInsightsCache(prev => ({ ...prev, [id]: { status: 'success', data } }))
    } catch (err) {
      const httpStatus = err instanceof ApiError ? err.httpStatus : undefined
      setInsightsCache(prev => ({ ...prev, [id]: { status: httpStatus === 503 ? 'error-503' : 'error-404' } }))
    }
  }

  function openDetail(id: number): void {
    setOpenId(id)
    if (aiEnabled && insightsCache[id] === undefined) void fetchInsights(id)
  }

  const openItem = openId !== null ? visible.find(c => c.id === openId) ?? null : null
  const total = visible.length

  return (
    <div className="mfs">
      {schoolSite
        ? <SchoolNumbers me={me} meLoaded={meLoaded} onSatSaved={onSatSaved} />
        : <ProfileStrip me={me} meLoaded={meLoaded} rank={rank} />}

      {list !== null && total > 0 ? <Balance counts={counts} /> : null}

      <section className="mfs-card mfs-list" aria-labelledby="mfs-list-h">
        <div className="mfs-list-hd">
          <h2 id="mfs-list-h">Your colleges{list !== null ? <span className="mfs-n">{total}</span> : null}</h2>
          <div
            className="mfs-sr"
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setShowDropdown(false) }}
            onKeyDown={e => { if (e.key === 'Escape') setShowDropdown(false) }}
          >
            <SearchIcon />
            <input
              ref={inputRef}
              className="t7-in"
              type="text"
              placeholder="Search colleges to add"
              aria-label="Search colleges to add"
              aria-expanded={showDropdown && query.trim().length > 0}
              aria-controls="mfs-results"
              autoComplete="off"
              value={query}
              onChange={e => handleQueryChange(e.target.value)}
              onFocus={() => setShowDropdown(true)}
            />
            {query ? <button type="button" className="t7-x mfs-clear" onClick={clearSearch} aria-label="Clear search"><CloseIcon7 /></button> : null}
            {showDropdown && query.trim().length > 0 ? (
              <div className="mfs-rs" id="mfs-results" role="listbox" aria-label="College results" onMouseDown={e => e.preventDefault()}>
                {searchLoading && suggestions.length === 0 ? <div className="mfs-rs-note">Searching</div> : null}
                {!searchLoading && suggestions.length === 0 && searchedQuery === query ? <div className="mfs-rs-note">No colleges match that name.</div> : null}
                {suggestions.map(c => {
                  const already = addedNames.has(c.name)
                  return (
                    <div className="mfs-r1" role="option" aria-selected={already} key={c.unitId}>
                      <div>
                        <b>{c.name}</b>
                        <span>{[c.city, c.state].filter(Boolean).join(', ') || 'College'}</span>
                      </div>
                      {c.score !== null ? <span className="mfs-n sc" title="Score out of 100">{c.score}</span> : <span />}
                      {already ? (
                        <span className="added"><CheckIcon7 />Added</span>
                      ) : (
                        <button type="button" className="t7-btn sm mfs-pill" onClick={() => void handleAdd(c.name, c.unitId)} disabled={adding === c.name} aria-label={`Add ${c.name}`}>
                          <PlusIcon7 />{adding === c.name ? 'Adding' : 'Add'}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : null}
          </div>
        </div>

        {list !== null && total > 0 ? (
          <div className="mfs-tools">
            <div className="mfs-filters" role="group" aria-label="Show">
              <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All<span className="mfs-n">{total}</span></button>
              {BANDS.map(b => (
                <button key={b.id} type="button" aria-pressed={filter === b.id} disabled={counts[b.id] === 0 && filter !== b.id} onClick={() => setFilter(f => (f === b.id ? 'all' : b.id))}>
                  <i className={`b-${b.id}`} aria-hidden="true" />{b.label}<span className="mfs-n">{counts[b.id]}</span>
                </button>
              ))}
              {counts.none > 0 ? (
                <button type="button" aria-pressed={filter === 'none'} onClick={() => setFilter(f => (f === 'none' ? 'all' : 'none'))}>
                  <i className="b-none" aria-hidden="true" />No score<span className="mfs-n">{counts.none}</span>
                </button>
              ) : null}
            </div>
            <div className="mfs-sort">
              <label className="mfs-check">
                <input type="checkbox" checked={grouped} onChange={e => setGrouped(e.target.checked)} />
                Group by label
              </label>
              <label className="mfs-sel">
                <span>Sort</span>
                <select value={sort} onChange={e => setSort(e.target.value as SortKey)}>
                  {SORTS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
            </div>
          </div>
        ) : null}

        {actionError ? (
          <div className="mfs-note warn" role="alert">
            <WarnIcon7 /><span>{actionError}</span>
            <button type="button" className="t7-btn sm mfs-pill" onClick={() => setActionError(null)}>Dismiss</button>
          </div>
        ) : null}

        {listError ? (
          <div className="mfs-note warn" role="alert">
            <WarnIcon7 /><span>We could not load your saved colleges.</span>
            <button type="button" className="t7-btn sm mfs-pill" onClick={onRetryList}>Try again</button>
          </div>
        ) : list === null ? (
          <div className="mfs-rows" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map(i => (
              <div key={i} className="mfs-row sk">
                <div className="mfs-sk" style={{ height: 14, width: `${48 - i * 4}%` }} />
                <div className="mfs-sk" style={{ height: 10, width: 120 }} />
                <div className="mfs-sk" style={{ height: 22, width: 80, borderRadius: 999 }} />
              </div>
            ))}
          </div>
        ) : total === 0 ? (
          <div className="mfs-empty">
            <h3>Add your first college to see your chances</h3>
            <p>Each college gets a score out of 100 from its admissions data and your GPA and SAT.</p>
            <button type="button" className="t7-btn pri mfs-pill" onClick={() => { inputRef.current?.focus(); setShowDropdown(true) }}>
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.6" /><path d="m13.2 13.2 3.6 3.6" /></svg>
              Search colleges
            </button>
          </div>
        ) : sorted.length === 0 ? (
          <div className="mfs-empty sm">
            <p>No colleges with that label.</p>
            <button type="button" className="t7-btn sm mfs-pill" onClick={() => setFilter('all')}>Show all</button>
          </div>
        ) : (
          <div className="mfs-rows">
            {groups.map(g => (
              <div key={g.band ?? 'all'} className="mfs-grp">
                {g.band ? (
                  <h3 className="mfs-grp-h"><i className={`b-${g.band}`} aria-hidden="true" />{BAND_LABEL[g.band]}<span className="mfs-n">{g.rows.length}</span></h3>
                ) : null}
                <ul>
                  {g.rows.map(item => {
                    const band = bandOf(item)
                    const place = [item.city, item.state].filter(Boolean).join(', ')
                    return (
                      <li key={item.id} className="mfs-row">
                        <button
                          type="button"
                          className="mfs-row-main"
                          onClick={() => openDetail(item.id)}
                          aria-label={`${item.name}${item.score !== null ? `, score ${item.score} of 100, ${BAND_LABEL[band]}` : ', no score yet'}. Open details`}
                        >
                          <span className="mfs-row-name">
                            <b>{item.name}</b>
                            {place ? <span>{place}</span> : null}
                          </span>
                          <span className="mfs-row-sc" aria-hidden="true">
                            {item.score !== null ? (
                              <>
                                <b className="mfs-n">{item.score}</b>
                                <span className="mfs-meter"><i className={`b-${band}`} style={{ width: `${item.score}%` }} /></span>
                              </>
                            ) : <span className="mfs-muted">No score</span>}
                          </span>
                          <span className="mfs-row-chip" aria-hidden="true"><Chip band={band} /></span>
                        </button>
                        <span className="mfs-acts">
                          {aiEnabled ? (
                            <button type="button" onClick={() => openDetail(item.id)} aria-label={`Insights for ${item.name}`}>Insights</button>
                          ) : null}
                          <button type="button" className="rm" onClick={() => handleRemove(item.id, item.name)} aria-label={`Remove ${item.name}`}>Remove</button>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {openItem ? (
        <Drawer
          item={openItem}
          gpa={scoreGpa}
          sat={sat}
          insight={insightsCache[openItem.id]}
          aiEnabled={aiEnabled}
          onRetryInsights={() => void fetchInsights(openItem.id)}
          onRemove={() => handleRemove(openItem.id, openItem.name)}
          onClose={() => setOpenId(null)}
        />
      ) : null}

      <div className="mfs-toasts" aria-live="polite">
        {pending ? (
          <div className="mfs-toast" key={pending.id}>
            <span>Removed {pending.name}</span>
            <button type="button" onClick={undoRemove}>Undo</button>
            <i className="mfs-toast-t" style={{ animationDuration: `${UNDO_MS}ms` }} aria-hidden="true" />
          </div>
        ) : null}
      </div>
    </div>
  )
}
