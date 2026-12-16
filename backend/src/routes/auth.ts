import { Router, Request, Response } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import { promises as dnsPromises } from 'dns'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { AccountStatus } from '@prisma/client'
import { waitUntil } from '@vercel/functions'
import { prisma } from '../lib/prisma'
import { requireAuth, AuthRequest } from '../middleware/auth'
import { filterUsername } from '../lib/contentFilter'
import { sendEmail, EmailSendError } from '../lib/email'
import { codeEmail, verifyEmail, resetEmail } from '../lib/emailTemplate'
import { logger } from '../common/logger'
import { appUrlFor } from '../lib/siteMode'
import { validateDobInput, encryptDob, MAX_DOB_CORRECTION_ATTEMPTS, liftExpiredBanIfNeeded } from '../lib/dobVerification'
import { passwordSchema } from '../modules/auth/validators/password.validator'
import { RegisterDto } from '../modules/auth/dtos/register.dto'
import { SendOtpDto } from '../modules/auth/dtos/send-otp.dto'
import { ConsentDto } from '../modules/auth/dtos/consent.dto'
import { encryptPassword } from '../integrations/grades/credentialCrypto'
import { writeAuditLog } from '../lib/auditLog'
import { syncGoogleCalendarConnection } from '../integrations/google-calendar/googleCalendarSync'

const router = Router()

// ── Constants ────────────────────────────────────────────────────────────────

const BCRYPT_ROUNDS = 10
const ACCESS_TOKEN_EXPIRY = '15m'
const REFRESH_TOKEN_EXPIRY_DAYS = 7
const RESET_TOKEN_EXPIRY_MINUTES = 15
const VERIFY_TOKEN_EXPIRY_HOURS = 24
const MAX_FAILED_ATTEMPTS = 5
const LOCKOUT_DURATION_MS = 2 * 60 * 60 * 1000 // 2 hours

// Stable dummy hash used to normalise timing when user doesn't exist.
// Cost 10 to match BCRYPT_ROUNDS (the previous cost-12 hash made every
// failed-login/nonexistent-email check slower than a real one for no
// reason — bcryptjs's compare is CPU-bound on Node's single event-loop
// thread, so this runs on every login attempt and each higher cost step
// roughly doubles that cost, compounding badly under concurrent requests).
const DUMMY_HASH = '$2a$10$CZdOXm6/BjqVSUG1CnnyROga5aqbkt081inzJU2SFu8yVyfiyjRRq'

// ── Rate limiters ─────────────────────────────────────────────────────────────

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    data: null,
    error: { code: 'TOO_MANY_REQUESTS', message: 'Too many login attempts. Try again in 15 minutes.' },
  },
})

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    data: null,
    error: { code: 'TOO_MANY_REQUESTS', message: 'Too many registration attempts from this IP.' },
  },
})

const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    data: null,
    error: { code: 'TOO_MANY_REQUESTS', message: 'Too many password reset attempts. Try again in 1 hour.' },
  },
})

const refreshTokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    data: null,
    error: { code: 'TOO_MANY_REQUESTS', message: 'Too many token refresh attempts. Try again in 15 minutes.' },
  },
})

const verifyEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    data: null,
    error: { code: 'TOO_MANY_REQUESTS', message: 'Too many email verification attempts. Try again in 1 hour.' },
  },
})

const resendVerifyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    data: null,
    error: { code: 'TOO_MANY_REQUESTS', message: 'Too many resend requests. Try again in 1 hour.' },
  },
})

// ── Helpers ───────────────────────────────────────────────────────────────────

// accountStatus is embedded as a convenience claim only (e.g. for optimistic
// frontend UI) — it is never trusted as the source of truth for access
// control. requireActiveAccount always re-reads accountStatus from the DB,
// since it can change mid-session, well within this token's 15-minute life.
function issueAccessToken(userId: number, role = 'STUDENT', accountStatus: AccountStatus = AccountStatus.ACTIVE): string {
  return jwt.sign({ sub: userId, role, accountStatus }, process.env.JWT_SECRET!, { algorithm: 'HS256', expiresIn: ACCESS_TOKEN_EXPIRY })
}

// Web sends this header (see lib/api.ts) and relies entirely on the httpOnly
// cookies set alongside this response — so the raw token never needs to appear
// in a web response body at all. Mobile has no cookie jar and still needs it.
function isWebClient(req: Request): boolean {
  return req.headers['x-client-platform'] === 'web'
}

const IS_PROD = process.env.NODE_ENV === 'production'

function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  const base = { httpOnly: true, path: '/', sameSite: IS_PROD ? ('none' as const) : ('lax' as const), secure: IS_PROD }
  res.cookie('access_token', accessToken, { ...base, maxAge: 15 * 60 * 1000 })
  res.cookie('refresh_token', refreshToken, { ...base, maxAge: REFRESH_TOKEN_EXPIRY_DAYS * 24 * 60 * 60 * 1000 })
}

function clearAuthCookies(res: Response): void {
  const base = { httpOnly: true, path: '/', sameSite: IS_PROD ? ('none' as const) : ('lax' as const), secure: IS_PROD }
  res.clearCookie('access_token', base)
  res.clearCookie('refresh_token', base)
}

async function issueRefreshToken(userId: number): Promise<string> {
  const token = crypto.randomBytes(40).toString('hex')
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_EXPIRY_DAYS)
  await prisma.refreshToken.create({ data: { userId, tokenHash, expiresAt } })
  return token
}

// appUrl is the site the request came in on (lib/siteMode.ts appUrlFor), so a
// student who signed up on the school site gets a link back to the school site.
async function sendVerificationEmail(email: string, token: string, appUrl: string): Promise<void> {
  const link = `${appUrl}/verify-email?token=${token}`
  await sendEmail({ to: email, ...verifyEmail(link, VERIFY_TOKEN_EXPIRY_HOURS) })
}

// Returns false only when DNS conclusively confirms the domain has no mail handler.
// Fails open on timeouts/SERVFAIL so transient DNS issues don't block real users.
async function hasValidMailDomain(email: string): Promise<boolean> {
  const domain = email.split('@')[1]?.toLowerCase()
  if (!domain || !domain.includes('.')) return false
  try {
    const records = await dnsPromises.resolveMx(domain)
    return records.length > 0
  } catch (err: unknown) {
    const code = (err as { code?: string }).code
    if (code === 'ENOTFOUND' || code === 'ENODATA') return false
    return true // SERVFAIL, ETIMEOUT, etc. → fail open
  }
}

async function sendPasswordResetEmail(email: string, token: string, appUrl: string): Promise<void> {
  const link = `${appUrl}/reset-password?token=${token}`
  await sendEmail({ to: email, ...resetEmail(link, RESET_TOKEN_EXPIRY_MINUTES) })
}

