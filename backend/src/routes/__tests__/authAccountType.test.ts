/**
 * Student vs parent accounts at sign-in and sign-up.
 *
 * Bugs these guard against:
 *  1. Google sign-in sent every account to /dashboard (the student app), so a
 *     parent signing in with Google landed in what looked like a new student
 *     account.
 *  2. Google sign-up never set a role, so "sign up as a parent" with Google
 *     made a STUDENT account.
 *  3. The Student / Parent switch was ignored at login.
 *  4. Emails were matched case-sensitively, so a password account saved with
 *     capitals and Google's lowercase address became two accounts.
 *  5. Microsoft sign-in matched accounts by an email Microsoft hadn't
 *     verified, so anyone could open an account by typing its email into
 *     their Microsoft profile.
 *  6. Forgot-password said "No account found", telling anyone which emails
 *     have accounts.
 *
 * The auth router is mounted on its own; Prisma, email and Google are mocked.
 */

jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))

jest.mock('../../lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    oAuthAccount: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    refreshToken: { create: jest.fn() },
    passwordResetToken: { updateMany: jest.fn(), create: jest.fn() },
    schoolConnection: { findUnique: jest.fn() },
    $queryRaw: jest.fn(),
  },
}))

jest.mock('../../lib/email', () => ({ sendEmail: jest.fn() }))

// forgot-password checks the domain has a mail server; keep tests off the network.
jest.mock('dns', () => {
  const actual = jest.requireActual('dns')
  return { ...actual, promises: { ...actual.promises, resolveMx: jest.fn().mockResolvedValue([{ exchange: 'mx.example.com', priority: 10 }]) } }
})

jest.mock('../../integrations/google-calendar/googleCalendarSync', () => ({
  syncGoogleCalendarConnection: jest.fn(),
}))

import express from 'express'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { AccountStatus } from '@prisma/client'
import { waitUntil } from '@vercel/functions'
import authRouter from '../auth'
import { prisma } from '../../lib/prisma'
import { sendEmail } from '../../lib/email'

const JWT_SECRET = 'test-secret-for-auth-account-type'
const APP_URL = 'https://myfuturely.ai'

const db = prisma as unknown as {
  user: { findUnique: jest.Mock; findFirst: jest.Mock; create: jest.Mock; update: jest.Mock }
  oAuthAccount: { findFirst: jest.Mock; create: jest.Mock }
  refreshToken: { create: jest.Mock }
  passwordResetToken: { updateMany: jest.Mock; create: jest.Mock }
  schoolConnection: { findUnique: jest.Mock }
  $queryRaw: jest.Mock
}

function makeApp() {
  const app = express()
  app.use(express.json())
  app.use(cookieParser())
  app.use('/auth', authRouter)
  return app
}

const PASSWORD = 'correct-horse-battery'
const passwordHash = bcrypt.hashSync(PASSWORD, 4)

function account(overrides: Partial<{ id: number; email: string; role: string; passwordHash: string | null; accountStatus: AccountStatus }> = {}) {
  return {
    id: 7,
    email: 'parent@example.com',
    name: 'Pat Parent',
    role: 'PARENT',
    passwordHash,
    emailVerified: true,
    accountStatus: AccountStatus.ACTIVE,
    failedLoginAttempts: 0,
    lockedUntil: null,
    ...overrides,
  }
}

// Users keyed by the exact email stored in the database.
function seedUsers(users: ReturnType<typeof account>[]) {
  db.user.findUnique.mockImplementation(async ({ where }: { where: { email?: string; id?: number } }) => {
    if (where.email !== undefined) return users.find(u => u.email === where.email) ?? null
    if (where.id !== undefined) return users.find(u => u.id === where.id) ?? null
    return null
  })
  // Mirrors the SQL in findUserByEmail: lower(email) = $normalized, exact lowercase first, then lowest id.
  db.$queryRaw.mockImplementation(async (_strings: TemplateStringsArray, normalized: string) => {
    const matches = users
      .filter(u => u.email.toLowerCase() === normalized)
      .sort((a, b) => Number(b.email === normalized) - Number(a.email === normalized) || a.id - b.id)
    return matches.slice(0, 1).map(u => ({ id: u.id }))
  })
}

