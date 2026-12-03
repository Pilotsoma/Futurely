'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '../../../lib/api'
import { clearWebAuth } from '../../../lib/authState'
import Modal from '../../../components/ui/Modal'
import { SignOutIcon7 } from '../../../components/v7/icons'
import { CHANGELOG, CURRENT_VERSION } from '../../../lib/changelog'
import { setReducedMotionEnabled } from '../../../lib/performanceMode'
import { Section, Row, Switch } from '../../(app)/settings/parts'
import '../../(app)/settings/settings.css'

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

const SUPPORT_EMAIL = 'support@myfuturely.ai'
const SECTIONS = [
  { id: 'profile', label: 'Profile' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'support', label: 'Support' },
  { id: 'changelog', label: 'Changelog' },
  { id: 'danger', label: 'Danger zone' },
]

export default function ParentSettingsPage() {
  const router = useRouter()
  const [name, setName] = useState<string | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [showDelete, setShowDelete] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>('light')
  const [reduceMotion, setReduceMotion] = useState(false)
  const [showAllChangelog, setShowAllChangelog] = useState(false)
  const [active, setActive] = useState('profile')

  useEffect(() => {
    try {
      const u = JSON.parse(localStorage.getItem('ns_user') ?? 'null')
      if (u) { setName(u.name ?? null); setEmail(u.email ?? null) }
    } catch { /* ignore */ }
    setTheme((localStorage.getItem('ns_theme') as 'dark' | 'light') || 'light')
    setReduceMotion(localStorage.getItem('rm') === '1')
  }, [])

  function handleLogout() {
    clearWebAuth()
    localStorage.removeItem('ns_user')
    router.push('/login')
  }

  function chooseTheme(next: 'dark' | 'light') {
    setTheme(next)
    localStorage.setItem('ns_theme', next)
    document.documentElement.setAttribute('data-theme', next)
  }

  const shownChangelog = showAllChangelog ? CHANGELOG : CHANGELOG.slice(0, 3)

  return (
    <div className="st-page">
      {showDelete && <DeleteAccountModal onClose={() => setShowDelete(false)} />}
      <div className="t7-ph"><div><h1>Settings</h1></div></div>

      <div className="st-grid">
        {/* ponytail: active tab follows clicks only, no scroll spy for five sections */}
        <nav className="t7-panel st-ix" aria-label="Settings sections">
          {SECTIONS.map(s => (
            <a key={s.id} href={`#${s.id}`} className={active === s.id ? 'on' : ''} aria-current={active === s.id ? 'location' : undefined} onClick={() => setActive(s.id)}>{s.label}</a>
          ))}
        </nav>

        <div className="st-col">
          <Section id="profile" title="Profile">
            <Row title={name ?? 'Parent'} desc={email ?? undefined} />
            <Row title="Account type"><span className="st-val">Parent or guardian</span></Row>
            <Row title="Sign out" desc="Sign out of myFuturely on this device.">
              <button type="button" className="t7-btn" onClick={handleLogout}><SignOutIcon7 />Sign out</button>
            </Row>
          </Section>

          <Section id="appearance" title="Appearance">
            <Row title="Theme" desc="Light or Navy. It applies everywhere.">
              <div className="st-themes" role="group" aria-label="Theme">
                {([['light', 'Light'], ['dark', 'Navy']] as const).map(([value, label]) => (
                  <button
                    key={value} type="button" className={`st-th ${value === 'dark' ? 'navy' : 'light'}${theme === value ? ' on' : ''}`}
                    aria-pressed={theme === value} onClick={() => chooseTheme(value)}
                  >
                    <span className="pv" aria-hidden="true"><u /><span className="c"><i /><i /><i /><i /></span><span className="p" /></span>
                    <span className="nm"><i aria-hidden="true" />{label}</span>
                  </button>
                ))}
              </div>
            </Row>
            <Row title="Reduce motion" desc="Turn off the line draw, count up and sliding panels. Helps on slower computers.">
              <Switch checked={reduceMotion} label="Reduce motion" onChange={next => { setReduceMotion(next); setReducedMotionEnabled(next) }} />
            </Row>
          </Section>

          <Section id="support" title="Support">
            <Row title="Contact support" desc={SUPPORT_EMAIL}>
              <a className="t7-btn" href={`mailto:${SUPPORT_EMAIL}`}>Send an email</a>
            </Row>
            <Row title="Report a problem" desc="Tell us what went wrong and on which screen">
              <a className="t7-btn" href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Problem report')}`}>Report</a>
            </Row>
            <Row title="Version"><span className="st-val">v{CURRENT_VERSION}</span></Row>
          </Section>

          <Section id="changelog" title="Changelog" desc="Every update to myFuturely, explained in plain English.">
            <div className="st-list">
              {shownChangelog.map(entry => (
                <div className="st-cl" key={entry.version}>
                  <time>{entry.date}</time>
                  <div>
                    <b>{entry.title}</b><span className="v">v{entry.version}</span>
                    <ul>
                      {entry.changes.map((c, ci) => <li key={ci}>{c.headline}<span>{c.detail}</span></li>)}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
            {CHANGELOG.length > 3 && (
              <div className="st-more">
                <button type="button" className="t7-btn sm" onClick={() => setShowAllChangelog(v => !v)}>{showAllChangelog ? 'Show fewer' : 'Show older updates'}</button>
              </div>
            )}
          </Section>

          <Section id="danger" title="Danger zone">
            <Row title="Delete account" desc="Permanently deletes your account and your links to your students. This cannot be undone.">
              <button type="button" className="t7-btn st-danger" onClick={() => setShowDelete(true)}>Delete account</button>
            </Row>
          </Section>
        </div>
      </div>
    </div>
  )
}