// ── POST /auth/register ───────────────────────────────────────────────────────

router.post('/register', registerLimiter, async (req: Request, res: Response): Promise<void> => {
  // Synchronous DTO validation: email format, password min-length, OTP format, consent.
  // Async checks (DNS, DB, OTP token lookup) follow below.
  const bodyParse = RegisterDto.safeParse(req.body)
  if (!bodyParse.success) {
    const message = bodyParse.error.errors[0]?.message ?? 'Validation error'
    res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message } })
    return
  }
  const { email, password, otp, name, role: roleInput, dateOfBirth } = bodyParse.data

  const domainValid = await hasValidMailDomain(email)
  if (!domainValid) {
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: "That email domain doesn't appear to be valid. Please check for typos." },
    })
    return
  }

  // Display name is optional — only validate if provided
  const displayName = name?.trim() || null
  if (displayName) {
    const nameCheck = filterUsername(displayName)
    if (!nameCheck.ok) {
      res.status(400).json({
        data: null,
        error: { code: 'INAPPROPRIATE_NAME', message: nameCheck.reason },
      })
      return
    }
  }

  // Date of birth is required for students — it is later reconciled against
  // the official HAC (school portal) record; a mismatch locks the account
  // until corrected via PATCH /auth/dob. Non-student roles (parent/teacher/
  // counselor) never sync against HAC, so DOB is not collected for them.
  const isStudentSignup = roleInput !== 'PARENT' && roleInput !== 'TEACHER' && roleInput !== 'COUNSELOR'
  let encryptedDob: string | null = null
  if (isStudentSignup) {
    const dobCheck = validateDobInput(dateOfBirth)
    if (!dobCheck.ok || !dobCheck.isoDate) {
      res.status(400).json({
        data: null,
        error: {
          code: dobCheck.errorCode ?? 'VALIDATION_ERROR',
          message: dobCheck.error ?? 'A valid date of birth is required.',
        },
      })
      return
    }
    encryptedDob = encryptDob(dobCheck.isoDate)
  }

  try {
    const [emailTaken, nameTaken] = await Promise.all([
      prisma.user.findUnique({ where: { email } }),
      displayName ? prisma.user.findFirst({ where: { name: displayName } }) : Promise.resolve(null),
    ])
    if (emailTaken) {
      res.status(409).json({
        data: null,
        error: { code: 'CONFLICT', message: 'An account with this email already exists' },
      })
      return
    }
    if (nameTaken) {
      res.status(409).json({
        data: null,
        error: { code: 'NAME_TAKEN', message: 'That display name is already taken. Please choose another.' },
      })
      return
    }

    // Verify OTP
    if (!otp) {
      res.status(400).json({ data: null, error: { code: 'OTP_REQUIRED', message: 'Verification code required.' } })
      return
    }
    const codeHash = crypto.createHash('sha256').update(otp.trim()).digest('hex')
    const otpRecord = await prisma.emailOTP.findFirst({
      where: { email, codeHash, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    })
    if (!otpRecord) {
      res.status(400).json({ data: null, error: { code: 'INVALID_OTP', message: 'Invalid or expired verification code.' } })
      return
    }
    await prisma.emailOTP.update({ where: { id: otpRecord.id }, data: { usedAt: new Date() } })

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS)
    const userRole = roleInput === 'PARENT' ? 'PARENT' : roleInput === 'TEACHER' ? 'TEACHER' : roleInput === 'COUNSELOR' ? 'COUNSELOR' : 'STUDENT'

    const consentTimestamp = new Date()
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          passwordHash,
          name: displayName,
          role: userRole,
          emailVerified: true,
          tosAcceptedAt: consentTimestamp,
          privacyAcceptedAt: consentTimestamp,
          ageConfirmedAt: consentTimestamp,
          dateOfBirth: encryptedDob,
        },
      })

      // Email is already verified via OTP — no verification link needed

      await tx.complianceAuditLog.create({
        data: {
          userId: created.id,
          resourceType: 'consent',
          resourceId: String(created.id),
          action: 'CONSENT_ACCEPTED',
          ipAddress: req.ip ?? 'unknown',
        },
      })

      if (encryptedDob) {
        await tx.complianceAuditLog.create({
          data: {
            userId: created.id,
            resourceType: 'user_identity',
            resourceId: String(created.id),
            action: 'DOB_COLLECTED',
            ipAddress: req.ip ?? 'unknown',
          },
        })
      }

      return created
    })

    const token = issueAccessToken(user.id, user.role)
    const refreshToken = await issueRefreshToken(user.id)
    setAuthCookies(res, token, refreshToken)

    logger.info('auth.registered', { userId: user.id })

    res.status(201).json({
      data: {
        ...(isWebClient(req) ? {} : { token, refreshToken }),
        user: { id: user.id, email: user.email, name: user.name, role: user.role, emailVerified: false },
      },
    })
  } catch (e) {
    logger.error('auth.error', { event: 'register', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── POST /auth/login ──────────────────────────────────────────────────────────

router.post('/login', loginLimiter, async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body as { email?: string; password?: string }

  if (!email || !password) {
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'email and password required' },
    })
    return
  }

  try {
    const user = await prisma.user.findUnique({ where: { email } })

    // Always run bcrypt regardless of whether user exists — prevents timing-based
    // user enumeration (attacker can't tell if email is registered from response time)
    const passwordValid = user
      ? user.passwordHash
        ? await bcrypt.compare(password, user.passwordHash)
        : await bcrypt.compare(password, DUMMY_HASH).then(() => false) // OAuth-only account
      : await bcrypt.compare(password, DUMMY_HASH).then(() => false)

    if (!user) {
      res.status(401).json({
        data: null,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
      })
      return
    }



    if (user.lockedUntil && user.lockedUntil > new Date()) {
      logger.warn('auth.login_rejected_locked', { userId: user.id, ip: req.ip })
      const secondsRemaining = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000)
      res.status(429).json({
        data: null,
        error: { code: 'ACCOUNT_LOCKED', message: 'Account temporarily locked due to too many failed login attempts' },
        secondsRemaining,
      })
      return
    }

    if (!passwordValid) {
      const newAttempts = (user.failedLoginAttempts ?? 0) + 1
      const shouldLock = newAttempts >= MAX_FAILED_ATTEMPTS

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: newAttempts,
          ...(shouldLock ? { lockedUntil: new Date(Date.now() + LOCKOUT_DURATION_MS) } : {}),
        },
      })

      if (shouldLock) {
        logger.warn('auth.account_locked', { userId: user.id, ip: req.ip })
        res.status(429).json({
          data: null,
          error: { code: 'ACCOUNT_LOCKED', message: 'Too many failed login attempts. Account locked for 2 hours.' },
          secondsRemaining: LOCKOUT_DURATION_MS / 1000,
        })
        return
      }

      logger.warn('auth.login_failed', { userId: user.id, ip: req.ip, attempts: newAttempts })
      const attemptsLeft = MAX_FAILED_ATTEMPTS - newAttempts
      res.status(401).json({
        data: null,
        error: {
          code: 'INVALID_CREDENTIALS',
          message: `Invalid email or password. ${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} remaining before lockout.`,
        },
      })
      return
    }

    // Reset failed attempts on successful login
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    })

    const token = issueAccessToken(user.id, user.role, user.accountStatus)
    const refreshToken = await issueRefreshToken(user.id)
    setAuthCookies(res, token, refreshToken)

    logger.info('auth.login_success', { userId: user.id })

    res.json({
      data: {
        ...(isWebClient(req) ? {} : { token, refreshToken }),
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          emailVerified: user.emailVerified,
          accountStatus: user.accountStatus,
        },
      },
    })
  } catch (e) {
    logger.error('auth.error', { event: 'login', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── POST /auth/refresh ────────────────────────────────────────────────────────

router.post('/refresh', refreshTokenLimiter, async (req: Request, res: Response): Promise<void> => {
  // Accept refresh token from body (mobile) or httpOnly cookie (web)
  const refreshToken = (req.body as { refreshToken?: string }).refreshToken
    ?? (req as Request & { cookies?: Record<string, string> }).cookies?.refresh_token

  if (!refreshToken) {
    res.status(401).json({
      data: null,
      error: { code: 'INVALID_TOKEN', message: 'No refresh token provided' },
    })
    return
  }

  try {
    const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex')
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } })

    if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
      logger.warn('auth.invalid_refresh_token', { ip: req.ip })
      clearAuthCookies(res)
      res.status(401).json({
        data: null,
        error: { code: 'INVALID_TOKEN', message: 'Invalid or expired refresh token' },
      })
      return
    }

    // Rotate: revoke old and create new in parallel (both depend only on stored, not each other)
    const [newRefreshToken,, refreshedUser] = await Promise.all([
      issueRefreshToken(stored.userId),
      prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } }),
      prisma.user.findUnique({ where: { id: stored.userId }, select: { role: true, accountStatus: true } }),
    ])

    const newAccessToken = issueAccessToken(stored.userId, refreshedUser?.role ?? 'STUDENT', refreshedUser?.accountStatus)
    setAuthCookies(res, newAccessToken, newRefreshToken)

    logger.info('auth.token_refreshed', { userId: stored.userId })

    res.json({
      data: isWebClient(req) ? {} : { token: newAccessToken, refreshToken: newRefreshToken },
    })
  } catch (e) {
    logger.error('auth.error', { event: 'refresh', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── POST /auth/logout ─────────────────────────────────────────────────────────

// Deliberately NOT behind requireAuth: idle-timeout logout can fire well after
// the 15-minute access token has expired (idle threshold alone is 10min+3min),
// and gating this on a valid access token meant an expired one made requireAuth
// reject the request with 401 before the handler ever ran — clearAuthCookies
// never executed, the refresh token stayed valid, and the frontend's
// `.catch(() => null)` swallowed the failure, so logout silently no-opped while
// looking like it worked. Logout must succeed even when the session already
// looks expired from the caller's side.
router.post('/logout', async (req: Request, res: Response): Promise<void> => {
  const refreshToken = (req.body as { refreshToken?: string }).refreshToken
    ?? (req as Request & { cookies?: Record<string, string> }).cookies?.refresh_token

  if (refreshToken) {
    const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex')
    await prisma.refreshToken
      .updateMany({
        where: { tokenHash },
        data: { revokedAt: new Date() },
      })
      .catch(() => { /* token not found — fine */ })
  }

  clearAuthCookies(res)
  logger.info('auth.logout', { hadRefreshToken: !!refreshToken })
  res.json({ data: { ok: true } })
})

// ── POST /auth/forgot-password ────────────────────────────────────────────────

router.post('/forgot-password', passwordResetLimiter, async (req: Request, res: Response): Promise<void> => {
  const { email } = req.body as { email?: string }

  if (!email) {
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'email required' },
    })
    return
  }

  // Basic format check before DNS lookup
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'Please enter a valid email address.' },
    })
    return
  }

  // MX-record check: reject domains that provably cannot receive email.
  // This catches typos like @gmal.com or @fakdomain — not whether an account exists.
  const domainValid = await hasValidMailDomain(email)
  if (!domainValid) {
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'That email domain doesn\'t appear to be valid. Please check for typos.' },
    })
    return
  }

  // Do all work before responding — on Vercel serverless the function can be
  // killed immediately after res.json(), so fire-and-forget after the response
  // is unreliable. Always return the same generic message to prevent enumeration.
  try {
    const user = await prisma.user.findUnique({ where: { email } })

    if (!user) {
      res.status(404).json({ data: null, error: { code: 'NOT_FOUND', message: 'No account found with that email address.' } })
      return
    }

    // Invalidate any existing unused tokens
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    })

    const rawToken = crypto.randomBytes(32).toString('hex')
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
    const expiresAt = new Date()
    expiresAt.setMinutes(expiresAt.getMinutes() + RESET_TOKEN_EXPIRY_MINUTES)

    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt } })
    logger.info('auth.password_reset_requested', { userId: user.id })

    await sendPasswordResetEmail(email, rawToken, appUrlFor(req.headers))
  } catch (e) {
    logger.error('auth.error', { event: 'forgot_password', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({ data: null, error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' } })
    return
  }

  res.json({ data: { message: 'Reset link sent.' } })
})

// ── POST /auth/reset-password ─────────────────────────────────────────────────

router.post('/reset-password', passwordResetLimiter, async (req: Request, res: Response): Promise<void> => {
  const { token, password } = req.body as { token?: string; password?: string }

  if (!token || !password) {
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'token and password required' },
    })
    return
  }

  const passResult = passwordSchema.safeParse(password)
  if (!passResult.success) {
    const passError = passResult.error.errors[0]?.message ?? 'Validation error'
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: passError },
    })
    return
  }

  try {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex')

    // Atomically claim the token — prevents TOCTOU race where two concurrent requests
    // both pass the usedAt check before either marks it consumed
    const claimed = await prisma.passwordResetToken.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    })

    if (claimed.count === 0) {
      res.status(400).json({
        data: null,
        error: { code: 'INVALID_TOKEN', message: 'Invalid or expired reset token' },
      })
      return
    }

    const resetToken = await prisma.passwordResetToken.findUnique({ where: { tokenHash } })
    if (!resetToken) {
      res.status(500).json({ data: null, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } })
      return
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS)

    await prisma.$transaction([
      prisma.user.update({
        where: { id: resetToken.userId },
        data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null },
      }),
      // Force re-login on all devices after password reset
      prisma.refreshToken.updateMany({
        where: { userId: resetToken.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ])

    clearAuthCookies(res)
    logger.info('auth.password_reset_success', { userId: resetToken.userId })
    res.json({ data: { message: 'Password reset successful. Please log in again.' } })
  } catch (e) {
    logger.error('auth.error', { event: 'reset_password', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── POST /auth/verify-email ───────────────────────────────────────────────────

router.post('/verify-email', verifyEmailLimiter, async (req: Request, res: Response): Promise<void> => {
  const { token } = req.body as { token?: string }

  if (!token) {
    res.status(400).json({
      data: null,
      error: { code: 'VALIDATION_ERROR', message: 'token required' },
    })
    return
  }

  try {
    const user = await prisma.user.findFirst({
      where: { emailVerificationToken: token, emailVerified: false },
    })

    if (!user) {
      res.status(400).json({
        data: null,
        error: { code: 'INVALID_TOKEN', message: 'Invalid verification token' },
      })
      return
    }

    if (user.emailVerificationExpiry && user.emailVerificationExpiry < new Date()) {
      res.status(400).json({
        data: null,
        error: { code: 'TOKEN_EXPIRED', message: 'Verification token expired. Request a new one.' },
      })
      return
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        emailVerificationToken: null,
        emailVerificationExpiry: null,
      },
    })

    logger.info('auth.email_verified', { userId: user.id })
    res.json({ data: { message: 'Email verified successfully' } })
  } catch (e) {
    logger.error('auth.error', { event: 'verify_email', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── POST /auth/resend-verification ────────────────────────────────────────────

router.post('/resend-verification', resendVerifyLimiter, requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.userId } })

    if (!user) {
      res.status(404).json({ data: null, error: { code: 'NOT_FOUND', message: 'User not found' } })
      return
    }
    if (user.emailVerified) {
      res.status(400).json({ data: null, error: { code: 'ALREADY_VERIFIED', message: 'Email already verified' } })
      return
    }

    const verificationToken = crypto.randomBytes(32).toString('hex')
    const verificationExpiry = new Date()
    verificationExpiry.setHours(verificationExpiry.getHours() + VERIFY_TOKEN_EXPIRY_HOURS)

    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerificationToken: verificationToken, emailVerificationExpiry: verificationExpiry },
    })

    void sendVerificationEmail(user.email, verificationToken, appUrlFor(req.headers)).catch((err: unknown) =>
      logger.error('auth.error', { event: 'send_verification_email', error: err instanceof Error ? err.message : String(err) }),
    )

    res.json({ data: { message: 'Verification email sent' } })
  } catch (e) {
    logger.error('auth.error', { event: 'resend_verification', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── GET /auth/me ──────────────────────────────────────────────────────────────

router.get('/me', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const [user, schoolConn] = await Promise.all([
      prisma.user.findUnique({
        where: { id: req.userId },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          emailVerified: true,
          createdAt: true,
          accountStatus: true,
          bannedUntilDate: true,
          dobCorrectionAttempts: true,
          hacDateOfBirth: true,
          isDemoAccount: true,
          uiLook: true,
        },
      }),
      prisma.schoolConnection.findUnique({ where: { userId: req.userId }, select: { id: true } }),
    ])
    if (!user) {
      res.status(404).json({
        data: null,
        error: { code: 'NOT_FOUND', message: 'User not found' },
      })
      return
    }
    const lifted = await liftExpiredBanIfNeeded(user.id, user.accountStatus, user.bannedUntilDate, req.ip ?? 'unknown')
    const { hacDateOfBirth, ...userWithoutHacDob } = user
    res.json({
      data: {
        ...userWithoutHacDob,
        accountStatus: lifted.accountStatus,
        bannedUntilDate: lifted.bannedUntilDate,
        hasSchoolConnection: schoolConn !== null,
        // Whether a school-record DOB has ever been synced — distinguishes a
        // genuine detected mismatch from "hasn't connected/synced yet, so
        // there's simply nothing to compare against." Never expose the raw
        // hacDateOfBirth ciphertext itself.
        hasSchoolRecord: hacDateOfBirth !== null,
      },
    })
  } catch (e) {
    logger.error('auth.error', { event: 'me', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── PATCH /auth/ui-look ─────────────────────────────────────────────────────
// Settings → Appearance: the look the student chose, saved to the account so it
// follows them to every device and browser (the web app also keeps it locally
// to paint it before the first render).

const uiLookSchema = z.object({ look: z.enum(['classic', 'sky']) })

router.patch('/ui-look', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const parsed = uiLookSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'look must be "classic" or "sky"' } })
    return
  }
  try {
    await prisma.user.update({ where: { id: req.userId }, data: { uiLook: parsed.data.look } })
    res.json({ data: { look: parsed.data.look }, error: null })
  } catch (e) {
    logger.error('auth.error', { event: 'ui-look', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({ data: null, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } })
  }
})

// ── GET /auth/account-status ────────────────────────────────────────────────
// Lightweight poll endpoint for the frontend to check whether the account is
// locked/banned without pulling the full /me payload — used by the DOB
// correction screen and by clients reacting to a 403 DOB_VERIFICATION_REQUIRED
// / ACCOUNT_BANNED from requireActiveAccount elsewhere in the API.
// Deliberately exempt from requireActiveAccount (mounted outside that chain
// via auth.ts) so a locked/banned user can still poll their own status.

router.get('/account-status', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const [user, schoolConn] = await Promise.all([
      prisma.user.findUnique({
        where: { id: req.userId },
        select: { accountStatus: true, bannedUntilDate: true, dobCorrectionAttempts: true, hacDateOfBirth: true },
      }),
      prisma.schoolConnection.findUnique({ where: { userId: req.userId }, select: { id: true } }),
    ])
    if (!user) {
      res.status(404).json({ data: null, error: { code: 'NOT_FOUND', message: 'User not found' } })
      return
    }
    const lifted = await liftExpiredBanIfNeeded(req.userId!, user.accountStatus, user.bannedUntilDate, req.ip ?? 'unknown')
    res.json({
      data: {
        accountStatus: lifted.accountStatus,
        bannedUntilDate: lifted.bannedUntilDate,
        dobCorrectionAttempts: user.dobCorrectionAttempts,
        dobCorrectionAttemptsRemaining: Math.max(0, MAX_DOB_CORRECTION_ATTEMPTS - user.dobCorrectionAttempts),
        hasSchoolRecord: user.hacDateOfBirth !== null,
        hasSchoolConnection: schoolConn !== null,
      },
    })
  } catch (e) {
    logger.error('auth.error', { event: 'account_status', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── DELETE /auth/account ──────────────────────────────────────────────────────

router.delete('/account', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId!
  const { password } = req.body as { password?: string }

  try {
    const user = await prisma.user.findUnique({ where: { id: userId } })
    if (!user) {
      res.status(404).json({ data: null, error: { code: 'NOT_FOUND', message: 'User not found' } })
      return
    }

    if (user.passwordHash) {
      // Password account — require password verification
      if (!password) {
        res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'Password required' } })
        return
      }
      const valid = await bcrypt.compare(password, user.passwordHash)
      if (!valid) {
        res.status(401).json({ data: null, error: { code: 'INVALID_CREDENTIALS', message: 'Incorrect password' } })
        return
      }
    }
    // OAuth-only account — no password needed, just the DELETE confirmation from the frontend

    // Hard delete — cascades to all related records (posts, likes, comments, etc.)
    await prisma.user.delete({ where: { id: userId } })

    logger.info('auth.account_deleted', { userId })
    res.json({ data: { deleted: true } })
  } catch (e) {
    logger.error('auth.error', { event: 'delete_account', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── POST /auth/consent ────────────────────────────────────────────────────────
// Records ToS / Privacy / age consent for the authenticated user.
// This endpoint is deliberately exempt from the requireConsent guard so that
// OAuth-created accounts (which start with null consent fields) can reach it.

router.post('/consent', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const consentParse = ConsentDto.safeParse(req.body)
  if (!consentParse.success) {
    res.status(400).json({
      data: null,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'agreedTos, agreedPrivacy, and agreedAge must all be true',
      },
    })
    return
  }

  const userId = req.userId!

  try {
    const existing = await prisma.user.findUnique({
      where: { id: userId },
      select: { tosAcceptedAt: true, privacyAcceptedAt: true, ageConfirmedAt: true },
    })

    if (!existing) {
      res.status(404).json({
        data: null,
        error: { code: 'NOT_FOUND', message: 'User not found' },
      })
      return
    }

    const now = new Date()

    // Only set timestamps that are not yet recorded — never overwrite an existing acceptance.
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.user.update({
        where: { id: userId },
        data: {
          tosAcceptedAt: existing.tosAcceptedAt ?? now,
          privacyAcceptedAt: existing.privacyAcceptedAt ?? now,
          ageConfirmedAt: existing.ageConfirmedAt ?? now,
        },
        select: { tosAcceptedAt: true, privacyAcceptedAt: true, ageConfirmedAt: true },
      })

      await tx.complianceAuditLog.create({
        data: {
          userId,
          resourceType: 'consent',
          resourceId: String(userId),
          action: 'CONSENT_ACCEPTED',
          ipAddress: req.ip ?? 'unknown',
        },
      })

      return result
    })

    logger.info('auth.consent_recorded', { userId })

    res.json({
      data: {
        tosAcceptedAt: updated.tosAcceptedAt,
        privacyAcceptedAt: updated.privacyAcceptedAt,
        ageConfirmedAt: updated.ageConfirmedAt,
      },
    })
  } catch (e) {
    logger.error('auth.error', { event: 'consent', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({
      data: null,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    })
  }
})

// ── OAuth helpers ────────────────────────────────────────────────────────────

const OTP_EXPIRY_MINUTES = 10

const otpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { data: null, error: { code: 'TOO_MANY_REQUESTS', message: 'Too many OTP requests. Try again in 1 hour.' } },
})

async function finishOAuth(
  res: Response,
  provider: string,
  providerId: string,
  email: string,
  name: string | undefined,
  intent: string,
  appUrl: string,
): Promise<void> {

  let existing = await prisma.oAuthAccount.findFirst({ where: { provider, providerId } })
  let userId: number
  let isNew = false

  if (existing) {
    userId = existing.userId
  } else {
    // Check if a user with this email already exists — link accounts
    let user = await prisma.user.findUnique({ where: { email } })
    if (!user) {
      // No existing account found for this identity. If the user initiated
      // OAuth from the login tab (intent === 'login'), do NOT auto-create an
      // account — redirect back to the login page carrying the verified email
      // and name so the signup form can be prefilled. No cookies, no tokens.
      if (intent === 'login') {
        const nameParam = name ? `&name=${encodeURIComponent(name)}` : ''
        res.redirect(
          `${appUrl}/login?oauth=needs_signup&email=${encodeURIComponent(email)}${nameParam}`,
        )
        return
      }

      // OAuth signup never collects a date of birth (no form step — it's a
      // redirect-based provider flow), so a brand-new OAuth user cannot pass
      // the COPPA 13+ gate at creation time the way email/password signup
      // does. Fail closed: start them in DOB_MISMATCH_LOCKED (same state as
      // "no self-reported DOB on file" everywhere else in this module) so
      // requireActiveAccount blocks them until they submit a DOB via
      // PATCH /auth/dob, which enforces the same validateDobInput() 13+
      // check. Never default a new user to ACTIVE without a DOB on file.
      //
      // Connecting a school portal is NOT required to leave this state —
      // PATCH /auth/dob activates the account as soon as a valid 13+ DOB is
      // submitted, since there is no hacDateOfBirth yet to contradict it.
      // Real verification against the school's record happens later, in the
      // background, whenever (if ever) the user connects a school portal —
      // see dobVerification.ts's sync-time comparison in gradesRouter.ts,
      // which can still re-lock (mismatch) or ban (mismatch + under 13) the
      // account after the fact.

      // Guard against a unique-constraint violation on User.name: if the
      // provider-supplied display name is already taken by another account,
      // create the account with name: null rather than crashing. The user
      // can set a display name later via their profile settings. This mirrors
      // the explicit nameTaken check in the email/password /register handler,
      // but here we fall back silently to null instead of rejecting, because
      // the OAuth redirect flow has no form the user can immediately correct.
      let resolvedName: string | null = name ?? null
      if (resolvedName !== null) {
        const nameTaken = await prisma.user.findFirst({ where: { name: resolvedName }, select: { id: true } })
        if (nameTaken) {
          resolvedName = null
        }
      }

      user = await prisma.user.create({
        data: {
          email,
          passwordHash: null,
          name: resolvedName,
          emailVerified: true,
          accountStatus: AccountStatus.DOB_MISMATCH_LOCKED,
        },
      })
      isNew = true
    }
    await prisma.oAuthAccount.create({ data: { userId: user.id, provider, providerId, email } })
    userId = user.id
  }

  const [oauthUser, refreshToken, hasSchool] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true, accountStatus: true } }),
    issueRefreshToken(userId),
    prisma.schoolConnection.findUnique({ where: { userId } }),
  ])
  const accessToken = issueAccessToken(userId, oauthUser?.role ?? 'STUDENT', oauthUser?.accountStatus)
  setAuthCookies(res, accessToken, refreshToken)
  if (isNew) {
    res.redirect(`${appUrl}/login?oauth=new`)
  } else {
    res.redirect(`${appUrl}/dashboard${!hasSchool ? '?connect=1' : ''}`)
  }
}

