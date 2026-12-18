'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, AppNotification } from '../../lib/api'
import UserProfileModal from './UserProfileModal'
import {
  UserIcon, HeartFilledIcon, BooksIcon,
  ClipboardIcon, SchoolBuildingIcon, HandshakeIcon, PencilIcon, SparklesIcon,
  CheckCircleIcon, ChatBubbleIcon, BellIcon,
  BarChartIcon, XMarkIcon,
} from '@/components/icons'
import { BellIcon7 } from '@/components/v7/icons'

// Module-level dedup set, shared across all instances so toasts fire only once
const _seen = new Set<number>()

interface Toast { id: string; notif: AppNotification }

function timeAgo(iso: string): string {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

// Row timestamp in the v7 style: time today, "Yesterday", weekday this week, else month and day.
function whenLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(d)) / 86_400_000)
  if (days <= 0) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function senderFirst(notif: AppNotification): string {
  const raw = notif.sender.name
  if (!raw) return 'User'
  if (raw.includes(',')) {
    const parts = raw.split(',')
    const given = parts[1]?.trim().split(' ')[0] ?? ''
    return given.charAt(0).toUpperCase() + given.slice(1).toLowerCase()
  }
  return raw.split(' ')[0]
}

function ToastStack({ toasts, onDismiss, nav = false }: { toasts: Toast[]; onDismiss: (id: string) => void; nav?: boolean }) {
  return (
    <div
      className={nav ? 't7-toasts' : undefined}
      style={nav ? undefined : { position: 'fixed', bottom: 24, right: 16, zIndex: 9999, display: 'flex', flexDirection: 'column', gap: 10, pointerEvents: 'none', maxWidth: 360, width: 'calc(100vw - 32px)' }}
    >
    {toasts.map(t => {
      const name = senderFirst(t.notif)
      const { icon: toastIcon, accent, text } = ((): { icon: React.ReactNode; accent: string; text: string } => {
        switch (t.notif.type) {
          case 'LIKE':             return { icon: <HeartFilledIcon size={20}/>, accent: '#EF4444', text: `${name} liked your post` }
          case 'COMMENT':          return { icon: <ChatBubbleIcon size={20}/>, accent: '#3B82F6', text: `${name} commented on your post` }
          case 'FOLLOW':           return { icon: <UserIcon size={20}/>, accent: '#2D6A4F', text: `${name} started following you` }
          case 'ASSIGNMENT_CREATED':              return { icon: <BooksIcon size={20}/>, accent: '#2979FF', text: t.notif.preview ?? 'New assignment added' }
          case 'ASSIGNMENT_DUE_SOON':             return { icon: <BooksIcon size={20}/>, accent: '#F59E0B', text: t.notif.preview ?? 'An assignment is due soon' }
          case 'TEACHER_ASSIGNMENT':              return { icon: <ClipboardIcon size={20}/>, accent: '#2979FF', text: `${name} posted: ${t.notif.preview ?? 'New assignment'}` }
          case 'CLASSROOM_JOINED':                return { icon: <SchoolBuildingIcon size={20}/>, accent: '#10B981', text: `You joined ${t.notif.preview ?? 'a classroom'}` }
          case 'COUNSELOR_LINKED':                return { icon: <HandshakeIcon size={20}/>, accent: '#3B82F6', text: `${name} is now your counselor` }
          case 'COUNSELOR_NOTE_ADDED':            return { icon: <PencilIcon size={20}/>, accent: '#2979FF', text: `${name} added a note for you` }
          case 'COUNSELOR_RECOMMENDATION_ADDED':  return { icon: <SparklesIcon size={20}/>, accent: '#EAB308', text: `${name} recommended ${t.notif.preview ?? 'a course'}` }
          case 'ACTION_ITEM_CREATED':             return { icon: <CheckCircleIcon size={20}/>, accent: '#22C55E', text: `${name} assigned you: ${t.notif.preview ?? 'a task'}` }
          case 'GPA_CHECKIN':                      return { icon: <BarChartIcon size={20}/>, accent: '#10B981', text: t.notif.preview ?? 'Your GPA check-in is ready' }
          case 'CANVAS_ANNOUNCEMENT':             return { icon: <BellIcon size={20}/>, accent: '#2979FF', text: t.notif.postId && t.notif.preview ? `New announcement in ${t.notif.preview}` : (t.notif.preview ?? 'New Canvas announcement') }
          case 'CANVAS_MESSAGE':                  return { icon: <ChatBubbleIcon size={20}/>, accent: '#2979FF', text: t.notif.postId && t.notif.preview ? `New Canvas message from ${t.notif.preview}` : (t.notif.preview ?? 'New Canvas message') }
          default:                                return { icon: <BellIcon size={20}/>, accent: 'var(--primary)', text: t.notif.preview ?? 'New notification' }
        }
      })()
      return (
        <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--surface)', border: '1px solid var(--border)', borderLeft: `4px solid ${accent}`, borderRadius: 12, padding: '13px 14px', boxShadow: 'var(--shadow-lg)', pointerEvents: 'auto', animation: 'fadeUp 0.2s ease' }}>
          <span style={{ flexShrink: 0, lineHeight: 1, display: 'flex', alignItems: 'center', color: accent }}>{toastIcon}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', lineHeight: 1.4 }}>{text}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{timeAgo(t.notif.createdAt)}</div>
          </div>
          <button style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', lineHeight: 1, flexShrink: 0, padding: '0 0 0 4px', pointerEvents: 'auto', display: 'flex' }} onClick={() => onDismiss(t.id)} aria-label="Dismiss"><XMarkIcon size={14} /></button>
        </div>
      )
    })}
    </div>
  )
}