// Google's token and userinfo endpoints.
function mockGoogle(info: { sub: string; email: string; name?: string; email_verified?: boolean }) {
  global.fetch = jest.fn(async (url: string | URL | Request) => {
    const href = String(url)
    if (href.startsWith('https://oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'google-access-token' }))
    }
    if (href.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) {
      return new Response(JSON.stringify({ email_verified: true, ...info }))
    }
    throw new Error(`unexpected fetch ${href}`)
  }) as unknown as typeof fetch
}

// Microsoft's token endpoint (with an ID token carrying `claims`) and Graph /me.
const CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad'
function mockMicrosoft(graphId: string, claims: Record<string, unknown> | null) {
  const idToken = claims
    ? ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.')
    : undefined
  global.fetch = jest.fn(async (url: string | URL | Request) => {
    const href = String(url)
    if (href.startsWith('https://login.microsoftonline.com/common/oauth2/v2.0/token')) {
      return new Response(JSON.stringify({ access_token: 'ms-access-token', ...(idToken ? { id_token: idToken } : {}) }))
    }
    if (href.startsWith('https://graph.microsoft.com/v1.0/me')) {
      // A tenant can put any address in mail; it must not be trusted.
      return new Response(JSON.stringify({ id: graphId, displayName: 'MS User', mail: 'parent@example.com' }))
    }
    throw new Error(`unexpected fetch ${href}`)
  }) as unknown as typeof fetch
}

function oauthState(intent: 'login' | 'signup', accountType: 'STUDENT' | 'PARENT' | null) {
  return jwt.sign({ ts: Date.now(), intent, accountType }, JWT_SECRET, { expiresIn: '10m' })
}

function setCookies(res: request.Response): string[] {
  const raw = res.headers['set-cookie'] as unknown
  return Array.isArray(raw) ? raw : raw ? [String(raw)] : []
}

const realFetch = global.fetch

beforeAll(() => {
  process.env.JWT_SECRET = JWT_SECRET
  process.env.GOOGLE_CLIENT_ID = 'google-client-id'
  process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret'
  process.env.MICROSOFT_CLIENT_ID = 'ms-client-id'
  process.env.MICROSOFT_CLIENT_SECRET = 'ms-client-secret'
})

afterAll(() => {
  global.fetch = realFetch
})

beforeEach(() => {
  jest.clearAllMocks()
  db.user.update.mockResolvedValue({})
  db.refreshToken.create.mockResolvedValue({})
  db.oAuthAccount.findFirst.mockResolvedValue(null)
  db.oAuthAccount.create.mockResolvedValue({})
  db.schoolConnection.findUnique.mockResolvedValue(null)
  db.passwordResetToken.updateMany.mockResolvedValue({ count: 0 })
  db.passwordResetToken.create.mockResolvedValue({})
  seedUsers([])
})

// ── Password login ────────────────────────────────────────────────────────────

describe('POST /auth/login — Student / Parent switch', () => {
  it('refuses a parent account signed in as Student, and signs nothing in', async () => {
    seedUsers([account()])
    const res = await request(makeApp()).post('/auth/login')
      .send({ email: 'parent@example.com', password: PASSWORD, accountType: 'student' })

    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('WRONG_ACCOUNT_TYPE')
    expect(res.body.error.message).toMatch(/parent account/)
    expect(setCookies(res)).toHaveLength(0)
    expect(db.refreshToken.create).not.toHaveBeenCalled()
  })

  it('refuses a student account signed in as Parent', async () => {
    seedUsers([account({ email: 'kid@example.com', role: 'STUDENT' })])
    const res = await request(makeApp()).post('/auth/login')
      .send({ email: 'kid@example.com', password: PASSWORD, accountType: 'parent' })

    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('WRONG_ACCOUNT_TYPE')
    expect(res.body.error.message).toMatch(/student account/)
  })

  it('signs a parent in as Parent', async () => {
    seedUsers([account()])
    const res = await request(makeApp()).post('/auth/login')
      .send({ email: 'parent@example.com', password: PASSWORD, accountType: 'parent' })

    expect(res.status).toBe(200)
    expect(res.body.data.user.role).toBe('PARENT')
  })

  it('does not reveal the account type to someone with the wrong password', async () => {
    seedUsers([account()])
    const res = await request(makeApp()).post('/auth/login')
      .send({ email: 'parent@example.com', password: 'wrong-password', accountType: 'student' })

    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS')
  })

  it('does not check clients that send no account type (mobile)', async () => {
    seedUsers([account()])
    const res = await request(makeApp()).post('/auth/login')
      .send({ email: 'parent@example.com', password: PASSWORD })

    expect(res.status).toBe(200)
  })

  it('lets teachers sign in from either side', async () => {
    seedUsers([account({ email: 'teacher@example.com', role: 'TEACHER' })])
    const res = await request(makeApp()).post('/auth/login')
      .send({ email: 'teacher@example.com', password: PASSWORD, accountType: 'student' })

    expect(res.status).toBe(200)
  })

  it('finds the account whatever case the email is typed in', async () => {
    seedUsers([account({ email: 'parent@example.com' })])
    const res = await request(makeApp()).post('/auth/login')
      .send({ email: '  Parent@Example.COM ', password: PASSWORD, accountType: 'parent' })

    expect(res.status).toBe(200)
    expect(res.body.data.user.id).toBe(7)
  })
})

// ── Google ────────────────────────────────────────────────────────────────────

describe('GET /auth/oauth/google — start', () => {
  it('signs the chosen account type into the state', async () => {
    const res = await request(makeApp()).get('/auth/oauth/google?intent=signup&role=parent')
    expect(res.status).toBe(302)
    const state = new URL(res.headers.location).searchParams.get('state')!
    const payload = jwt.verify(state, JWT_SECRET) as { intent: string; accountType: string | null }
    expect(payload).toMatchObject({ intent: 'signup', accountType: 'PARENT' })
  })

  it('leaves the account type empty when none was chosen', async () => {
    const res = await request(makeApp()).get('/auth/oauth/google?intent=login')
    const state = new URL(res.headers.location).searchParams.get('state')!
    expect((jwt.verify(state, JWT_SECRET) as { accountType: unknown }).accountType).toBeNull()
  })
})

describe('GET /auth/oauth/google/callback', () => {
  const callback = (state: string) =>
    request(makeApp()).get(`/auth/oauth/google/callback?code=abc&state=${encodeURIComponent(state)}`)

  it('makes a PARENT account when a parent signs up with Google', async () => {
    mockGoogle({ sub: 'g-1', email: 'newparent@gmail.com', name: 'New Parent' })
    db.user.findFirst.mockResolvedValue(null) // display name free
    db.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 41, ...data }))

    const res = await callback(oauthState('signup', 'PARENT'))

    expect(db.user.create).toHaveBeenCalledTimes(1)
    const { data } = db.user.create.mock.calls[0][0]
    expect(data.role).toBe('PARENT')
    expect(data.accountStatus).toBe(AccountStatus.ACTIVE)
    expect(data.oauthAccounts).toEqual({ create: { provider: 'google', providerId: 'g-1', email: 'newparent@gmail.com' } })
    expect(res.headers.location).toBe(`${APP_URL}/login?oauth=new`)
  })

  it('still makes a locked STUDENT account (DOB needed) when a student signs up with Google', async () => {
    mockGoogle({ sub: 'g-2', email: 'kid@gmail.com' })
    db.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 42, ...data }))

    await callback(oauthState('signup', 'STUDENT'))

    const { data } = db.user.create.mock.calls[0][0]
    expect(data.role).toBe('STUDENT')
    expect(data.accountStatus).toBe(AccountStatus.DOB_MISMATCH_LOCKED)
  })

  it('opens the existing parent account (saved with capitals) and sends it to the parent area', async () => {
    seedUsers([account({ id: 7, email: 'Pat.Parent@Gmail.com', role: 'PARENT' })])
    mockGoogle({ sub: 'g-3', email: 'pat.parent@gmail.com' })

    const res = await callback(oauthState('login', 'PARENT'))

    expect(db.user.create).not.toHaveBeenCalled()
    expect(db.oAuthAccount.create).toHaveBeenCalledWith({
      data: { userId: 7, provider: 'google', providerId: 'g-3', email: 'pat.parent@gmail.com' },
    })
    expect(res.headers.location).toBe(`${APP_URL}/parent/dashboard`)
    expect(setCookies(res).some(c => c.startsWith('access_token='))).toBe(true)
  })

  it('sends a parent already linked to Google to the parent area, not the student app', async () => {
    seedUsers([account({ id: 7, email: 'parent@example.com', role: 'PARENT' })])
    db.oAuthAccount.findFirst.mockResolvedValue({ userId: 7, provider: 'google', providerId: 'g-4' })
    mockGoogle({ sub: 'g-4', email: 'parent@example.com' })

    const res = await callback(oauthState('login', null))

    expect(res.headers.location).toBe(`${APP_URL}/parent/dashboard`)
  })

  it('refuses a parent account when Student was chosen, without linking or signing in', async () => {
    seedUsers([account({ id: 7, email: 'parent@example.com', role: 'PARENT' })])
    mockGoogle({ sub: 'g-5', email: 'parent@example.com' })

    const res = await callback(oauthState('login', 'STUDENT'))

    expect(res.headers.location).toBe(`${APP_URL}/login?oauth=wrong_type&type=parent`)
    expect(db.oAuthAccount.create).not.toHaveBeenCalled()
    expect(db.user.create).not.toHaveBeenCalled()
    expect(setCookies(res).some(c => c.startsWith('access_token='))).toBe(false)
  })

  it('refuses a student account on Parent sign-up instead of opening it', async () => {
    seedUsers([account({ id: 8, email: 'kid@gmail.com', role: 'STUDENT' })])
    mockGoogle({ sub: 'g-6', email: 'kid@gmail.com' })

    const res = await callback(oauthState('signup', 'PARENT'))

    expect(res.headers.location).toBe(`${APP_URL}/login?oauth=wrong_type&type=student`)
    expect(db.user.create).not.toHaveBeenCalled()
  })

  it('sends a parent with no account to parent sign-up', async () => {
    mockGoogle({ sub: 'g-7', email: 'nobody@gmail.com', name: 'No Body' })

    const res = await callback(oauthState('login', 'PARENT'))

    const location = new URL(res.headers.location)
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('oauth')).toBe('needs_signup')
    expect(location.searchParams.get('type')).toBe('parent')
    expect(db.user.create).not.toHaveBeenCalled()
  })

  it('refuses an address Google has not verified', async () => {
    seedUsers([account({ email: 'parent@example.com' })])
    mockGoogle({ sub: 'g-8', email: 'parent@example.com', email_verified: false })

    const res = await callback(oauthState('login', 'PARENT'))

    expect(res.headers.location).toBe(`${APP_URL}/login?error=oauth_email_unverified`)
    expect(db.oAuthAccount.create).not.toHaveBeenCalled()
    expect(setCookies(res).some(c => c.startsWith('access_token='))).toBe(false)
  })
})