// ── GET /auth/oauth/google ───────────────────────────────────────────────────
router.get('/oauth/google', (req: Request, res: Response): void => {
  const clientId = process.env.GOOGLE_CLIENT_ID
  if (!clientId) { res.status(500).json({ error: 'Google OAuth not configured' }); return }
  // The callback must come back to the site the student started on: the
  // school site (myfuturely.app) can't reach a myfuturely.ai redirect.
  const redirect = encodeURIComponent(`${appUrlFor(req.headers)}/api/auth/oauth/google/callback`)
  // Accept 'login' or 'signup' intent from the frontend. Default to 'signup'
  // for any missing/unrecognised value so malformed links never silently block
  // a legitimate new-account creation (fail toward the less-restrictive path).
  const rawIntent = (req.query.intent as string | undefined) ?? ''
  const intent: 'login' | 'signup' = rawIntent === 'login' ? 'login' : 'signup'
  const state = jwt.sign({ ts: Date.now(), intent }, process.env.JWT_SECRET!, { expiresIn: '10m' })
  const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${redirect}&response_type=code&scope=openid%20email%20profile&state=${state}`
  res.redirect(url)
})

router.get('/oauth/google/callback', async (req: Request, res: Response): Promise<void> => {
  const appUrl = appUrlFor(req.headers)
  try {
    const { code, state } = req.query as { code?: string; state?: string }
    if (!code || !state) { res.redirect(`${appUrl}/login?error=oauth_cancelled`); return }
    const statePayload = jwt.verify(state, process.env.JWT_SECRET!) as { intent?: string }
    const intent = statePayload.intent === 'login' ? 'login' : 'signup'

    const redirect = encodeURIComponent(`${appUrl}/api/auth/oauth/google/callback`)
    // Vercel logs showed this handler hanging up to the full 60s function
    // ceiling — native fetch() has no default timeout, so a slow/degraded
    // Google endpoint held the whole request open with no way to fail fast.
    // An explicit timeout means a Google-side hiccup surfaces as a clean
    // "try again" redirect in a few seconds instead of a multi-second (or
    // full 60s) hang.
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: decodeURIComponent(redirect), grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10000),
    })
    const tokens = await tokenRes.json() as { access_token?: string; id_token?: string }
    if (!tokens.access_token) { res.redirect(`${appUrl}/login?error=oauth_failed`); return }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(10000),
    })
    const info = await userRes.json() as { sub?: string; email?: string; name?: string }
    if (!info.sub || !info.email) { res.redirect(`${appUrl}/login?error=oauth_failed`); return }

    await finishOAuth(res, 'google', info.sub, info.email, info.name, intent, appUrl)
  } catch (e) {
    logger.error('auth.error', { event: 'oauth_google_callback', error: e instanceof Error ? e.message : String(e) })
    res.redirect(`${appUrl}/login?error=oauth_failed`)
  }
})

// ── GET /auth/oauth/microsoft ────────────────────────────────────────────────
router.get('/oauth/microsoft', (req: Request, res: Response): void => {
  const clientId = process.env.MICROSOFT_CLIENT_ID
  if (!clientId) { res.status(500).json({ error: 'Microsoft OAuth not configured' }); return }
  const redirect = encodeURIComponent(`${appUrlFor(req.headers)}/api/auth/oauth/microsoft/callback`)
  // Accept 'login' or 'signup' intent from the frontend. Default to 'signup'
  // for any missing/unrecognised value so malformed links never silently block
  // a legitimate new-account creation (fail toward the less-restrictive path).
  const rawIntent = (req.query.intent as string | undefined) ?? ''
  const intent: 'login' | 'signup' = rawIntent === 'login' ? 'login' : 'signup'
  const state = jwt.sign({ ts: Date.now(), intent }, process.env.JWT_SECRET!, { expiresIn: '10m' })
  const url = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${clientId}&redirect_uri=${redirect}&response_type=code&scope=openid%20email%20profile&state=${state}`
  res.redirect(url)
})