interface Props {
  showToasts?: boolean
  collapsed?: boolean
  onOpenProfile?: (userId: number) => void
  /** 'nav' renders the Throughline v7 top-nav bell and panel. Without it the legacy sidebar-style bell renders (still used by the old dashboard header). */
  variant?: 'nav'
}

export default function NotificationBell({ showToasts = false, collapsed = false, onOpenProfile, variant }: Props) {
  const router = useRouter()
  const [notifs, setNotifs]         = useState<AppNotification[]>([])
  const [unread, setUnread]         = useState(0)
  const [showPanel, setShowPanel]   = useState(false)
  const [toasts, setToasts]         = useState<Toast[]>([])
  const [panelPos, setPanelPos]     = useState<{ top: number; left: number }>({ top: 0, left: 0 })
  const [profileUserId, setProfileUserId] = useState<number | null>(null)
  const [currentUserId, setCurrentUserId] = useState<number>(0)
  const bellRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const pushToast = useCallback((notif: AppNotification) => {
    if (!showToasts || _seen.has(notif.id)) return
    _seen.add(notif.id)
    const id = `${Date.now()}-${notif.id}`
    setToasts(prev => [...prev, { id, notif }])
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 6000)
  }, [showToasts])

  // WebSocket for real-time notifications. Auth happens server-side via the
  // httpOnly access_token cookie sent automatically on the handshake, so the
  // client never holds or transmits the raw token.
  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'
    const wsBase = process.env.NEXT_PUBLIC_WS_URL ?? apiUrl.replace(/^http/, 'ws')
    let ws: WebSocket, dead = false
    function connect() {
      if (dead) return
      ws = new WebSocket(wsBase)
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data as string) as { event: string; data: AppNotification }
          if (msg.event === 'NOTIFICATION') {
            setNotifs(prev => [msg.data, ...prev])
            setUnread(c => c + 1)
            pushToast(msg.data)
          }
        } catch { /* ignore */ }
      }
      ws.onclose = () => { if (!dead) setTimeout(connect, 3000) }
    }
    connect()
    return () => { dead = true; ws?.close() }
  }, [pushToast])

  // Fetch current user id once for profile modal
  useEffect(() => {
    api.authMe().then(u => setCurrentUserId(u.id)).catch(() => {})
  }, [])

  // Polling fallback every 30s
  useEffect(() => {
    const poll = async () => {
      try {
        const d = await api.getNotifications()
        setUnread(d.unreadCount)
        setNotifs(d.notifications)
        d.notifications.filter(n => !n.read && !_seen.has(n.id)).slice(0, 3).forEach(n => pushToast(n))
        d.notifications.forEach(n => _seen.add(n.id))
      } catch { /* ignore */ }
    }
    poll()
    const t = setInterval(poll, 30_000)
    return () => clearInterval(t)
  }, [pushToast])

  // Close panel on outside click
  useEffect(() => {
    function onOutside(e: MouseEvent) {
      if (
        panelRef.current && !panelRef.current.contains(e.target as Node) &&
        bellRef.current  && !bellRef.current.contains(e.target as Node)
      ) setShowPanel(false)
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [])

  // Calculate fixed panel position from button rect (bypasses sidebar overflow:hidden)
  useEffect(() => {
    if (!showPanel || !bellRef.current) return
    const r = bellRef.current.getBoundingClientRect()
    const pW = 320, pH = 420
    const left = r.right + 8 + pW > window.innerWidth ? r.left - pW - 8 : r.right + 8
    const top  = r.bottom + 8 + pH > window.innerHeight ? Math.max(8, r.top - pH) : r.bottom + 8
    setPanelPos({ top, left })
  }, [showPanel])

  // Opening the panel counts as seeing everything in it: mark all read, here and on the
  // server, so the same notifications don't pop up as toasts the next time the app opens.
  function handleOpen() {
    const opening = !showPanel
    setShowPanel(opening)
    if (opening && unread > 0) void markAllRead()
  }

  // Everything a notification row needs to render, shared by both variants.
  function rowParts(n: AppNotification) {
    const name = senderFirst(n)
    const { icon, iconColor }: { icon: React.ReactNode; iconColor: string } =
      n.type === 'FOLLOW' ? { icon: <UserIcon size={15}/>, iconColor: '#2D6A4F' } :
      n.type === 'LIKE' ? { icon: <HeartFilledIcon size={15}/>, iconColor: '#EF4444' } :
      n.type === 'ASSIGNMENT_CREATED' ? { icon: <BooksIcon size={15}/>, iconColor: '#2979FF' } :
      n.type === 'ASSIGNMENT_DUE_SOON' ? { icon: <BooksIcon size={15}/>, iconColor: '#F59E0B' } :
      n.type === 'CANVAS_TOKEN_EXPIRING' ? { icon: <BooksIcon size={15}/>, iconColor: '#F59E0B' } :
      n.type === 'TEACHER_ASSIGNMENT' ? { icon: <ClipboardIcon size={15}/>, iconColor: '#2979FF' } :
      n.type === 'CLASSROOM_JOINED' ? { icon: <SchoolBuildingIcon size={15}/>, iconColor: '#10B981' } :
      n.type === 'COUNSELOR_LINKED' ? { icon: <HandshakeIcon size={15}/>, iconColor: '#3B82F6' } :
      n.type === 'COUNSELOR_NOTE_ADDED' ? { icon: <PencilIcon size={15}/>, iconColor: '#2979FF' } :
      n.type === 'COUNSELOR_RECOMMENDATION_ADDED' ? { icon: <SparklesIcon size={15}/>, iconColor: '#EAB308' } :
      n.type === 'ACTION_ITEM_CREATED' ? { icon: <CheckCircleIcon size={15}/>, iconColor: '#22C55E' } :
      n.type === 'GPA_CHECKIN' ? { icon: <BarChartIcon size={15}/>, iconColor: '#10B981' } :
      n.type === 'CANVAS_ANNOUNCEMENT' ? { icon: <BellIcon size={15}/>, iconColor: '#2979FF' } :
      n.type === 'CANVAS_MESSAGE' ? { icon: <ChatBubbleIcon size={15}/>, iconColor: '#2979FF' } :
      { icon: <ChatBubbleIcon size={15}/>, iconColor: '#3B82F6' }

    // Row-level navigation: where clicking the notification takes you
    function handleRowClick() {
      setShowPanel(false)
      if (n.type === 'ASSIGNMENT_CREATED' || n.type === 'ASSIGNMENT_DUE_SOON') {
        router.push('/planner')
      } else if (n.type === 'TEACHER_ASSIGNMENT' || n.type === 'CLASSROOM_JOINED') {
        router.push('/grades/classwork')
      } else if (n.type === 'COUNSELOR_LINKED' || n.type === 'COUNSELOR_NOTE_ADDED' || n.type === 'COUNSELOR_RECOMMENDATION_ADDED' || n.type === 'ACTION_ITEM_CREATED') {
        router.push('/my-counselor')
      } else if (n.type === 'GPA_CHECKIN') {
        router.push('/dashboard')
      } else if (n.type === 'CANVAS_ANNOUNCEMENT') {
        // postId holds the Canvas course: open its Announcements tab.
        router.push(n.postId ? `/grades/canvas?course=${n.postId}&tab=announcements` : '/grades/canvas')
      } else if (n.type === 'CANVAS_MESSAGE') {
        // The message itself stays in Canvas: open the Canvas Inbox in a new tab.
        // The tab opens now (inside the click) so a popup blocker allows it.
        const tab = window.open('about:blank', '_blank')
        api.canvasStatus()
          .then(s => {
            const host = (s.canvasInstanceUrl ?? s.connections?.[0]?.canvasInstanceUrl ?? '').replace(/^https?:\/\//, '').replace(/\/+$/, '')
            if (!host) throw new Error('no Canvas instance')
            if (tab) tab.location.href = `https://${host}/conversations`
            else window.open(`https://${host}/conversations`, '_blank', 'noopener')
          })
          .catch(() => { tab?.close(); router.push('/grades/canvas') })
      } else if (n.type === 'CANVAS_TOKEN_EXPIRING') {
        // Settings holds the Canvas connection, where a new token is pasted.
        router.push('/settings')
      } else {
        setProfileUserId(n.fromUserId)
      }
    }

    // Name link: always opens the sender's profile inline
    const link = (label: React.ReactNode) => (
      <b onClick={(e) => {
        e.stopPropagation()
        setShowPanel(false)
        setProfileUserId(n.fromUserId)
      }} style={{ cursor: 'pointer', color: 'var(--link)', fontWeight: 700 }}>{label}</b>
    )

    let body: React.ReactNode
    if (n.type === 'FOLLOW')           body = <>{link(name)} started following you</>
    else if (n.type === 'LIKE')        body = <>{link(name)} liked your post</>
    else if (n.type === 'COMMENT')     body = n.preview ? <>{link(name)}: &quot;{n.preview}&quot;</> : <>{link(name)} commented</>
    else if (n.type === 'ASSIGNMENT_CREATED') body = n.preview ?? 'New assignment added'
    else if (n.type === 'ASSIGNMENT_DUE_SOON') body = n.preview ?? 'An assignment is due soon'
    else if (n.type === 'TEACHER_ASSIGNMENT') body = <>{link(name)} posted an assignment{n.preview ? <>: {n.preview}</> : null}</>
    else if (n.type === 'CLASSROOM_JOINED') body = <>You joined <b>{n.preview ?? 'a classroom'}</b></>
    else if (n.type === 'COUNSELOR_LINKED') body = <>{link(name)} is now your counselor</>
    else if (n.type === 'COUNSELOR_NOTE_ADDED') body = <>{link(name)} added a note for you{n.preview ? <>: &quot;{n.preview}&quot;</> : null}</>
    else if (n.type === 'COUNSELOR_RECOMMENDATION_ADDED') body = <>{link(name)} recommended <b>{n.preview ?? 'a course'}</b></>
    else if (n.type === 'ACTION_ITEM_CREATED') body = <>{link(name)} assigned you a task: <b>{n.preview ?? 'Action item'}</b></>
    else if (n.type === 'GPA_CHECKIN') body = n.preview ?? 'Your GPA check-in is ready'
    else if (n.type === 'CANVAS_ANNOUNCEMENT') body = n.postId && n.preview ? <>New announcement in <b>{n.preview}</b></> : (n.preview ?? 'New Canvas announcement')
    else if (n.type === 'CANVAS_MESSAGE') body = n.postId && n.preview ? <>New Canvas message from <b>{n.preview}</b></> : (n.preview ?? 'New Canvas message')
    else if (n.type === 'CANVAS_TOKEN_EXPIRING') body = n.preview ?? 'Your Canvas token expires soon. Make a new one so Canvas keeps syncing.'
    else body = n.preview ?? 'New notification'
    return { icon, iconColor, handleRowClick, body }
  }

  async function markAllRead() {
    setUnread(0)
    setNotifs(prev => prev.map(n => ({ ...n, read: true })))
    await api.markAllNotificationsRead().catch(() => null)
  }

  if (variant === 'nav') {
    return (
      <>
        <button
          ref={bellRef}
          type="button"
          className={`t7-ib${showPanel ? ' on' : ''}`}
          onClick={handleOpen}
          aria-haspopup="dialog"
          aria-expanded={showPanel}
          aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}
          title="Notifications"
        >
          <BellIcon7 />
          {unread > 0 ? <i className="t7-dot" /> : null}
        </button>

        {showPanel && (
          <div ref={panelRef} className="t7-ntf" role="dialog" aria-label="Notifications">
            <div className="t7-ntf-h">
              <b>Notifications</b>
              {unread > 0
                ? <button type="button" onClick={() => void markAllRead()}>Mark all read</button>
                : notifs.length > 0 ? <span>All read</span> : null}
            </div>
            <div className="t7-ntf-list">
              {notifs.length === 0
                ? <div className="t7-ntf-empty">No notifications yet</div>
                : notifs.map(n => {
                  const { handleRowClick, body } = rowParts(n)
                  return (
                    <button type="button" key={n.id} className={`t7-nt${n.read ? ' rd' : ''}`} onClick={handleRowClick}>
                      <i aria-hidden="true" />
                      <span className="tt">{body}</span>
                      <time dateTime={n.createdAt}>{whenLabel(n.createdAt)}</time>
                    </button>
                  )
                })}
            </div>
          </div>
        )}

        {showToasts && <ToastStack toasts={toasts} onDismiss={id => setToasts(prev => prev.filter(x => x.id !== id))} nav />}

        {profileUserId !== null && currentUserId !== 0 && (
          <UserProfileModal
            userId={profileUserId}
            currentUserId={currentUserId}
            onClose={() => setProfileUserId(null)}
          />
        )}
      </>
    )
  }

  return (
    <>
      {/* Bell button */}
      <div style={{ position: 'relative' }}>
        <button
          ref={bellRef}
          onClick={handleOpen}
          title="Notifications"
          style={{
            background: 'none', border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: collapsed ? 'center' : undefined,
            gap: collapsed ? 0 : 8, padding: '8px 12px',
            borderRadius: 8, color: 'var(--text-secondary)', width: '100%',
          }}
        >
          <span style={{ position: 'relative', flexShrink: 0, display: 'flex' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/>
              <path d="M13.73 21a2 2 0 01-3.46 0"/>
            </svg>
            {unread > 0 && (
              <span style={{ position: 'absolute', top: -5, right: -6, background: '#EF4444', color: '#fff', fontSize: 9, fontWeight: 700, borderRadius: 99, minWidth: 14, height: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px', lineHeight: 1 }}>
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </span>
          {!collapsed && (
            <span style={{ fontSize: 13, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden' }}>
              Notifications
            </span>
          )}
        </button>
      </div>

      {/* Panel: position:fixed so it's never clipped by parent overflow */}
      {showPanel && (
        <div
          ref={panelRef}
          style={{ position: 'fixed', top: panelPos.top, left: panelPos.left, width: 320, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow-lg)', zIndex: 1000, overflow: 'hidden' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
            <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text)' }}>Notifications</span>
            {notifs.some(n => !n.read) && (
              <button style={{ fontSize: 11.5, color: 'var(--primary)', background: 'transparent', border: 'none', cursor: 'pointer', fontWeight: 600 }} onClick={async () => {
                setUnread(0)
                setNotifs(prev => prev.map(n => ({ ...n, read: true })))
                await api.markAllNotificationsRead().catch(() => null)
              }}>Mark all read</button>
            )}
          </div>
          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            {notifs.length === 0
              ? <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>No notifications yet</div>
              : notifs.map(n => {
                const { icon, iconColor, handleRowClick, body } = rowParts(n)
                return (
                  <div key={n.id} onClick={handleRowClick} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--border)', background: n.read ? 'transparent' : 'rgba(43,74,142,0.07)', cursor: 'pointer' }}>
                    <span style={{ flexShrink: 0, display: 'flex', alignItems: 'center', color: iconColor }}>{icon}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.4 }}>{body}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{timeAgo(n.createdAt)}</div>
                    </div>
                    {!n.read && <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--primary)', flexShrink: 0, alignSelf: 'center' }} />}
                  </div>
                )
              })}
          </div>
        </div>
      )}

      {/* Global toast stack, only rendered by the instance with showToasts=true */}
      {showToasts && <ToastStack toasts={toasts} onDismiss={id => setToasts(prev => prev.filter(x => x.id !== id))} />}

      {profileUserId !== null && currentUserId !== 0 && (
        <UserProfileModal
          userId={profileUserId}
          currentUserId={currentUserId}
          onClose={() => setProfileUserId(null)}
        />
      )}
    </>
  )
}