// ── Microsoft ─────────────────────────────────────────────────────────────────

describe('GET /auth/oauth/microsoft/callback — only a verified email matches an account', () => {
  const callback = (state: string) =>
    request(makeApp()).get(`/auth/oauth/microsoft/callback?code=abc&state=${encodeURIComponent(state)}`)

  it('does not open an account from the unverified Graph mail of a work or school account', async () => {
    seedUsers([account({ id: 7, email: 'parent@example.com', role: 'PARENT' })])
    // Attacker's own tenant: mail set to the victim's address, no xms_edov.
    mockMicrosoft('ms-attacker', { tid: 'attacker-tenant', email: 'parent@example.com' })

    const res = await callback(oauthState('login', 'PARENT'))

    expect(res.headers.location).toBe(`${APP_URL}/login?error=oauth_email_unverified`)
    expect(db.oAuthAccount.create).not.toHaveBeenCalled()
    expect(db.user.create).not.toHaveBeenCalled()
    expect(setCookies(res).some(c => c.startsWith('access_token='))).toBe(false)
  })

  it('does not make an account from an unverified address either', async () => {
    mockMicrosoft('ms-squatter', { tid: 'some-tenant', email: 'someone-else@example.com' })

    const res = await callback(oauthState('signup', 'PARENT'))

    expect(res.headers.location).toBe(`${APP_URL}/login?error=oauth_email_unverified`)
    expect(db.user.create).not.toHaveBeenCalled()
  })

  it('refuses when there is no ID token at all', async () => {
    seedUsers([account({ id: 7, email: 'parent@example.com' })])
    mockMicrosoft('ms-x', null)

    const res = await callback(oauthState('login', 'PARENT'))

    expect(res.headers.location).toBe(`${APP_URL}/login?error=oauth_email_unverified`)
  })

  it('links a personal Microsoft account, whose email Microsoft verifies', async () => {
    seedUsers([account({ id: 7, email: 'parent@example.com', role: 'PARENT' })])
    mockMicrosoft('ms-personal', { tid: CONSUMER_TENANT, email: 'Parent@Example.com' })

    const res = await callback(oauthState('login', 'PARENT'))

    expect(db.oAuthAccount.create).toHaveBeenCalledWith({
      data: { userId: 7, provider: 'microsoft', providerId: 'ms-personal', email: 'parent@example.com' },
    })
    expect(res.headers.location).toBe(`${APP_URL}/parent/dashboard`)
  })

  it('links a work account whose token says the email domain is verified (xms_edov)', async () => {
    seedUsers([account({ id: 7, email: 'parent@example.com', role: 'PARENT' })])
    mockMicrosoft('ms-work', { tid: 'school-tenant', email: 'parent@example.com', xms_edov: true })

    const res = await callback(oauthState('login', 'PARENT'))

    expect(db.oAuthAccount.create).toHaveBeenCalledTimes(1)
    expect(res.headers.location).toBe(`${APP_URL}/parent/dashboard`)
  })

  it('still signs in a Microsoft account linked before, verified email or not', async () => {
    seedUsers([account({ id: 7, email: 'parent@example.com', role: 'PARENT' })])
    db.oAuthAccount.findFirst.mockResolvedValue({ userId: 7, provider: 'microsoft', providerId: 'ms-linked' })
    mockMicrosoft('ms-linked', { tid: 'school-tenant', email: 'parent@example.com' })

    const res = await callback(oauthState('login', 'PARENT'))

    expect(db.oAuthAccount.create).not.toHaveBeenCalled()
    expect(res.headers.location).toBe(`${APP_URL}/parent/dashboard`)
    expect(setCookies(res).some(c => c.startsWith('access_token='))).toBe(true)
  })
})

