'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { api, ApiError, type CollegeInsights, type CollegeListItem, type CollegeSearchResult, type StudentData } from '@/lib/api'
import { CheckIcon7, CloseIcon7, PlusIcon7, WarnIcon7 } from '@/components/v7/icons'
import { fmtGpa, noDash, timeAgo } from './shared'
import { AiOnly, useIsSchoolSite } from '@/components/providers/SiteModeProvider'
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
  /** School site only: scores a college from the student's own GPA and SAT. Null on the full site. */
  scoreFor: ((c: CollegeNumbers) => CollegeScore) | null
  /** School site only: reloads the account after the student saves a new SAT. */
  onSatSaved: () => Promise<void>
}

function SearchIcon(): React.JSX.Element {
  return (
    <svg className="mf-si" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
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

function InsightsSkeleton(): React.JSX.Element {
  return (
    <div className="mf-ins" aria-hidden="true">
      <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
        <div className="mf-sk" style={{ height: 13, width: 70 }} />
        <div className="mf-sk" style={{ height: 14, width: '100%' }} />
        <div className="mf-sk" style={{ height: 14, width: '90%' }} />
        <div className="mf-sk" style={{ height: 14, width: '70%' }} />
      </div>
      <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
        <div className="mf-sk" style={{ height: 13, width: 90 }} />
        {[80, 92, 66].map(w => <div key={w} className="mf-sk" style={{ height: 14, width: `${w}%` }} />)}
      </div>
    </div>
  )
}

function InsightsContent({ data, score }: { data: CollegeInsights; score: number | null }): React.JSX.Element {
  const shownScore = data.score ?? score
  const steps = data.actionableSteps
  return (
    <div className={`mf-ins${steps.length === 0 ? ' one' : ''}`}>
      <div>
        <h4>{shownScore !== null ? `Why ${shownScore}` : 'About this college'}</h4>
        <p>{noDash(data.narrativeSummary)}</p>
        <p>Generated {timeAgo(data.generatedAt)} by Futurely AI. It can be wrong.</p>
      </div>
      {steps.length > 0 ? (
        <div>
          <h4>Action steps</h4>
          {steps.map((s, i) => (
            <div className="mf-as" key={i}>
              <span className="num">{i + 1}</span>
              <span>{noDash(s.step)}</span>
              {s.priority === 'high'
                ? <span className="mf-flag"><FlagIcon />High</span>
                : <span />}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function parseRank(raw: string | null | undefined): { rank: number; of: number } | null {
  const m = raw ? /(\d+)\D+(\d+)/.exec(raw) : null
  if (!m) return null
  const rank = Number(m[1])
  const of = Number(m[2])
  return rank > 0 && of >= rank ? { rank, of } : null
}

export default function CollegesTab({ me, meLoaded, list, listError, onRetryList, setList, scoreFor, onSatSaved }: Props): React.JSX.Element {
  // The school site (myfuturely.app) has no school portal: the student types in
  // their own GPA and SAT (SchoolNumbers), and scores come from scoreFor.
  const schoolSite = useIsSchoolSite()
  const [myGpa] = useMyGpa()
  const [portalGpa, setPortalGpa] = useState<{ unweightedGpa: number | null; weightedGpa: number | null } | null>(null)
  const [portalGpaLoaded, setPortalGpaLoaded] = useState(false)
  const [rank, setRank] = useState<{ rank: number; of: number } | null>(null)

  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<CollegeSearchResult[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchedQuery, setSearchedQuery] = useState('')
  const [showDropdown, setShowDropdown] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [insightsCache, setInsightsCache] = useState<Record<number, InsightState>>({})

  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const currentQueryRef = useRef('')

  useEffect(() => {
    if (schoolSite) return
    api.portalGpa()
      .then(d => setPortalGpa({ unweightedGpa: d.unweightedGpa, weightedGpa: d.weightedGpa }))
      .catch(() => {})
      .finally(() => setPortalGpaLoaded(true))
    api.portalTranscript()
      .then(d => setRank(parseRank(d.transcript.classRank)))
      .catch(() => {}) // rank is optional; the bar stays hidden without it
  }, [schoolSite])

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current) }, [])

  const statsReady = meLoaded && portalGpaLoaded
  const profile = me?.profile ?? null
  const weightedGpa = (portalGpa?.weightedGpa ?? 0) > 0 ? portalGpa?.weightedGpa : profile?.weightedGpa
  const unweightedGpa = (portalGpa?.unweightedGpa ?? 0) > 0 ? portalGpa?.unweightedGpa : profile?.unweightedGpa
  const weighted = fmtGpa(weightedGpa)
  const unweighted = fmtGpa(unweightedGpa)
  const sat = profile?.satScore && profile.satScore > 0 ? profile.satScore : null
  const act = profile?.actScore && profile.actScore > 0 ? profile.actScore : null
  const hasStats = schoolSite
    ? gpaNumber(myGpa.unweighted, UNWEIGHTED_MAX) !== null || sat !== null
    : weighted !== null || unweighted !== null || sat !== null

  const addedNames = useMemo(() => new Set((list ?? []).map(l => l.name)), [list])

  // Likelihood mix for the third card
  const mix = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of list ?? []) {
      const key = c.score === null ? 'no score yet' : (c.label ?? 'no score yet').toLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts.entries()].map(([k, n]) => `${n} ${k}`).join(', ')
  }, [list])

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

  async function handleRemove(id: number, name: string): Promise<void> {
    setRemoving(id)
    setActionError(null)
    try {
      await api.collegeRemove(id)
      setList(prev => (prev ?? []).filter(i => i.id !== id))
      if (expandedId === id) setExpandedId(null)
      setInsightsCache(prev => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    } catch {
      setActionError(`We could not remove ${name}. Try again.`)
    } finally {
      setRemoving(null)
    }
  }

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

  function handleToggleInsights(id: number): void {
    if (expandedId === id) {
      setExpandedId(null)
      return
    }
    setExpandedId(id)
    if (insightsCache[id] === undefined) void fetchInsights(id)
  }

  const count = list?.length ?? 0

  return (
    <>
      {/* Stat cards; on the school site, the student's own numbers instead */}
      {schoolSite ? <SchoolNumbers me={me} meLoaded={meLoaded} onSatSaved={onSatSaved} /> : (
        <div className="t7-kpis" style={{ '--cols': 3 } as React.CSSProperties}>
          <div className="t7-k mf-k">
            <div className="t7-k-l"><span>GPA</span></div>
            {!statsReady ? (
              <div className="mf-kr" aria-hidden="true"><div className="mf-sk" style={{ width: 150, height: 52 }} /></div>
            ) : weighted !== null || unweighted !== null ? (
              <div className="mf-kr">
                <div className="mf-kn">
                  {weighted ?? unweighted}
                  <small>{weighted !== null ? 'weighted' : 'unweighted'}</small>
                </div>
                {rank ? (
                  <div className="mf-rk" aria-hidden="true">
                    <div><i style={{ width: `${((rank.of - rank.rank) / rank.of) * 100}%` }} /></div>
                    <span className="mf-cap">Rank {rank.rank} of {rank.of}</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="mf-kr"><div className="mf-kn txt">Not synced yet</div></div>
            )}
            {statsReady ? (
              weighted !== null && unweighted !== null
                ? <p>{unweighted} unweighted.</p>
                : <p>Connect your school in <Link href="/settings" style={{ color: 'var(--link)', fontWeight: 500, textDecoration: 'none' }}>Settings</Link> to see your GPA.</p>
            ) : <p>&nbsp;</p>}
          </div>

          <div className="t7-k mf-k">
            <div className="t7-k-l">
              <span>SAT</span>
              {statsReady && sat !== null ? <Link href="/settings">Edit in Settings</Link> : null}
            </div>
            {!statsReady ? (
              <div className="mf-kr" aria-hidden="true"><div className="mf-sk" style={{ width: 150, height: 52 }} /></div>
            ) : sat !== null ? (
              <div className="mf-kr">
                <div className="mf-kn">{sat}<small>of 1600</small></div>
                <div className="mf-rk" aria-hidden="true">
                  <div><i style={{ width: `${Math.min(100, (sat / 1600) * 100)}%` }} /></div>
                  <span className="mf-cap">{act !== null ? `ACT ${act}` : 'ACT not added'}</span>
                </div>
              </div>
            ) : (
              <div className="mf-kr"><Link href="/settings" className="t7-btn pri">Add your SAT in Settings</Link></div>
            )}
            {statsReady ? (
              <p>{sat !== null ? 'Scores come from Academic info in Settings.' : 'Your college scores use your GPA alone until you add it.'}</p>
            ) : <p>&nbsp;</p>}
          </div>

          <div className="t7-k mf-k">
            <div className="t7-k-l"><span>Colleges added</span></div>
            {list === null && !listError ? (
              <div className="mf-kr" aria-hidden="true"><div className="mf-sk" style={{ width: 80, height: 52 }} /></div>
            ) : list === null ? (
              <div className="mf-kr"><div className="mf-kn txt">Not loaded</div></div>
            ) : (
              <div className="mf-kr">
                <div className="mf-kn">{count}</div>
                {count > 0 ? (
                  <div className="mf-pd" aria-hidden="true">
                    <div>{(list ?? []).slice(0, 12).map(c => <i key={c.id} className={c.score === null ? 'l' : ''} />)}</div>
                    <span className="mf-cap">{mix}</span>
                  </div>
                ) : null}
              </div>
            )}
            <p>Scores use your GPA, rank and SAT.</p>
          </div>
        </div>
      )}

      {/* Saved colleges + search */}
      <div className="mf-ch">
        <h2>Saved colleges{list !== null ? <span>{count} saved</span> : null}</h2>
        <div
          className="mf-sr"
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setShowDropdown(false) }}
          onKeyDown={e => { if (e.key === 'Escape') setShowDropdown(false) }}
        >
          <SearchIcon />
          <input
            ref={inputRef}
            className="t7-in"
            type="text"
            placeholder="Search colleges by name"
            aria-label="Search colleges"
            aria-expanded={showDropdown && query.trim().length > 0}
            aria-controls="mf-results"
            autoComplete="off"
            value={query}
            onChange={e => handleQueryChange(e.target.value)}
            onFocus={() => setShowDropdown(true)}
          />
          {query ? (
            <button type="button" className="t7-x mf-clear" onClick={clearSearch} aria-label="Clear search"><CloseIcon7 /></button>
          ) : null}

          {showDropdown && query.trim().length > 0 ? (
            <div className="mf-rs" id="mf-results" role="listbox" aria-label="College results" onMouseDown={e => e.preventDefault()}>
              {searchLoading && suggestions.length === 0 ? <div className="mf-rs-note">Searching</div> : null}
              {!searchLoading && suggestions.length === 0 && searchedQuery === query ? (
                <div className="mf-rs-note">No colleges match that name.</div>
              ) : null}
              {suggestions.map(c => {
                const already = addedNames.has(c.name)
                const score = scoreFor ? scoreFor(c).score : c.score
                return (
                  <div className="mf-r1" role="option" aria-selected={already} key={c.unitId}>
                    <div>
                      <b>{c.name}</b>
                      <span>{[c.city, c.state].filter(Boolean).join(', ') || 'College'}</span>
                    </div>
                    {score !== null
                      ? <span className="sc" title="Score out of 100">{score}</span>
                      : <span />}
                    {already ? (
                      <span className="added"><CheckIcon7 />Added</span>
                    ) : (
                      <button
                        type="button"
                        className="t7-btn"
                        onClick={() => void handleAdd(c.name, c.unitId)}
                        disabled={adding === c.name}
                        aria-label={`Add ${c.name}`}
                      >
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

      {actionError ? (
        <div className="mf-msg" role="alert">
          <WarnIcon7 />
          <span>{actionError}</span>
          <button type="button" className="t7-btn sm" onClick={() => setActionError(null)}>Dismiss</button>
        </div>
      ) : null}

      {/* List states */}
      {listError ? (
        <div className="mf-msg" role="alert">
          <WarnIcon7 />
          <span>We could not load your saved colleges.</span>
          <button type="button" className="t7-btn sm" onClick={onRetryList}>Try again</button>
        </div>
      ) : list === null ? (
        <div className="mf-cg" aria-hidden="true">
          {[0, 1, 2].map(i => (
            <div key={i} className="t7-panel mf-cc">
              <div className="mf-sk" style={{ height: 24, width: '70%' }} />
              <div className="mf-sk" style={{ height: 8 }} />
              <div className="mf-sk" style={{ height: 16, width: '40%' }} />
            </div>
          ))}
        </div>
      ) : count === 0 ? (
        <div className="t7-panel mf-empty">
          <h3>No colleges yet</h3>
          <p>Search by name above to add the colleges you are interested in. Each one gets a score out of 100.</p>
          <button type="button" className="t7-btn pri" onClick={() => inputRef.current?.focus()}>Search colleges</button>
        </div>
      ) : (
        <div className={`mf-cg${expandedId !== null ? ' has' : ''}`}>
          {list.map(item => {
            const isOpen = expandedId === item.id
            const insight = insightsCache[item.id]
            const place = [item.city, item.state].filter(Boolean).join(', ')
            return (
              <article key={item.id} className={`t7-panel mf-cc${isOpen ? ' open' : ''}`}>
                <div className="mf-cc-t">
                  <div>
                    <h3>{item.name}</h3>
                    {place ? <p>{place}</p> : null}
                  </div>
                  {item.score !== null ? (
                    <div className="mf-sc" aria-label={`Score ${item.score} out of 100`}>{item.score}<small>of 100</small></div>
                  ) : null}
                </div>

                {item.score !== null ? (
                  <div className="mf-lk">
                    <div className="tr" role="img" aria-label={`Likelihood ${item.score} of 100`}><i style={{ width: `${item.score}%` }} /></div>
                    <b>{item.label}</b>
                  </div>
                ) : (
                  <p className="mf-hint">
                    {hasStats
                      ? 'No score for this college yet. We need its admissions data.'
                      : schoolSite
                        ? 'Add your GPA or SAT under Your numbers to see a score.'
                        : <>Add your GPA and SAT in <Link href="/settings">Settings</Link> to see a score.</>}
                  </p>
                )}

                {isOpen ? (
                  <div id={`mf-ins-${item.id}`}>
                    {(insight === undefined || insight.status === 'loading') ? <InsightsSkeleton /> : null}
                    {insight?.status === 'error-404' ? (
                      <div className="mf-insw"><div className="mf-msg"><WarnIcon7 /><span>We do not have enough admissions data for this college yet.</span></div></div>
                    ) : null}
                    {insight?.status === 'error-503' ? (
                      <div className="mf-insw">
                        <div className="mf-msg"><WarnIcon7 /><span>Insights are temporarily unavailable. Try again in a bit.</span></div>
                        <button type="button" className="t7-btn" onClick={() => void fetchInsights(item.id)}>Try again</button>
                      </div>
                    ) : null}
                    {insight?.status === 'success' ? <InsightsContent data={insight.data} score={item.score} /> : null}
                  </div>
                ) : null}

                <div className="mf-cc-f">
                  {/* Insights are written by AI, which the school site does not have. */}
                  <AiOnly>
                    <button
                      type="button"
                      onClick={() => handleToggleInsights(item.id)}
                      aria-expanded={isOpen}
                      aria-controls={`mf-ins-${item.id}`}
                      aria-label={`${isOpen ? 'Hide' : 'Show'} admission insights for ${item.name}`}
                    >
                      {isOpen ? 'Hide insights' : 'Insights'}
                    </button>
                  </AiOnly>
                  <button
                    type="button"
                    className="rm"
                    onClick={() => void handleRemove(item.id, item.name)}
                    disabled={removing === item.id}
                    aria-label={`Remove ${item.name}`}
                  >
                    {removing === item.id ? 'Removing' : 'Remove'}
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </>
  )
}