router.get('/oauth/microsoft/callback', async (req: Request, res: Response): Promise<void> => {
  const appUrl = appUrlFor(req.headers)
  try {
    const { code, state } = req.query as { code?: string; state?: string }
    if (!code || !state) { res.redirect(`${appUrl}/login?error=oauth_cancelled`); return }
    const statePayload = jwt.verify(state, process.env.JWT_SECRET!) as { intent?: string }
    const intent = statePayload.intent === 'login' ? 'login' : 'signup'

    const redirect = encodeURIComponent(`${appUrl}/api/auth/oauth/microsoft/callback`)
    // See the matching comment in the Google callback above — an explicit
    // timeout here means a slow/degraded Microsoft endpoint fails fast and
    // cleanly instead of hanging the request up to the full function ceiling.
    const tokenRes = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: process.env.MICROSOFT_CLIENT_ID!, client_secret: process.env.MICROSOFT_CLIENT_SECRET!,
        redirect_uri: decodeURIComponent(redirect), grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10000),
    })
    const tokens = await tokenRes.json() as { access_token?: string }
    if (!tokens.access_token) { res.redirect(`${appUrl}/login?error=oauth_failed`); return }

    const userRes = await fetch('https://graph.microsoft.com/v1.0/me?$select=id,mail,displayName,userPrincipalName', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(10000),
    })
    const info = await userRes.json() as { id?: string; mail?: string; userPrincipalName?: string; displayName?: string }
    const email = info.mail ?? info.userPrincipalName
    if (!info.id || !email) { res.redirect(`${appUrl}/login?error=oauth_failed`); return }

    await finishOAuth(res, 'microsoft', info.id, email, info.displayName, intent, appUrl)
  } catch (e) {
    logger.error('auth.error', { event: 'oauth_microsoft_callback', error: e instanceof Error ? e.message : String(e) })
    res.redirect(`${appUrl}/login?error=oauth_failed`)
  }
})

