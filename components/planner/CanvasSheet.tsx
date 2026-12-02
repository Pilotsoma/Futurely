'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import Sheet from './Sheet'
import { SORTED_ISD_LIST, isCollegeIsd } from '../../lib/isds'
import type { CanvasStatus } from '../../lib/api'
import { formatRelativeTime } from './planUtils'

// Static: never depends on state, so it is computed once at module load.
const CANVAS_DISTRICTS = SORTED_ISD_LIST.filter(d => d.canvasUrl)

export interface CanvasConnection {
  canvasInstanceUrl: string
  canvasUserName: string | null
  lastSynced: string | null
  syncError: string | null
}

interface CanvasSheetProps {
  status: CanvasStatus | null
  connections: CanvasConnection[]
  busy: boolean
  error: string | null
  onClose: () => void
  onSync: () => void
  /** Resolves true when the connection worked, so the form can close. */
  onConnect: (url: string, token: string) => Promise<boolean>
  onDisconnect: (url: string) => void
}

/** Canvas connect, sync and disconnect, in the side sheet opened from the Canvas menu. */
export default function CanvasSheet({ status, connections, busy, error, onClose, onSync, onConnect, onDisconnect }: CanvasSheetProps) {
  const connected = !!status?.connected
  const [showForm, setShowForm] = useState(!connected)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const districtRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (districtRef.current && !districtRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return CANVAS_DISTRICTS.filter(d => d.name.toLowerCase().includes(q) || d.state.toLowerCase().includes(q))
  }, [search])

  function resetForm() {
    setUrl('')
    setToken('')
    setSearch('')
    setOpen(false)
    setPicked(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (await onConnect(url.trim(), token.trim())) {
      resetForm()
      setShowForm(false)
    }
  }

  const canConnect = !busy && url.trim() !== '' && token.trim() !== ''

  if (connected && !showForm) {
    return (
      <Sheet title="Canvas" onClose={onClose}>
        <div className="t7-sheet-b">
          <p>Canvas assignments flow into Plan each time you sync.</p>
          <div className="pl-cn-top">
            <b>Connected</b>
            <div className="pl-cn-acts">
              <button type="button" className="t7-btn sm" onClick={onSync} disabled={busy}>{busy ? 'Syncing' : 'Sync all'}</button>
              {connections.length < 2 && (
                <button type="button" className="t7-btn sm" onClick={() => setShowForm(true)} disabled={busy}>Add another</button>
              )}
            </div>
          </div>
          <div className="pl-cn-list">
            {connections.map(c => (
              <div key={c.canvasInstanceUrl} className="pl-cn">
                <div className="pl-cn-main">
                  <b>{c.canvasUserName ?? c.canvasInstanceUrl}</b>
                  <span>{isCollegeIsd(c.canvasInstanceUrl) ? 'College' : 'High school'} · {c.canvasInstanceUrl}</span>
                  <span className={c.syncError === 'TOKEN_REVOKED' ? 'pl-cn-warn' : undefined}>
                    {c.syncError === 'TOKEN_REVOKED' ? 'Token expired. Disconnect and connect again.' : `Synced ${formatRelativeTime(c.lastSynced)}`}
                  </span>
                </div>
                <button type="button" className="t7-btn sm" onClick={() => onDisconnect(c.canvasInstanceUrl)} disabled={busy}>Disconnect</button>
              </div>
            ))}
          </div>
          {error && <p className="pl-err" role="alert">{error}</p>}
        </div>
      </Sheet>
    )
  }

  return (
    <Sheet
      title={connected ? 'Add another Canvas account' : 'Link your Canvas account'}
      onClose={onClose}
      focusFirstField={false}
      footer={
        <>
          <button type="submit" form="pl-canvas-form" className="t7-btn pri" disabled={!canConnect}>{busy ? 'Connecting' : 'Connect Canvas'}</button>
          {connected && <button type="button" className="t7-btn" onClick={() => { resetForm(); setShowForm(false) }}>Back</button>}
        </>
      }
    >
      <form id="pl-canvas-form" className="t7-sheet-b" onSubmit={e => void submit(e)}>
        <p>Get your token in Canvas: Profile, Settings, Approved Integrations, New Access Token.</p>
        <div className="t7-fd">
          <label htmlFor="pl-district">School district</label>
          <div className="pl-dd" ref={districtRef}>
            <input
              id="pl-district"
              className="t7-in"
              type="text"
              placeholder="Search your school district"
              autoComplete="off"
              value={open ? search : (picked ?? search)}
              onChange={e => { setSearch(e.target.value); setOpen(true); setPicked(null) }}
              onFocus={() => { setOpen(true); setSearch('') }}
            />
            {open && (
              <div className="pl-dd-list" role="listbox">
                {filtered.length === 0 ? (
                  <div className="pl-dd-none">No districts found. Enter your Canvas URL below.</div>
                ) : filtered.map(d => (
                  <button
                    key={d.canvasUrl}
                    type="button"
                    role="option"
                    aria-selected={picked === `${d.name} (${d.state})`}
                    onClick={() => { setPicked(`${d.name} (${d.state})`); setUrl(d.canvasUrl ?? ''); setOpen(false); setSearch('') }}
                  >
                    {d.name}<span>{d.state}</span>
                  </button>
                ))}
                <button type="button" role="option" aria-selected={false} onClick={() => { setPicked('Other'); setUrl(''); setOpen(false) }}>
                  Other, enter the URL manually
                </button>
              </div>
            )}
          </div>
        </div>
        <label className="t7-fd">
          Canvas address
          <input className="t7-in" type="text" placeholder="katyisd.instructure.com" value={url} onChange={e => setUrl(e.target.value)} required />
        </label>
        <label className="t7-fd">
          Access token
          <input className="t7-in" type="password" placeholder="Canvas personal access token" value={token} onChange={e => setToken(e.target.value)} required autoComplete="off" />
        </label>
        {error && <p className="pl-err" role="alert">{error}</p>}
      </form>
    </Sheet>
  )
}
