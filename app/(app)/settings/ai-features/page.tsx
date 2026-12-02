'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import '../settings.css'
import { api, ApiError } from '../../../../lib/api'
import { Section, Row, Switch } from '../parts'

// Disclosure copy: verbatim, reviewed by legal. Do not edit the wording.

const DISCLOSURE_TITLE = 'About Automatic AI Check-ins'

const DISCLOSURE_BODY = `When you turn this on, NextStep's AI may periodically review your academic information to offer proactive advice. This includes:
- Checking your GPA trends and notifying you if something changes significantly
- Reviewing your upcoming assignments and sending study reminders
- Suggesting updates to your course plan based on your academic progress

What the AI will and will never do automatically:
The AI will never automatically change your grades, delete assignments, or modify your course plan without your explicit tap-to-confirm in the app. Every automatic action requires your approval before it takes effect.

Your activity log:
All automatic AI activity is visible in Account > AI Activity. You can review every action the AI has taken or suggested on your behalf at any time.

Turning it off:
You can disable automatic AI check-ins at any time in Settings > AI Features. Turning it off stops all future automatic analysis immediately.

For students under 13:
If your parent or guardian has set up your account, they must also approve this feature in the Parent Portal before it can be enabled.

Your data rights:
All analysis uses only your own academic data. Your information is never shared with other students and is never used to train AI models.`

const CAN_DO = [
  'Read your GPA trends and notify you of significant changes',
  'Review upcoming assignments and send study reminders',
  'Suggest updates to your course plan based on academic progress',
]
const NEVER_DO = [
  'Automatically change your grades or delete assignments',
  'Modify your course plan without your tap-to-confirm',
  'Share your data with other students or use it to train AI models',
]

const TickIcon = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>
)
const CrossIcon = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
)
const ShieldIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>
)
const BackIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m10 4-4 4 4 4" /></svg>
)

// ── Consent disclosure modal ────────────────────────────────────────────────