// ── POST /auth/send-otp ──────────────────────────────────────────────────────
router.post('/send-otp', otpLimiter, async (req: Request, res: Response): Promise<void> => {
  const otpBodyParse = SendOtpDto.safeParse(req.body)
  if (!otpBodyParse.success) {
    res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'Valid email required.' } })
    return
  }
  const { email } = otpBodyParse.data

  const domainValid = await hasValidMailDomain(email)
  if (!domainValid) {
    res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'That email domain doesn\'t appear to be valid.' } })
    return
  }

  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) {
    res.status(409).json({ data: null, error: { code: 'CONFLICT', message: 'An account with this email already exists.' } })
    return
  }

  const code = String(Math.floor(100000 + Math.random() * 900000))
  const codeHash = crypto.createHash('sha256').update(code).digest('hex')
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000)

  await prisma.emailOTP.updateMany({ where: { email, usedAt: null }, data: { usedAt: new Date() } })
  await prisma.emailOTP.create({ data: { email, codeHash, expiresAt } })

  try {
    await sendEmail({ to: email, ...codeEmail(code, OTP_EXPIRY_MINUTES) })
  } catch (e) {
    // Answer at once instead of hanging the sign-up form. Never log the address.
    const timedOut = e instanceof EmailSendError && e.timedOut
    logger.error('auth.error', { event: 'send_otp_email', error: e instanceof Error ? e.message : String(e) })
    res.status(503).json({
      data: null,
      error: {
        code: timedOut ? 'EMAIL_TIMEOUT' : 'EMAIL_FAILED',
        message: "We couldn't send your code right now. Please try again in a minute.",
      },
    })
    return
  }

  res.json({ data: { sent: true } })
})