// ── Forgot password ───────────────────────────────────────────────────────────

describe('POST /auth/forgot-password — same answer either way', () => {
  // The account work runs after the response, handed to waitUntil.
  async function settleBackgroundWork() {
    await Promise.all((waitUntil as jest.Mock).mock.calls.map(([p]) => p))
  }

  it('answers an unknown email exactly like a known one, and sends nothing', async () => {
    seedUsers([account({ email: 'parent@example.com' })])
    const app = makeApp()

    const known = await request(app).post('/auth/forgot-password').send({ email: 'parent@example.com' })
    const unknown = await request(app).post('/auth/forgot-password').send({ email: 'nobody@example.com' })
    await settleBackgroundWork()

    expect(unknown.status).toBe(200)
    expect(unknown.status).toBe(known.status)
    expect(unknown.body).toEqual(known.body)
    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect((sendEmail as jest.Mock).mock.calls[0][0].to).toBe('parent@example.com')
  })

  it('sends the reset to the address on the account, however it was typed', async () => {
    seedUsers([account({ id: 7, email: 'parent@example.com' })])

    const res = await request(makeApp()).post('/auth/forgot-password').send({ email: 'PARENT@example.com' })
    await settleBackgroundWork()

    expect(res.status).toBe(200)
    expect(db.passwordResetToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 7 }),
    })
    expect((sendEmail as jest.Mock).mock.calls[0][0].to).toBe('parent@example.com')
  })
})