function ConsentModal({ onAccept, onCancel, loading }: { onAccept: () => void; onCancel: () => void; loading: boolean }) {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onCancel() }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); opener?.focus?.() }
  }, [onCancel])

  return (
    <div className="st-scrim">
      <div className="st-modal wide" role="dialog" aria-modal="true" aria-labelledby="consent-title">
        <h2 id="consent-title">{DISCLOSURE_TITLE}</h2>
        <div className="st-disc" tabIndex={0} aria-label="Disclosure text">
          {DISCLOSURE_BODY.split('\n').map((line, i) => {
            if (line.startsWith('- ')) return <p key={i} className="li">{line}</p>
            if (line.trim() === '') return <div key={i} className="gap" />
            return <p key={i} className={line.endsWith(':') ? 'h' : undefined}>{line}</p>
          })}
        </div>
        <p className="st-consent">
          By clicking &quot;Turn on AI Check-ins&quot; you confirm you have read the above and consent to
          the AI periodically reviewing your academic information.
        </p>
        <div className="st-form" style={{ padding: 0, border: 0 }}>
          <div className="st-btns">
            <button type="button" className="t7-btn" onClick={onCancel} disabled={loading} autoFocus>Cancel</button>
            <button type="button" className="t7-btn pri" onClick={onAccept} disabled={loading}>{loading ? 'Turning on' : 'Turn on AI Check-ins'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function AiFeaturesPage() {
  // Server-side enabled state, set after loading or server confirmation.
  const [enabled, setEnabled] = useState(false)
  const [loadingInit, setLoadingInit] = useState(true)
  const [toggleLoading, setToggleLoading] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [coppaBlocked, setCoppaBlocked] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  // Autonomous check-ins are an agentic AI feature, gated to DEV/ADMIN until a
  // premium tier ships (same gate as the backend scheduler and Agent Mode).
  // Consent itself is still harmless to leave togglable server-side, but the UI
  // shouldn't imply a regular user's toggle will actually do anything yet.
  const [canUsePremiumAi, setCanUsePremiumAi] = useState(false)
  useEffect(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { role?: string } | null
      setCanUsePremiumAi(cached?.role === 'DEV' || cached?.role === 'ADMIN')
    } catch { /* leave locked */ }
  }, [])

  // Load initial consent state from the user profile.
  // If the me() endpoint includes an autonomousConsentAccepted field, use it.
  // Fail closed (default OFF) if not present.
  useEffect(() => {
    api.me()
      .then(data => {
        const d = data as typeof data & { autonomousConsentAccepted?: boolean }
        setEnabled(d.autonomousConsentAccepted === true)
      })
      .catch(() => {
        // Couldn't load: default to OFF (safe)
        setEnabled(false)
      })
      .finally(() => setLoadingInit(false))
  }, [])

  // Called when user flips the toggle.
  // Turning ON: show disclosure modal first.
  // Turning OFF: call server FIRST, await response, THEN update UI.
  async function handleToggle(next: boolean) {
    setServerError(null)

    if (next) {
      setShowModal(true)
      return
    }

    // Turning OFF: must await server confirmation before flipping the toggle.
    setToggleLoading(true)
    try {
      await api.updateAutonomousConsent(false)
      // Server confirmed, now safe to update local state.
      setEnabled(false)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COPPA_BLOCKED') {
        setCoppaBlocked(true)
      } else {
        // Toggle MUST remain ON; surface an error for the user.
        setServerError(
          err instanceof Error ? err.message : 'Failed to disable AI Check-ins. Please try again.',
        )
        // Do NOT flip enabled, it stays ON.
      }
    } finally {
      setToggleLoading(false)
    }
  }

  // Called when user clicks "Turn on AI Check-ins" in the modal.
  async function handleAcceptConsent() {
    setToggleLoading(true)
    setServerError(null)
    try {
      await api.updateAutonomousConsent(true)
      setEnabled(true)
      setShowModal(false)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COPPA_BLOCKED') {
        setCoppaBlocked(true)
        setShowModal(false)
      } else {
        setServerError(
          err instanceof Error ? err.message : 'Failed to enable AI Check-ins. Please try again.',
        )
        // Do NOT update enabled, it stays OFF.
      }
    } finally {
      setToggleLoading(false)
    }
  }

  return (
    <div className="st-ai">
      <Link href="/settings" className="st-back"><BackIcon />Back to Settings</Link>

      <div className="t7-ph">
        <div>
          <h1>AI features</h1>
          <p>Control how the AI interacts with your academic data automatically.</p>
        </div>
      </div>

      {/* COPPA block: shown instead of the toggle if the account is under 13 and unverified */}
      {coppaBlocked ? (
        <div className="st-coppa" role="alert">
          <span className="ic"><ShieldIcon /></span>
          <div>
            <b>Parental consent required</b>
            <p>
              Your parent or guardian must approve this feature in the{' '}
              <strong>Parent Portal</strong> before it can be enabled. Once they approve it
              there, you&apos;ll be able to turn it on here.
            </p>
          </div>
        </div>
      ) : (
        <Section id="checkins" title="Automatic AI check-ins">
          {loadingInit ? (
            <div className="st-row" aria-label="Loading settings"><div className="st-rl"><div className="st-sk" /><div className="st-sk s" /></div></div>
          ) : !canUsePremiumAi ? (
            <Row title="Automatic AI Check-ins" desc="Coming soon as part of a future premium plan. Not available on your account yet.">
              <Switch checked={false} disabled label="Automatic AI Check-ins" onChange={() => {}} />
            </Row>
          ) : (
            <>
              <Row
                title="Automatic AI Check-ins"
                desc={enabled
                  ? 'The AI will periodically review your academic data and offer proactive advice.'
                  : 'Off. The AI will only respond when you ask it directly.'}
              >
                <Switch
                  checked={enabled}
                  disabled={toggleLoading}
                  label={enabled ? 'Disable AI Check-ins' : 'Enable AI Check-ins'}
                  onChange={next => void handleToggle(next)}
                />
              </Row>
              {serverError && <p className="st-bad" role="alert" style={{ padding: '4px 0 12px' }}>{serverError}</p>}
              {enabled && (
                <p className="st-good" role="status">
                  Active. AI check-ins are enabled. All activity is logged in <Link href="/ai/activity">AI Activity</Link>.
                </p>
              )}
            </>
          )}
        </Section>
      )}

      <Section id="limits" title="What the AI can and cannot do">
        <h3>What the AI can do</h3>
        {CAN_DO.map(item => (
          <div key={item} className="st-tick"><TickIcon /><span>{item}</span></div>
        ))}
        <h3>What the AI will never do</h3>
        {NEVER_DO.map(item => (
          <div key={item} className="st-cross"><CrossIcon /><span>{item}</span></div>
        ))}
      </Section>

      {showModal && (
        <ConsentModal
          onAccept={() => void handleAcceptConsent()}
          onCancel={() => setShowModal(false)}
          loading={toggleLoading}
        />
      )}
    </div>
  )
}
