'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '../../../lib/api'
import { clearWebAuth } from '../../../lib/authState'
import Modal from '../../../components/ui/Modal'
import { SignOutIcon7 } from '../../../components/v7/icons'

function DeleteAccountModal({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [hasPassword, setHasPassword] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const u = JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { passwordHash?: string | null } | null
    if (u && u.passwordHash === null) setHasPassword(false)
  }, [])

  async function handleDelete() {
    if (confirm !== 'DELETE') { setError('Type DELETE to confirm'); return }
    if (hasPassword && !password) { setError('Password required'); return }
    setLoading(true); setError(null)
    try {
      await api.deleteAccount(hasPassword ? password : undefined)
      clearWebAuth()
      localStorage.removeItem('ns_user')
      router.push('/login')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete account')
      setLoading(false)
    }
  }

  return (
    <Modal onClose={onClose} maxWidth={400}>
      <div className="pa-mo">
        <h2>Delete account</h2>
        <p>This permanently deletes your account and all its data. There is no undo.</p>
        {hasPassword && (
          <label className="t7-fd">
            Current password
            <input type="password" className="t7-in" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
        )}
        <label className="t7-fd">
          <span>Type <b>DELETE</b> to confirm</span>
          <input type="text" className="t7-in" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="DELETE" />
        </label>
        {error && <p className="pa-err" role="alert">{error}</p>}
        <div className="pa-mo-a">
          <button type="button" className="t7-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="t7-btn pa-danger" onClick={() => void handleDelete()} disabled={loading}>
            {loading ? 'Deleting...' : 'Delete forever'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="pa-row">
      <span className="pa-s">{label}</span>
      <span className="pa-t">{value}</span>
    </div>
  )
}

export default function ParentSettingsPage() {
  const router = useRouter()
  const [name, setName] = useState<string | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [showDelete, setShowDelete] = useState(false)

  useEffect(() => {
    try {
      const stored = localStorage.getItem('ns_user')
      if (stored) {
        const u = JSON.parse(stored)
        setName(u.name ?? null)
        setEmail(u.email ?? null)
      }
    } catch { /* ignore */ }
  }, [])

  function handleLogout() {
    clearWebAuth()
    localStorage.removeItem('ns_user')
    router.push('/login')
  }

  const initials = (name ?? 'P').trim().split(/\s+/).map(p => p.charAt(0)).join('').slice(0, 2).toUpperCase()

  return (
    <div className="t7-stack">
      {showDelete && <DeleteAccountModal onClose={() => setShowDelete(false)} />}
      <div className="t7-ph"><div><h1>Settings</h1><p>Your parent account.</p></div></div>

      <div className="pa-cols">
        <section className="t7-panel pad" aria-labelledby="pa-acc-h">
          <div className="pa-who">
            <span className="pa-av">{initials}</span>
            <div>
              <h2 id="pa-acc-h">{name ?? 'Parent'}</h2>
              <p>Parent account</p>
            </div>
          </div>
          <InfoRow label="Name" value={name ?? '--'} />
          <InfoRow label="Email" value={email ?? '--'} />
          <InfoRow label="Account type" value="Parent or guardian" />
        </section>

        <div className="t7-stack pa-gap">
          <section className="t7-panel pad" aria-labelledby="pa-sup-h">
            <div className="t7-sec-h"><h2 id="pa-sup-h">Support</h2></div>
            <InfoRow label="Contact" value="support@myfuturely.ai" />
            <InfoRow label="Version" value="v1.0 MVP" />
          </section>

          <section className="t7-panel pad pa-acts" aria-label="Account actions">
            <button type="button" className="t7-btn" onClick={handleLogout}><SignOutIcon7 />Sign out</button>
            <button type="button" className="t7-btn pa-danger" onClick={() => setShowDelete(true)}>Delete account</button>
          </section>
        </div>
      </div>
    </div>
  )
}