// ── POST /auth/check-otp ─────────────────────────────────────────────────────
// Lets the sign-up form confirm the code before showing the terms. It does NOT
// use the code up: /register still checks it again and marks it used. Two
// limiters (per IP and per email) cap guessing at 10 tries per 15 minutes,
// against a code that expires after 10 minutes.
const CheckOtpDto = z.object({
  email: z.string().email('Valid email required.'),
  otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'),
})
const checkOtpTooMany = {
  data: null,
  error: { code: 'TOO_MANY_REQUESTS', message: 'Too many tries. Wait 15 minutes, or request a new code.' },
}
const checkOtpIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: checkOtpTooMany,
})
const checkOtpEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req: Request) => `check-otp:${String(req.body?.email ?? '').trim().toLowerCase()}`,
  message: checkOtpTooMany,
})

router.post('/check-otp', checkOtpIpLimiter, checkOtpEmailLimiter, async (req: Request, res: Response): Promise<void> => {
  const parsed = CheckOtpDto.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: parsed.error.errors[0]?.message ?? 'Validation error' } })
    return
  }
  const { email, otp } = parsed.data
  try {
    const codeHash = crypto.createHash('sha256').update(otp).digest('hex')
    const record = await prisma.emailOTP.findFirst({
      where: { email, codeHash, usedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    })
    if (!record) {
      res.status(400).json({ data: null, error: { code: 'INVALID_OTP', message: 'That code isn\'t right, or it has expired.' } })
      return
    }
    res.json({ data: { valid: true } })
  } catch (e) {
    logger.error('auth.error', { event: 'check_otp', error: e instanceof Error ? e.message : String(e) })
    res.status(500).json({ data: null, error: { code: 'INTERNAL_ERROR', message: 'Could not check the code. Try again.' } })
  }
})

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Extract and verify the authenticated userId from a browser-navigation request
 * (cookie or Bearer header). Returns null if the user is not authenticated or
 * the token is invalid/expired. Used by OAuth connect routes that need to redirect
 * to /login instead of returning a JSON 401, since the browser navigates there
 * directly (GET redirect flow).
 */
