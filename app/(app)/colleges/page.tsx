'use client'

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams } from 'next/navigation'
import { api, type CollegeListItem, type StudentData } from '@/lib/api'
import RoadmapTab from './RoadmapTab'
import CollegesTab from './CollegesTab'
import SkyRoadmapTab from './SkyRoadmapTab'
import SkyCollegesTab from './SkyCollegesTab'
import { useUiLook } from '@/lib/uiLook'
import './future.css'
import './future-sky.css'

import { scoreCollege, type CollegeNumbers, type CollegeScore } from '@/lib/collegeScore'
import { gpaNumber, useMyGpa, UNWEIGHTED_MAX } from '@/lib/myGpa'
import { AiOnly, useIsSchoolSite } from '../../../components/providers/SiteModeProvider'

const AgentPanel = dynamic(() => import('../../../components/agent/AgentPanel'))

// My Future: Roadmap and Colleges under one header. /colleges?tab=colleges opens the second tab.

type Tab = 'roadmap' | 'colleges'

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'roadmap', label: 'Roadmap' },
  { id: 'colleges', label: 'Colleges' },
]

function MyFuture(): React.JSX.Element {
  const params = useSearchParams()
  // The sky look (Settings → Appearance) gets the redesigned tabs; the classic look keeps the originals.
  const sky = useUiLook() === 'sky'
  const Roadmap = sky ? SkyRoadmapTab : RoadmapTab
  const Colleges = sky ? SkyCollegesTab : CollegesTab
  const [tab, setTab] = useState<Tab>(params.get('tab') === 'colleges' ? 'colleges' : 'roadmap')
  // A tab mounts the first time it is opened and then stays, so going back and
  // forth does not refetch (the roadmap goals come from an AI call).
  const [seen, setSeen] = useState<Record<Tab, boolean>>({ roadmap: tab === 'roadmap', colleges: tab === 'colleges' })

  const [me, setMe] = useState<StudentData | null>(null)
  const [meLoaded, setMeLoaded] = useState(false)
  const [list, setList] = useState<CollegeListItem[] | null>(null)
  const [listError, setListError] = useState(false)

  useEffect(() => {
    api.me().then(setMe).catch(() => {}).finally(() => setMeLoaded(true))
  }, [])

  // The school site (myfuturely.app) has no school portal: college chances
  // there use the GPA the student typed in (kept on this device) and the SAT
  // on their account, scored in the browser (lib/collegeScore.ts).
  const schoolSite = useIsSchoolSite()
  const [myGpa] = useMyGpa()
  const schoolGpa = gpaNumber(myGpa.unweighted, UNWEIGHTED_MAX)
  const schoolSat = me?.profile?.satScore && me.profile.satScore > 0 ? me.profile.satScore : null
  const scoreFor = useMemo<((c: CollegeNumbers) => CollegeScore) | null>(
    () => (schoolSite ? c => scoreCollege({ gpa: schoolGpa, sat: schoolSat }, c) : null),
    [schoolSite, schoolGpa, schoolSat],
  )
  const shownList = useMemo(
    () => (list && scoreFor ? list.map(item => ({ ...item, ...scoreFor(item) })) : list),
    [list, scoreFor],
  )
  const reloadMe = useCallback(async () => {
    try { setMe(await api.me()) } catch { /* the saved SAT shows on the next visit */ }
  }, [])

  const loadList = useCallback(() => {
    setListError(false)
    api.collegeList().then(setList).catch(() => setListError(true))
  }, [])
  useEffect(() => { loadList() }, [loadList])

  const openTab = useCallback((next: Tab) => {
    setTab(next)
    setSeen(s => (s[next] ? s : { ...s, [next]: true }))
  }, [])
  const openColleges = useCallback(() => openTab('colleges'), [openTab])

  function onTabKey(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const i = TABS.findIndex(t => t.id === tab)
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]
    openTab(next.id)
    requestAnimationFrame(() => document.getElementById(`mf-tab-${next.id}`)?.focus())
  }

  const gradYear = me?.profile?.graduationYear ?? null
  const classLine = gradYear ? `Class of ${gradYear}` : ''
  const sub = tab === 'colleges'
    ? `${classLine ? `${classLine}. ` : ''}Search and track the colleges you want to get into.`
    : classLine

  return (
    <div className="mf-page">
      <div className="t7-ph">
        <div>
          <h1>My Future</h1>
          {sub ? <p>{sub}</p> : null}
        </div>
        <AiOnly>
          <div className="mf-ai">
            <AgentPanel
              module="ROADMAP"
              buttonLabel="Ask AI about my plan"
              inputPlaceholder="e.g. What courses should I take next year for my college goals?"
            />
          </div>
        </AiOnly>
      </div>

      <div className="t7-tabs" role="tablist" aria-label="My Future sections" onKeyDown={onTabKey}>
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`mf-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`mf-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? 'on' : undefined}
            onClick={() => openTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mf-page" role="tabpanel" id="mf-panel-roadmap" aria-labelledby="mf-tab-roadmap" hidden={tab !== 'roadmap'}>
        {seen.roadmap ? <Roadmap me={me} colleges={shownList} onOpenColleges={openColleges} /> : null}
      </div>
      <div className="mf-page" role="tabpanel" id="mf-panel-colleges" aria-labelledby="mf-tab-colleges" hidden={tab !== 'colleges'}>
        {seen.colleges ? (
          <Colleges
            me={me} meLoaded={meLoaded} list={shownList} listError={listError} onRetryList={loadList} setList={setList}
            scoreFor={scoreFor} onSatSaved={reloadMe}
          />
        ) : null}
      </div>
    </div>
  )
}

export default function MyFuturePage(): React.JSX.Element {
  return (
    <Suspense fallback={null}>
      <MyFuture />
    </Suspense>
  )
}
