'use client'

import React from 'react'
import { useState, useRef, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { XMarkIcon } from '@/components/icons'
import { LEGAL_EFFECTIVE_DATE, TOS_INTRO, TOS_SECTIONS, PRIVACY_INTRO, PRIVACY_SECTIONS } from '@/lib/legalText'
import { api, ApiError } from '../../lib/api'
import { setWebLogin } from '../../lib/authState'
import { SORTED_ISD_LIST, type ISDEntry } from '../../lib/isds'
import { useIsSchoolSite } from '../../components/providers/SiteModeProvider'
import { generalSans } from '../_landing/font'
import { applyDaypart } from '../_landing/daypart'
import '../_landing/daypart.css'
import './login.css'

type Mode = 'login' | 'register-student' | 'register-parent' | 'register-teacher'
type RegisterStep = 'form' | 'otp'
type AccountType = 'student' | 'parent'

const BASE = process.env.NEXT_PUBLIC_API_URL ?? ''
// The Student / Parent switch is remembered, so a parent doesn't have to pick
// Parent on every visit.
const ACCOUNT_TYPE_KEY = 'ns_account_type'

function homeFor(role: string | undefined): string {
  if (role === 'PARENT') return '/parent/dashboard'
  if (role === 'TEACHER') return '/teacher/dashboard'
  if (role === 'COUNSELOR') return '/counselor/dashboard'
  return '/dashboard'
}

export default function LoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // The school site (myfuturely.app) has no school portal connection: sign-up
  // asks for no portal login, and nothing syncs grades after sign-in.
  const schoolSite = useIsSchoolSite()
  // The panel's blue follows the time of day; page.tsx sets it before paint on a full load.
  useEffect(() => { applyDaypart() }, [])
  // /login?mode=signup (the landing page's "Start your plan") opens straight into student sign-up.
  const [mode, setMode] = useState<Mode>(() => searchParams.get('mode') === 'signup' ? 'register-student' : 'login')
  const [registerStep, setRegisterStep] = useState<RegisterStep>('form')
  // Account-type box at the top of the card. On signup it decides which kind of
  // account is made (Google included); on login the server refuses an account
  // of the other kind (WRONG_ACCOUNT_TYPE), so a student sign-in never opens a
  // parent's account or the reverse.
  const [accountType, setAccountType] = useState<AccountType>('student')
  function chooseAccountType(type: AccountType) {
    setAccountType(type)
    try { localStorage.setItem(ACCOUNT_TYPE_KEY, type) } catch { /* storage blocked */ }
  }

  const [email, setEmail]                     = useState('')
  const [password, setPassword]               = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [name, setName]                       = useState('')
  const [dateOfBirth, setDateOfBirth]         = useState('')

  const [hacUrl, setHacUrl]           = useState('')
  const [hacUsername, setHacUsername] = useState('')
  const [hacPassword, setHacPassword] = useState('')

  const [selectedIsd, setSelectedIsd]     = useState<ISDEntry | null>(null)
  const [isdSearch, setIsdSearch]         = useState('')
  const [isdOpen, setIsdOpen]             = useState(false)
  const [useCustomUrl, setUseCustomUrl]   = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const [error, setError]     = useState<string | null>(null)
  const [hacError, setHacError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [step, setStep]       = useState<'auth' | 'connecting' | 'syncing'>('auth')
  const [portalDisconnected, setPortalDisconnected] = useState(false)

  const [showPrivacyModal, setShowPrivacyModal] = useState(false)
  const [agreedPrivacy, setAgreedPrivacy]       = useState(false)
  const [agreedTos, setAgreedTos]               = useState(false)
  const [agreedAge, setAgreedAge]               = useState(false)
  const [pendingOAuthNew, setPendingOAuthNew]   = useState(false)

  const [institution, setInstitution] = useState('')
  const [applyAsCounselor, setApplyAsCounselor] = useState(false)

  const [schoolQuery, setSchoolQuery]       = useState('')
  const [schoolResults, setSchoolResults]   = useState<Array<{ name: string; city: string; state: string }>>([])
  const [schoolOpen, setSchoolOpen]         = useState(false)
  const [schoolLoading, setSchoolLoading]   = useState(false)
  const schoolRef = useRef<HTMLDivElement>(null)

  const [showForgot, setShowForgot]       = useState(false)
  const [forgotEmail, setForgotEmail]     = useState('')
  const [forgotLoading, setForgotLoading] = useState(false)
  const [forgotError, setForgotError]     = useState<string | null>(null)
  const [forgotSent, setForgotSent]       = useState(false)

  const [otpCode, setOtpCode]       = useState('')
  const [otpLoading, setOtpLoading] = useState(false)
  const [otpError, setOtpError]     = useState<string | null>(null)
  // Visual state of the code boxes: a shake on a short code, a green wave + drawn check on submit.
  const [otpAnim, setOtpAnim]       = useState<'idle' | 'checking' | 'shake' | 'success'>('idle')
  const [otpFocused, setOtpFocused] = useState(false)
  const otpTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (otpTimer.current) clearTimeout(otpTimer.current) }, [])

  // The art panel's ambient motion stops while the tab is hidden (login.css, [data-paused]).
  const artRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function onVisibility() {
      artRef.current?.toggleAttribute('data-paused', document.hidden)
    }
    onVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    function onOutsideClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsdOpen(false)
      }
      if (schoolRef.current && !schoolRef.current.contains(e.target as Node)) {
        setSchoolOpen(false)
      }
    }
    document.addEventListener('mousedown', onOutsideClick)
    return () => document.removeEventListener('mousedown', onOutsideClick)
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (showForgot) setShowForgot(false)
      else if (showPrivacyModal) setShowPrivacyModal(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [showForgot, showPrivacyModal])

  // Debounced school search
  useEffect(() => {
    if (schoolQuery.length < 2) { setSchoolResults([]); setSchoolOpen(false); return }
    const timer = setTimeout(async () => {
      setSchoolLoading(true)
      try {
        const results = await api.searchSchools(schoolQuery)
        setSchoolResults(results)
        setSchoolOpen(true)
      } catch { setSchoolResults([]) }
      finally { setSchoolLoading(false) }
    }, 300)
    return () => clearTimeout(timer)
  }, [schoolQuery])

  // Start the login switch on the account type used last time. Runs before the
  // OAuth effect below, so a type the server sends back in the URL wins.
  useEffect(() => {
    if (mode !== 'login') return
    try {
      const saved = localStorage.getItem(ACCOUNT_TYPE_KEY)
      if (saved === 'student' || saved === 'parent') setAccountType(saved)
    } catch { /* storage blocked */ }
    // Mount only: later mode changes are the person's own choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Handle OAuth redirect back
  useEffect(() => {
    const oauthResult = searchParams.get('oauth')
    const oauthError = searchParams.get('error')
    if (oauthError) {
      setError(
        oauthError === 'oauth_cancelled' ? 'Sign-in cancelled.'
        : oauthError === 'oauth_email_unverified' ? 'That account’s email isn’t verified, so it can’t sign you in here. Use your email and password, or another account.'
        : 'Sign-in failed. Please try again.')
    }
    if (oauthResult === 'success') {
      // Seed ns_user from authMe so the app layout has the role immediately on first load.
      api.authMe().then(u => {
        if (u) localStorage.setItem('ns_user', JSON.stringify(u))
      }).catch(() => {})
      router.push('/dashboard')
    }
    if (oauthResult === 'new') {
      // New account created via OAuth — must agree to ToS before entering the app
      api.authMe().then(u => {
        if (u) localStorage.setItem('ns_user', JSON.stringify(u))
      }).catch(() => {})
      setAgreedPrivacy(false)
      setAgreedTos(false)
      setAgreedAge(false)
      setPendingOAuthNew(true)
      setShowPrivacyModal(true)
    }
    if (oauthResult === 'needs_signup') {
      // No existing account matched this Google identity — switch to register mode
      // with email/name pre-filled so the user can complete signup.
      const prefillEmail = searchParams.get('email') ?? ''
      const prefillName = searchParams.get('name') ?? ''
      const type: AccountType = searchParams.get('type') === 'parent' ? 'parent' : 'student'
      setMode(type === 'parent' ? 'register-parent' : 'register-student')
      chooseAccountType(type)
      if (prefillEmail) setEmail(prefillEmail)
      if (prefillName) setName(prefillName)
      setError("We couldn’t find an account for that Google sign-in — let’s get you set up.")
    }
    if (oauthResult === 'wrong_type') {
      // The Google account belongs to the other kind of account. Nothing was
      // signed in; switch to the right side so the next try works.
      const type: AccountType = searchParams.get('type') === 'parent' ? 'parent' : 'student'
      setMode('login')
      chooseAccountType(type)
      setError(type === 'parent'
        ? 'That Google account belongs to a parent account, so we switched to Parent. Continue with Google again to log in.'
        : 'That Google account belongs to a student account, so we switched to Student. Continue with Google again to log in.')
    }
  }, [searchParams, router])

  const filteredIsds = SORTED_ISD_LIST.filter(isd =>
    (isd.hacUrl || isd.classlinkId) && (
      isd.name.toLowerCase().includes(isdSearch.toLowerCase()) ||
      isd.state.toLowerCase().includes(isdSearch.toLowerCase())
    )
  )

  // True when the selected district uses ClassLink instead of HAC
  const isClasslinkDistrict = !!(selectedIsd?.classlinkId && !selectedIsd?.hacUrl)

  // The art panel goes from dusk to dawn as the person gets further along (login.css, --dawn,
  // 0 = dusk, 1 = dawn). Decorative only, never validation. Stages:
  //   filling the form 0 → 0.6 (by share of required fields done), email code 0.65 → 0.8
  //   (by digits typed), code verified + agreements 0.85 → 0.94, creating the account 1.
  const requiredDone = (() => {
    if (mode === 'login') return [/\S+@\S+\.\S+/.test(email), password.length > 0]
    const base = [
      /\S+@\S+\.\S+/.test(email),
      password.length >= 8,
      confirmPassword.length > 0 && confirmPassword === password,
    ]
    // The school site asks for no portal login, so only the birthday follows the basics there.
    if (mode === 'register-student' && schoolSite) return [...base, !!dateOfBirth]
    if (mode === 'register-student') return [...base,
      !!dateOfBirth,
      !!selectedIsd || (useCustomUrl && !!hacUrl.trim()),
      !!hacUsername.trim(),
      !!hacPassword.trim(),
    ]
    if (mode === 'register-teacher') return [...base, !!name.trim(), !!institution.trim()]
    return [...base, !!name.trim()]
  })()
  const dawn =
    isLoading || step !== 'auth' ? 1 :
    otpAnim === 'success'        ? 0.85 + [agreedTos, agreedPrivacy, agreedAge].filter(Boolean).length * 0.03 :
    registerStep === 'otp'       ? 0.65 + Math.min(otpCode.length, 6) / 6 * 0.15 :
                                   requiredDone.filter(Boolean).length / requiredDone.length * 0.6

  function selectIsd(isd: ISDEntry) {
    setSelectedIsd(isd); setHacUrl(isd.hacUrl ?? ''); setUseCustomUrl(false); setIsdSearch(''); setIsdOpen(false)
  }
  function selectOther() {
    setSelectedIsd(null); setHacUrl(''); setUseCustomUrl(true); setIsdSearch(''); setIsdOpen(false)
  }
  function reset() { setError(null); setHacError(null); setPortalDisconnected(false); setRegisterStep('form'); setOtpCode(''); setOtpError(null); setOtpAnim('idle'); setSchoolQuery(''); setSchoolResults([]); setSchoolOpen(false) }
  function fullReset() { reset(); setInstitution(''); setApplyAsCounselor(false) }
  // Top account-type box. On login it just records the preference for when they
  // sign up; on signup it switches which role's fields are shown immediately.
  function selectAccountType(type: AccountType) {
    chooseAccountType(type)
    if (mode === 'register-student' || mode === 'register-parent') {
      setMode(type === 'parent' ? 'register-parent' : 'register-student')
      fullReset()
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    reset()
    if (mode === 'login') {
      await doRegisterOrLogin()
      return
    }
    // Registration — validate first
    if (password !== confirmPassword) { setError('Passwords do not match'); return }
    if (password.length < 8)          { setError('Password must be at least 8 characters'); return }
    if (mode === 'register-student') {
      if (!dateOfBirth) { setError('Please enter your birthday'); return }
      if (!schoolSite) {
        if (!hacUsername.trim() || !hacPassword.trim()) { setError('School portal credentials are required'); return }
        if (!isClasslinkDistrict && !hacUrl.trim() && !useCustomUrl) { setError('Please select your school district'); return }
      }
    }
    // Send OTP before showing privacy modal
    setOtpLoading(true)
    setOtpError(null)
    try {
      await api.sendOtp(email.trim())
      setOtpCode('')
      setRegisterStep('otp')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification code.')
    } finally {
      setOtpLoading(false)
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault()
    setOtpError(null)
    if (otpAnim === 'success' || otpAnim === 'checking') return
    if (otpTimer.current) clearTimeout(otpTimer.current)
    const shake = (message: string) => {
      setOtpError(message)
      setOtpAnim('shake')
      otpTimer.current = setTimeout(() => setOtpAnim('idle'), 450)
    }
    if (!otpCode.trim() || otpCode.trim().length !== 6) {
      shake('Enter the 6-digit code we sent to your email.')
      return
    }
    // Ask the server whether the code is right before showing the check.
    setOtpAnim('checking')
    try {
      await api.checkOtp(email.trim(), otpCode.trim())
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_OTP') {
        shake('That code isn\'t right, or it has expired. Check the email and try again.')
      } else {
        shake(err instanceof Error ? err.message : 'Could not check the code. Try again.')
      }
      return
    }
    // Play the success wave and check, then move on to the terms.
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      || document.documentElement.classList.contains('reduce-motion')
    setOtpAnim('success')
    otpTimer.current = setTimeout(() => {
      setAgreedPrivacy(false)
      setAgreedTos(false)
      setAgreedAge(false)
      setShowPrivacyModal(true)
      setOtpAnim('idle')
    }, reduce ? 300 : 1250)
  }

  function onOtpChange(value: string) {
    setOtpCode(value.replace(/\D/g, '').slice(0, 6))
    if (otpError) setOtpError(null)
  }

  // Keep the hidden input's caret at the end, so typing always fills the next box.
  function pinOtpCaret(el: HTMLInputElement) {
    const end = el.value.length
    if (el.selectionStart !== end || el.selectionEnd !== end) el.setSelectionRange(end, end)
  }

  async function doRegisterOrLogin() {
    setIsLoading(true)
    try {
      let result: { user: { id: number; name: string | null; role: string } }
      if (mode === 'login') {
        result = await api.login(email, password, accountType)
      } else if (mode === 'register-student') {
        result = await api.register(email, password, otpCode.trim(), name.trim() || undefined, undefined, agreedTos, agreedPrivacy, agreedAge, dateOfBirth || undefined)
      } else if (mode === 'register-teacher') {
        result = await api.register(email, password, otpCode.trim(), name.trim() || undefined, 'TEACHER', agreedTos, agreedPrivacy, agreedAge)
      } else {
        result = await api.register(email, password, otpCode.trim(), name.trim() || undefined, 'PARENT', agreedTos, agreedPrivacy, agreedAge)
      }
      setWebLogin()
      localStorage.setItem('ns_user', JSON.stringify(result.user))
      if (mode === 'register-teacher') {
        const requestedRole = applyAsCounselor ? 'COUNSELOR' : 'TEACHER'
        try {
          await api.educatorRequestRole(requestedRole, institution.trim() || 'Not specified')
        } catch {
          // Role request failed (e.g. already submitted) — account was created, redirect anyway
        }
        router.push('/teacher/dashboard')
        return
      }
      if (mode === 'register-student' && !schoolSite) {
        setStep('connecting')
        try {
          if (isClasslinkDistrict && selectedIsd?.classlinkId) {
            await api.classlinkConnect(selectedIsd.classlinkId, hacUsername.trim(), hacPassword.trim())
          } else {
            await api.portalLoginHAC(hacUrl.trim(), hacUsername.trim(), hacPassword.trim())
            localStorage.setItem('ns_hac_url', hacUrl.trim())
          }
        } catch (hacErr) {
          setHacError(hacErr instanceof Error ? hacErr.message : 'School portal connection failed')
          await new Promise(r => setTimeout(r, 2000))
        }
      }
      if (mode === 'login' && result.user.role !== 'PARENT' && !schoolSite) {
        setStep('syncing')
        try {
          const status = await api.portalStatus()
          if (status.connected) await api.portalGrades()
        } catch (syncErr) {
          const msg = syncErr instanceof Error ? syncErr.message : ''
          if (msg.toLowerCase().includes('session') || msg.toLowerCase().includes('school')) {
            setPortalDisconnected(true)
            await new Promise(r => setTimeout(r, 2500))
          }
        }
      }
      router.push(homeFor(result.user.role))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'WRONG_ACCOUNT_TYPE') {
        // Right password, other kind of account. Switch sides; the person
        // presses Log in again on purpose.
        const other: AccountType = accountType === 'parent' ? 'student' : 'parent'
        chooseAccountType(other)
        setError(other === 'parent'
          ? 'This email belongs to a parent account, so we switched to Parent. Press Log in again.'
          : 'This email belongs to a student account, so we switched to Student. Press Log in again.')
      } else if (err instanceof ApiError && err.code === 'NAME_TAKEN') {
        setError('That display name is already taken. Please choose a different one.')
      } else if (err instanceof ApiError && err.code === 'COPPA_AGE_GATE') {
        setError('You must be at least 13 years old to create an account.')
      } else if (err instanceof ApiError && err.code === 'ACCOUNT_LOCKED' && err.secondsRemaining) {
        const totalMins = Math.ceil(err.secondsRemaining / 60)
        const hours = Math.floor(totalMins / 60)
        const mins = totalMins % 60
        const timeStr = hours > 0
          ? `${hours}h${mins > 0 ? ` ${mins}m` : ''}`
          : `${mins}m`
        setError(`Account locked. Too many failed attempts — try again in ${timeStr}.`)
      } else {
        const msg = err instanceof Error ? err.message : (mode === 'login' ? 'Login failed' : 'Registration failed')
        setError(msg)
      }
    } finally { setIsLoading(false); setStep('auth') }
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault()
    setForgotError(null)
    setForgotLoading(true)
    try {
      await api.forgotPassword(forgotEmail.trim())
      setForgotSent(true)
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setForgotLoading(false)
    }
  }

  const btnLabel = otpLoading
    ? 'Sending code...'
    : isLoading
    ? step === 'connecting' ? 'Connecting to school portal...'
    : step === 'syncing'    ? 'Syncing grades...'
    : mode === 'login'      ? 'Logging in...'
    : 'Creating account...'
    : mode === 'login'      ? 'Log in'
    : 'Send verification code'

  // Copy only (spec section 15). The page's look is in login.css.
  const headingText =
    mode === 'login'            ? 'Welcome back.' :
    mode === 'register-teacher' ? 'Create a teacher account.' :
                                  'Start your plan.'
  const subText =
    mode === 'login'            ? 'Pick up where you left off.' :
    mode === 'register-parent'  ? 'A parent account follows your student’s grades and plan.' :
    mode === 'register-teacher' ? 'An admin reviews educator accounts before their tools unlock.' :
    schoolSite                  ? 'It takes a minute. All you need is your email.' :
                                  'It takes a few minutes. Have your school portal login ready.'
  const artLine = mode === 'login' ? 'Same student. Different view.' : 'Let’s map out what’s next.'

  const isdDisplayLabel = useCustomUrl ? 'Other / Not Listed' : selectedIsd ? `${selectedIsd.name} (${selectedIsd.state})` : ''

  return (
    <div className={`lg ${generalSans.variable}`}>
      {/* Left: the last frame of the landing page's story, above the clouds. */}
      <div className="lg-art" ref={artRef} style={{ '--dawn': dawn } as React.CSSProperties}>
        {/* Ambient dawn, built from the one photo: still sky, breathing horizon glow,
            a drifting cloud sea and a few wisps. CSS only; see login.css. */}
        <div className="lg-art__stage" aria-hidden="true">
          <div className="lg-art__scene">
            <div className="lg-art__sky">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="lg-art__img" src="/assets/clouds-above-back.webp" alt="" width={2576} height={1718} />
            </div>
            <div className="lg-art__glow" />
            <div className="lg-art__sea">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="lg-art__img lg-art__img--sea" src="/assets/clouds-above-back.webp" alt="" width={2576} height={1718} />
            </div>
            <div className="lg-art__wisp lg-art__wisp--1" />
            <div className="lg-art__wisp lg-art__wisp--2" />
            <div className="lg-art__wisp lg-art__wisp--3" />
          </div>
        </div>
        {/* Dusk to dawn, above the time-of-day tint (.lg-art::after) so it can't wash them out. */}
        <div className="lg-art__dusk" aria-hidden="true" />
        <div className="lg-art__dawn" aria-hidden="true" />
        <p className="lg-art__line lg-h3">{artLine}</p>
      </div>

      {/* Right: the form on the blue panel. */}
      <main className="lg-panel">
        <div className="lg-form">
          <Link href="/" className="lg-wordmark">myFuturely</Link>

          <h1 className="lg-h3 lg-heading">{headingText}</h1>
          <p className="lg-sub">{subText}</p>

          {registerStep === 'form' && mode !== 'register-teacher' && (
            <div className="lg-seg" role="tablist" aria-label="Account type">
              <button type="button" role="tab" aria-selected={accountType === 'student'}
                onClick={() => selectAccountType('student')}
                className="lg-seg__btn">
                Student
              </button>
              <button type="button" role="tab" aria-selected={accountType === 'parent'}
                onClick={() => selectAccountType('parent')}
                className="lg-seg__btn">
                Parent
              </button>
            </div>
          )}

          {portalDisconnected && (
            <p className="lg-note" role="status">
              Your school portal session has expired. Reconnect it in Settings after logging in.
            </p>
          )}

          {/* ── OAuth buttons (login, student and parent sign-up; teachers need extra fields).
              role= carries the Student / Parent choice, so a parent signing up with
              Google gets a parent account. ── */}
          {(mode === 'login' || mode === 'register-student' || mode === 'register-parent') && registerStep === 'form' && (
            <div className="lg-oauth">
              <a href={`${BASE}/api/auth/oauth/google?intent=${mode === 'login' ? 'login' : 'signup'}&role=${mode === 'register-parent' ? 'parent' : mode === 'register-student' ? 'student' : accountType}`} className="lg-google">
                <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" style={{ flexShrink: 0 }}>
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.35-8.16 2.35-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
                </svg>
                Continue with Google
              </a>
              <div className="lg-divider"><span>or</span></div>
            </div>
          )}

          {/* ── OTP verification step ── */}
          {registerStep === 'otp' && (
            <form onSubmit={e => void handleVerifyOtp(e)} className="lg-fields">
              <div>
                <p className="lg-otp-title">Check your email.</p>
                <p className="lg-hint">
                  We sent a 6-digit code to <strong>{email}</strong>
                </p>
              </div>
              <div className="lg-field">
                <label className="lg-label" htmlFor="lg-otp">Verification code</label>
                <div className={`lg-otp lg-otp--${otpAnim}${otpError ? ' lg-otp--error' : ''}`}>
                  <input
                    id="lg-otp" className="lg-otp__input"
                    type="text" inputMode="numeric" autoComplete="one-time-code"
                    maxLength={6} autoFocus spellCheck={false}
                    value={otpCode}
                    readOnly={otpAnim === 'success' || otpAnim === 'checking'}
                    onChange={e => onOtpChange(e.target.value)}
                    onSelect={e => pinOtpCaret(e.currentTarget)}
                    onFocus={e => { setOtpFocused(true); pinOtpCaret(e.currentTarget) }}
                    onBlur={() => setOtpFocused(false)}
                    aria-invalid={otpError ? true : undefined}
                  />
                  <div className="lg-otp__cells" aria-hidden="true">
                    {Array.from({ length: 6 }, (_, i) => {
                      const ch = otpCode[i]
                      const active = otpFocused && otpAnim !== 'success' && i === Math.min(otpCode.length, 5)
                      return (
                        <span
                          key={i}
                          className={`lg-otp__cell${ch ? ' is-filled' : ''}${active ? ' is-active' : ''}`}
                          style={{ '--i': i } as React.CSSProperties}
                        >
                          {ch
                            ? <span key={`${i}-${ch}`} className="lg-otp__digit">{ch}</span>
                            : active && <span className="lg-otp__caret" />}
                        </span>
                      )
                    })}
                  </div>
                </div>
                {otpError && <p className="lg-error" role="alert">{otpError}</p>}
              </div>
              <button
                type="submit"
                className={`lg-btn${otpAnim === 'success' ? ' lg-btn--ok' : ''}`}
                disabled={otpAnim === 'success' || otpAnim === 'checking'}
              >
                {otpAnim === 'success' ? (
                  <span className="lg-btn__ok" role="status">
                    <svg className="lg-tick" viewBox="0 0 24 24" aria-hidden="true">
                      <circle className="lg-tick__ring" cx="12" cy="12" r="10" />
                      <path className="lg-tick__mark" d="M7.5 12.5l3 3 6-6.5" />
                    </svg>
                    <span>Verified</span>
                  </span>
                ) : (
                  <><span>{otpAnim === 'checking' ? 'Checking...' : 'Verify code'}</span>{otpAnim !== 'checking' && <span className="lg-btn__arrow" aria-hidden="true">→</span>}</>
                )}
              </button>
              <button type="button" onClick={() => { setRegisterStep('form'); setOtpAnim('idle') }} className="lg-link lg-link--center">
                ← Back to change your email
              </button>
            </form>
          )}

          {registerStep === 'form' && <form onSubmit={e => void handleSubmit(e)} className="lg-fields">
            {mode !== 'login' && (
              <div className="lg-field">
                <label className="lg-label" htmlFor="lg-name">
                  {mode === 'register-parent' || mode === 'register-teacher' ? 'Your name' : 'Display name'}
                  {mode === 'register-student' && <span className="lg-label__opt"> (optional)</span>}
                </label>
                <input id="lg-name" className="lg-input" type="text" value={name} onChange={e => setName(e.target.value)}
                  placeholder={mode === 'register-parent' || mode === 'register-teacher' ? 'Jane Smith' : 'Jane Doe'}
                  required={mode === 'register-parent' || mode === 'register-teacher'} />
              </div>
            )}

            <div className="lg-field">
              <label className="lg-label" htmlFor="lg-email">Email</label>
              <input id="lg-email" className="lg-input" type="email" value={email} onChange={e => setEmail(e.target.value)}
                placeholder="you@example.com" required />
            </div>

            <div className={mode !== 'login' ? 'lg-row' : undefined}>
              <div className="lg-field">
                <label className="lg-label" htmlFor="lg-password">Password</label>
                <input id="lg-password" className="lg-input" type="password" value={password} onChange={e => setPassword(e.target.value)}
                  placeholder={mode !== 'login' ? 'At least 8 characters' : '••••••••'}
                  required minLength={mode !== 'login' ? 8 : undefined} />
              </div>

              {mode !== 'login' && (
                <div className="lg-field">
                  <label className="lg-label" htmlFor="lg-confirm">Confirm password</label>
                  <input id="lg-confirm" className="lg-input" type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter it" required />
                </div>
              )}
            </div>

            {mode === 'register-student' && (() => {
              // Approximate under-13 hint — server is the actual enforcer
              const dobHintVisible = (() => {
                if (!dateOfBirth) return false
                const approxAge = new Date().getFullYear() - new Date(dateOfBirth).getFullYear()
                return approxAge < 13
              })()
              return (
                <div className="lg-field">
                  <label className="lg-label" htmlFor="lg-dob">Your birthday</label>
                  <input
                    id="lg-dob" className="lg-input"
                    type="date"
                    value={dateOfBirth}
                    onChange={e => setDateOfBirth(e.target.value)}
                    max={new Date().toISOString().split('T')[0]}
                    required
                  />
                  {dobHintVisible && (
                    <p className="lg-error">You must be 13 or older to sign up.</p>
                  )}
                </div>
              )
            })()}

            {mode === 'register-student' && !schoolSite && (
              <>
                <div className="lg-divider lg-divider--section"><span>Your school portal (required)</span></div>
                {/* ISD Dropdown */}
                <div className="lg-field">
                  <label className="lg-label" id="lg-isd-label">School district</label>
                  <div ref={dropdownRef} className="lg-dd">
                    <button type="button" onClick={() => { setIsdOpen(v => !v); setIsdSearch('') }}
                      aria-labelledby="lg-isd-label lg-isd-value" aria-expanded={isdOpen}
                      className={`lg-input lg-select${isdDisplayLabel ? '' : ' lg-select--empty'}`}>
                      <span id="lg-isd-value" className="lg-select__value">
                        {isdDisplayLabel || 'Search for your school district…'}
                      </span>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                        className="lg-select__chev" style={{ transform: isdOpen ? 'rotate(180deg)' : 'none' }}>
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>
                    {isdOpen && (
                      <div className="lg-dd__panel">
                        <div className="lg-dd__search">
                          <input autoFocus type="text" value={isdSearch} onChange={e => setIsdSearch(e.target.value)}
                            aria-label="Search school districts"
                            placeholder="Type to search…" className="lg-input lg-input--small"
                            onClick={e => e.stopPropagation()} />
                        </div>
                        <div className="lg-dd__list">
                          {filteredIsds.length === 0 ? (
                            <div className="lg-dd__empty">No districts found</div>
                          ) : filteredIsds.map(isd => (
                            <button key={isd.hacUrl ?? isd.name} type="button"
                              className="lg-dd__item" aria-pressed={selectedIsd?.hacUrl === isd.hacUrl}
                              onClick={() => selectIsd(isd)}>
                              <span>{isd.name}</span>
                              <span className="lg-dd__meta">{isd.state}</span>
                            </button>
                          ))}
                          <div className="lg-dd__divider" />
                          <button type="button"
                            className="lg-dd__item lg-dd__item--other" aria-pressed={useCustomUrl}
                            onClick={selectOther}>
                            Other / My district is not listed
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {useCustomUrl && !isClasslinkDistrict && (
                  <div className="lg-field">
                    <label className="lg-label" htmlFor="lg-portal-url">Portal URL</label>
                    <input id="lg-portal-url" className="lg-input" type="url" value={hacUrl} onChange={e => setHacUrl(e.target.value)}
                      placeholder="https://homeaccess.yourisd.org/" required />
                    <p className="lg-hint">Enter the base URL of your school&apos;s Home Access Center portal.</p>
                  </div>
                )}

                <div className="lg-row">
                  <div className="lg-field">
                    <label className="lg-label" htmlFor="lg-hac-user">{isClasslinkDistrict ? 'ClassLink username' : 'HAC username'}</label>
                    <input id="lg-hac-user" className="lg-input" type="text" value={hacUsername} onChange={e => setHacUsername(e.target.value)}
                      placeholder={isClasslinkDistrict ? 'ClassLink username' : 'HAC username'} autoComplete="username" />
                  </div>
                  <div className="lg-field">
                    <label className="lg-label" htmlFor="lg-hac-pass">{isClasslinkDistrict ? 'ClassLink password' : 'HAC password'}</label>
                    <input id="lg-hac-pass" className="lg-input" type="password" value={hacPassword} onChange={e => setHacPassword(e.target.value)}
                      placeholder={isClasslinkDistrict ? 'ClassLink password' : 'HAC password'} autoComplete="current-password" />
                  </div>
                </div>
                <p className="lg-hint">Your school credentials are never stored, only used to fetch grades.</p>
                {hacError && <p className="lg-warn" role="alert">{hacError}. You can reconnect later in Settings.</p>}
              </>
            )}

            {mode === 'register-teacher' && (
              <>
                <div className="lg-field">
                  <label className="lg-label" htmlFor="lg-school">School or organization</label>
                  <div ref={schoolRef} className="lg-dd">
                    <input
                      id="lg-school" className="lg-input"
                      type="text"
                      value={schoolQuery || institution}
                      onChange={e => { setSchoolQuery(e.target.value); setInstitution(e.target.value) }}
                      onFocus={() => { if (schoolResults.length > 0) setSchoolOpen(true) }}
                      placeholder="Start typing your school name…"
                      autoComplete="off"
                    />
                    {schoolLoading && <span className="lg-dd__loading">searching…</span>}
                    {schoolOpen && schoolResults.length > 0 && (
                      <div className="lg-dd__panel">
                        <div className="lg-dd__list">
                          {schoolResults.map(s => (
                            <button
                              key={`${s.name}-${s.city}-${s.state}`}
                              type="button"
                              className="lg-dd__item" aria-pressed={institution === s.name}
                              onClick={() => { setInstitution(s.name); setSchoolQuery(''); setSchoolOpen(false) }}
                            >
                              <span>{s.name}</span>
                              <span className="lg-dd__meta">{s.city}{s.city && s.state ? ', ' : ''}{s.state}</span>
                            </button>
                          ))}
                          <div className="lg-dd__divider" />
                          <button
                            type="button"
                            className="lg-dd__item lg-dd__item--other"
                            onClick={() => { setSchoolOpen(false) }}
                          >
                            Not listed — keep what I typed
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <label className="lg-check">
                  <input type="checkbox" checked={applyAsCounselor} onChange={e => setApplyAsCounselor(e.target.checked)} />
                  <span>I am applying as a <strong>counselor</strong> (includes all teacher features + student chat &amp; guidance tools)</span>
                </label>
                <p className="lg-hint">
                  Your request will be reviewed by an admin before educator features are unlocked. You&apos;ll receive a Teacher tag immediately.
                </p>
              </>
            )}

            {error && <p className="lg-error" role="alert">{error}</p>}

            <button type="submit" disabled={isLoading} className="lg-btn">
              <span>{btnLabel}</span>
              {!isLoading && !otpLoading && <span className="lg-btn__arrow" aria-hidden="true">→</span>}
            </button>

            {mode === 'login' && (
              <button type="button" onClick={() => { setShowForgot(true); setForgotEmail(email); setForgotError(null); setForgotSent(false) }}
                className="lg-link lg-link--center">
                Forgot password?
              </button>
            )}
          </form>}

          {mode === 'login' && (
            <p className="lg-switch">
              Don&apos;t have an account?{' '}
              <button type="button"
                onClick={() => { setMode(accountType === 'parent' ? 'register-parent' : 'register-student'); fullReset() }}
                className="lg-link lg-link--strong">Sign up</button>
              {/* Teacher/counselor signup entry point hidden from the UI for now — mode, form fields,
                  and API wiring below are untouched so it can be re-enabled by restoring this link. */}
            </p>
          )}

          {(mode === 'register-student' || mode === 'register-parent') && (
            <p className="lg-switch">
              Already have an account?{' '}
              <button type="button" onClick={() => { setMode('login'); fullReset() }} className="lg-link lg-link--strong">Log in</button>
            </p>
          )}

          {mode === 'register-teacher' && (
            <p className="lg-switch">
              Already have an account?{' '}<button type="button" onClick={() => { setMode('login'); fullReset() }} className="lg-link lg-link--strong">Log in</button>
              {' · '}<button type="button" onClick={() => { setMode('register-student'); fullReset() }} className="lg-link lg-link--strong">Student account</button>
            </p>
          )}
        </div>
      </main>

      {/* ── Forgot Password Modal ── */}
      {showForgot && (
        <div className="lg-modal" onClick={() => setShowForgot(false)}>
          <div className="lg-modal__card lg-modal__card--small" role="dialog" aria-modal="true" aria-labelledby="lg-forgot-title" onClick={e => e.stopPropagation()}>
            <div className="lg-modal__head">
              <h2 id="lg-forgot-title" className="lg-modal__title">Reset your password</h2>
              <button type="button" onClick={() => setShowForgot(false)} className="lg-modal__close" aria-label="Close"><XMarkIcon size={16}/></button>
            </div>
            <div className="lg-modal__pad">
              {forgotSent ? (
                <div className="lg-fields">
                  <p className="lg-otp-title">Check your email.</p>
                  {/* Worded for either case: the server answers the same whether or not the email has an account. */}
                  <p className="lg-hint lg-hint--body">
                    If there&apos;s an account for <strong>{forgotEmail}</strong>, we&apos;ve sent it a reset link. Check your spam folder if you don&apos;t see it.
                  </p>
                  <button type="button" onClick={() => setShowForgot(false)} className="lg-btn">
                    <span>Back to login</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={e => void handleForgotPassword(e)} className="lg-fields">
                  <p className="lg-hint lg-hint--body">
                    Enter the email address for your myFuturely account and we&apos;ll send you a reset link.
                  </p>
                  <div className="lg-field">
                    <label className="lg-label" htmlFor="lg-forgot-email">Email address</label>
                    <input
                      id="lg-forgot-email" className="lg-input"
                      type="email"
                      value={forgotEmail}
                      onChange={e => setForgotEmail(e.target.value)}
                      placeholder="you@example.com"
                      required
                      autoFocus
                    />
                    {forgotError && <p className="lg-error" role="alert">{forgotError}</p>}
                  </div>
                  <button type="submit" disabled={forgotLoading || !forgotEmail.trim()} className="lg-btn">
                    <span>{forgotLoading ? 'Sending…' : 'Send reset link'}</span>
                    {!forgotLoading && <span className="lg-btn__arrow" aria-hidden="true">→</span>}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Terms of Service & Privacy Policy Modal ── */}
      {showPrivacyModal && (
        <div className="lg-modal" onClick={() => setShowPrivacyModal(false)}>
          <div className="lg-modal__card" role="dialog" aria-modal="true" aria-labelledby="lg-terms-title" onClick={e => e.stopPropagation()}>
            <div className="lg-modal__head">
              <h2 id="lg-terms-title" className="lg-modal__title">Terms of Service &amp; Privacy Policy</h2>
              <button type="button" onClick={() => setShowPrivacyModal(false)} className="lg-modal__close" aria-label="Close"><XMarkIcon size={16}/></button>
            </div>

            <div className="lg-modal__body">
              <p className="lg-pp-meta">{LEGAL_EFFECTIVE_DATE}</p>

              {/* ── Terms of Service ── */}
              <p className="lg-pp-section lg-pp-section--top">Terms of Service</p>
              <p className="lg-pp-text">{TOS_INTRO}</p>
              {TOS_SECTIONS.map((section) => (
                <React.Fragment key={section.heading}>
                  <p className="lg-pp-section">{section.heading}</p>
                  <p className="lg-pp-text">{section.body}</p>
                </React.Fragment>
              ))}

              {/* ── Privacy Policy ── */}
              <p className="lg-pp-section lg-pp-section--major">Privacy Policy</p>
              <p className="lg-pp-text">{PRIVACY_INTRO}</p>
              {PRIVACY_SECTIONS.map((section) => (
                <React.Fragment key={section.heading}>
                  <p className="lg-pp-section">{section.heading}</p>
                  <p className="lg-pp-text">{section.body}</p>
                </React.Fragment>
              ))}
            </div>

            <div className="lg-modal__foot">
              <label className="lg-check">
                <input
                  type="checkbox"
                  checked={agreedTos}
                  onChange={e => setAgreedTos(e.target.checked)}
                />
                <span>I have read and agree to the Terms of Service</span>
              </label>
              <label className="lg-check">
                <input
                  type="checkbox"
                  checked={agreedPrivacy}
                  onChange={e => setAgreedPrivacy(e.target.checked)}
                />
                <span>I have read and agree to the Privacy Policy</span>
              </label>
              <label className="lg-check">
                <input
                  type="checkbox"
                  checked={agreedAge}
                  onChange={e => setAgreedAge(e.target.checked)}
                />
                <span>I am at least 13 years of age</span>
              </label>
              {error && <p className="lg-error" role="alert">{error}</p>}

              <button
                type="button"
                disabled={!agreedTos || !agreedPrivacy || !agreedAge || isLoading}
                onClick={() => {
                  if (pendingOAuthNew) {
                    setIsLoading(true)
                    setError(null)
                    void (async () => {
                      try {
                        await api.submitConsent()
                        // A new Google account can be a parent's: send each to their own home.
                        const me = await api.authMe().catch(() => null)
                        if (me) localStorage.setItem('ns_user', JSON.stringify(me))
                        setShowPrivacyModal(false)
                        router.push(homeFor(me?.role))
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Failed to save consent. Please try again.')
                      } finally {
                        setIsLoading(false)
                      }
                    })()
                  } else {
                    setError(null)
                    void doRegisterOrLogin()
                  }
                }}
                className="lg-btn"
              >
                <span>{isLoading ? 'Creating account...' : pendingOAuthNew ? 'Continue to myFuturely' : 'Continue & Create Account'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