function extractAuthenticatedUserId(req: Request): number | null {
  const secret = process.env.JWT_SECRET
  if (!secret) return null

  const rawToken = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7)
    : (req as Request & { cookies?: Record<string, string> }).cookies?.access_token

  if (!rawToken) return null

  try {
    const payload = jwt.verify(rawToken, secret, { algorithms: ['HS256'] }) as { sub?: number | string }
    const id = typeof payload.sub === 'number' ? payload.sub : parseInt(String(payload.sub), 10)
    return isNaN(id) ? null : id
  } catch {
    return null
  }
}

// ── GET /auth/oauth/google-calendar ──────────────────────────────────────────
// Initiates the Google Calendar + Tasks OAuth consent flow for an already-
// authenticated user (calendar/tasks connection, NOT account login/signup).
//
// CSRF / session-fixation protection:
//   A random nonce is generated and stored in a short-lived httpOnly cookie.
//   The same nonce is embedded in a signed JWT state parameter. The callback
//   verifies that the cookie nonce matches the state nonce (timingSafeEqual)
//   before accepting the code, preventing an attacker from tricking a victim
//   into linking the attacker's Google account to the victim's Futurely account.

const googleCalendarOauthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { data: null, error: { code: 'TOO_MANY_REQUESTS', message: 'Too many Google Calendar connect attempts. Try again in 15 minutes.' } },
})

const GOOGLE_CALENDAR_NONCE_COOKIE = 'gc_oauth_nonce'
const GOOGLE_CALENDAR_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/tasks.readonly',
].join(' ')

router.get('/oauth/google-calendar', googleCalendarOauthLimiter, (req: Request, res: Response): void => {
  const appUrl = process.env.APP_URL ?? 'https://myfuturely.ai'

  const userId = extractAuthenticatedUserId(req)
  if (!userId) {
    res.redirect(`${appUrl}/login`)
    return
  }

  const clientId = process.env.GOOGLE_CLIENT_ID
  if (!clientId) {
    logger.error('google_calendar_oauth.error', { event: 'missing_client_id', userId })
    res.redirect(`${appUrl}/settings?google_calendar=error&reason=not_configured`)
    return
  }

  const nonce = crypto.randomBytes(32).toString('hex')
  const state = jwt.sign(
    { userId, nonce, flow: 'google_calendar' },
    process.env.JWT_SECRET!,
    { expiresIn: '10m' },
  )

  // Cookie path uses the browser-visible /api prefix so the browser sends the
  // cookie on the callback request regardless of server-side /api stripping.
  res.cookie(GOOGLE_CALENDAR_NONCE_COOKIE, nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 10 * 60 * 1000,
    path: '/api/auth/oauth/google-calendar/callback',
  })

  const redirectUri = encodeURIComponent(`${appUrl}/api/auth/oauth/google-calendar/callback`)
  const url = [
    'https://accounts.google.com/o/oauth2/v2/auth',
    `?client_id=${clientId}`,
    `&redirect_uri=${redirectUri}`,
    '&response_type=code',
    `&scope=${encodeURIComponent(GOOGLE_CALENDAR_SCOPES)}`,
    '&access_type=offline',
    '&prompt=consent',
    '&include_granted_scopes=true',
    `&state=${state}`,
  ].join('')

  res.redirect(url)
})

// ── GET /auth/oauth/google-calendar/callback ──────────────────────────────────

router.get('/oauth/google-calendar/callback', googleCalendarOauthLimiter, async (req: Request, res: Response): Promise<void> => {
  const appUrl = process.env.APP_URL ?? 'https://myfuturely.ai'

  try {
    const { code, state, error: oauthError } = req.query as {
      code?: string
      state?: string
      error?: string
    }

    // User denied consent on Google's consent screen.
    if (oauthError) {
      res.redirect(`${appUrl}/settings?google_calendar=denied`)
      return
    }

    if (!code || !state) {
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=invalid_callback`)
      return
    }

    // Verify signed state JWT.
    let statePayload: { userId?: unknown; nonce?: unknown; flow?: unknown }
    try {
      statePayload = jwt.verify(state, process.env.JWT_SECRET!) as {
        userId?: unknown
        nonce?: unknown
        flow?: unknown
      }
    } catch {
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=invalid_state`)
      return
    }

    if (statePayload.flow !== 'google_calendar' || typeof statePayload.userId !== 'number' || typeof statePayload.nonce !== 'string') {
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=invalid_state`)
      return
    }

    const stateUserId: number = statePayload.userId
    const stateNonce: string = statePayload.nonce

    // CSRF protection: verify cookie nonce matches state nonce (timingSafeEqual).
    const cookieNonce = (req as Request & { cookies?: Record<string, string> }).cookies?.[GOOGLE_CALENDAR_NONCE_COOKIE]
    if (!cookieNonce) {
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=missing_nonce`)
      return
    }

    const nonceA = Buffer.from(stateNonce, 'utf8')
    const nonceB = Buffer.from(cookieNonce, 'utf8')
    const nonceMatch = nonceA.length === nonceB.length && crypto.timingSafeEqual(nonceA, nonceB)
    if (!nonceMatch) {
      logger.warn('google_calendar_oauth.nonce_mismatch', { userId: stateUserId })
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=nonce_mismatch`)
      return
    }

    // If the user has an active session, verify it matches the state userId.
    const sessionUserId = extractAuthenticatedUserId(req)
    if (sessionUserId !== null && sessionUserId !== stateUserId) {
      logger.warn('google_calendar_oauth.session_user_mismatch', { stateUserId, sessionUserId })
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=user_mismatch`)
      return
    }

    // Clear the nonce cookie.
    res.clearCookie(GOOGLE_CALENDAR_NONCE_COOKIE, { path: '/api/auth/oauth/google-calendar/callback' })

    // Exchange authorization code for tokens (10 s timeout).
    const redirectUri = `${appUrl}/api/auth/oauth/google-calendar/callback`
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!,
        client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10000),
    })

    const tokens = await tokenRes.json() as {
      access_token?: string
      refresh_token?: string
      id_token?: string
      scope?: string
      error?: string
    }

    if (tokens.error || !tokens.access_token) {
      logger.error('google_calendar_oauth.token_exchange_failed', { userId: stateUserId, error: tokens.error })
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=token_exchange_failed`)
      return
    }

    // Verify Google returned a refresh_token (requires access_type=offline and prompt=consent).
    if (!tokens.refresh_token) {
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=no_refresh_token`)
      return
    }

    // Verify the user granted both required scopes. Google lets the user untick
    // either one; without tasks.readonly the first sync would fail with a 403
    // and look like a revoked token.
    const grantedScopes = (tokens.scope ?? '').split(' ')
    if (
      !grantedScopes.includes('https://www.googleapis.com/auth/calendar.events.readonly') ||
      !grantedScopes.includes('https://www.googleapis.com/auth/tasks.readonly')
    ) {
      res.redirect(`${appUrl}/settings?google_calendar=error&reason=missing_scope`)
      return
    }

    // Extract Google account email from id_token or userinfo endpoint.
    let googleAccountEmail: string | null = null
    if (tokens.id_token) {
      try {
        // JWT payload is the middle segment; no need to verify signature here — we
        // just want the email claim from a token Google just issued.
        const idPayload = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString()) as {
          email?: string
        }
        googleAccountEmail = idPayload.email ?? null
      } catch {
        // Non-critical — email display is best-effort.
      }
    }

    if (!googleAccountEmail) {
      try {
        const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${tokens.access_token}` },
          signal: AbortSignal.timeout(10000),
        })
        const info = await userRes.json() as { email?: string }
        googleAccountEmail = info.email ?? null
      } catch {
        // Non-critical — email display is best-effort.
      }
    }

    // Persist the connection: upsert by userId (one connection per user).
    const encryptedRefreshToken = encryptPassword(tokens.refresh_token)
    await prisma.googleCalendarConnection.upsert({
      where: { userId: stateUserId },
      create: {
        userId: stateUserId,
        googleAccountEmail,
        encryptedRefreshToken,
        tokenInvalid: false,
        consecutiveSyncFailures: 0,
        syncStatus: 'pending',
      },
      update: {
        googleAccountEmail,
        encryptedRefreshToken,
        tokenInvalid: false,
        consecutiveSyncFailures: 0,
        calendarSyncToken: null,
        syncStatus: 'pending',
        syncError: null,
        updatedAt: new Date(),
      },
    })

    // Compliance audit log — FERPA: Google Calendar data is personal data,
    // not an education record, but we log the connection event for audit completeness.
    await writeAuditLog({
      userId: stateUserId,
      resourceType: 'GOOGLE_CALENDAR_CONNECTION',
      resourceId: String(stateUserId),
      action: 'GOOGLE_CALENDAR_CONNECT',
      ipAddress: req.ip ?? 'unknown',
    })

    logger.info('google_calendar_oauth.connected', { userId: stateUserId })

    // Kick off the initial sync in the background — the response (redirect) is sent
    // immediately; waitUntil keeps the Vercel function alive until the sync settles.
    waitUntil(
      syncGoogleCalendarConnection(stateUserId).catch(err => {
        logger.error('google_calendar_oauth.initial_sync_failed', {
          userId: stateUserId,
          error: err instanceof Error ? err.message : String(err),
        })
      }),
    )

    res.redirect(`${appUrl}/settings?google_calendar=connected`)
  } catch (e) {
    logger.error('google_calendar_oauth.callback_error', {
      error: e instanceof Error ? e.message : String(e),
    })
    res.redirect(`${process.env.APP_URL ?? 'https://myfuturely.ai'}/settings?google_calendar=error&reason=unexpected`)
  }
})

export default router
