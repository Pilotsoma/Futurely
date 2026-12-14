// Session resolution without HTTP response coupling — used by the AI chat
// tool layer, which needs to know whether a valid school session exists but
// cannot call res.status(401).json() (there is no Express Response in scope).
//
// resolveSessionSilent replicates the same priority chain as gradesRouter's
// resolveSession (in-memory → auto-relogin → DB-cache restore) but returns
// null instead of sending a 401.

import { prisma } from './prisma'
import { logger } from '../common/logger'
import {
  getSessionByUserId,
  getSessionByToken,
  restoreSessionFromCache,
  wrapCachedSession,
  unwrapCachedSession,
  reloginSystemFor,
  type SchoolSystemType,
} from '../integrations/grades/sessionStore'
import {
  loginHAC,
} from '../integrations/grades/hacClient'
import {
  loginPowerSchool,
} from '../integrations/grades/powerSchoolClient'
import { reloginInfiniteCampus } from '../integrations/infiniteCampus/icClient'
import { decryptPassword } from '../integrations/grades/credentialCrypto'
import { AuthenticationError } from '../integrations/grades/errors'
import { CREDENTIALS_REJECTED } from '../integrations/grades/syncFailure'
import { ClasslinkLoginError } from '../integrations/infiniteCampus/classlinkSso'

// Keep in sync with gradesRouter's toOrigin.
export function toOrigin(url: string): string {
  try {
    const u = new URL(url.trim())
    return `${u.protocol}//${u.host}/`
  } catch {
    const m = url.trim().match(/^(https?:\/\/[^/?#]+)/)
    return m ? `${m[1]}/` : url
  }
}

export type SessionEntry = NonNullable<ReturnType<typeof getSessionByUserId>>

export type ReloginOutcome =
  | { entry: SessionEntry; reason: 'ok' }
  // error: what the login threw, so background sync can tell a portal outage from our own failure
  | { entry: null; reason: 'no_credentials' | 'auth_failed' | 'unreachable'; error?: unknown }

/** A login error that means the saved username or password was rejected (not a network problem). */
function isCredentialRejection(e: unknown): boolean {
  if (e instanceof AuthenticationError) return true
  return e instanceof Error && /invalid credentials/i.test(e.message)
}

// Attempts to re-login using stored encrypted credentials, and says why it failed when it does:
// background sync must stop retrying a rejected password (repeated failed logins can lock the
// student's district account), but should keep retrying an unreachable portal.
export async function autoReloginDetailed(userId: number): Promise<ReloginOutcome> {
  const connection = await prisma.schoolConnection.findUnique({ where: { userId } }).catch(() => null)
  if (!connection) return { entry: null, reason: 'no_credentials' }

  // Rows of other integrations (e.g. ClassLink) have no login here: report them like
  // missing credentials so background sync stops instead of retrying a wrong login.
  const system = reloginSystemFor(connection.systemType)
  if (!system) return { entry: null, reason: 'no_credentials' }

  const username = connection.hacUsername
  const encryptedPassword = connection.encryptedPassword
  if (!username || !encryptedPassword) return { entry: null, reason: 'no_credentials' }

  // ClassLink already refused these credentials (wrong password, CAPTCHA, MFA, lockout):
  // don't try again until the student reconnects, or the account can get locked.
  if (system === 'InfiniteCampus' && connection.syncError === CREDENTIALS_REJECTED) {
    return { entry: null, reason: 'auth_failed' }
  }

  let password: string
  try {
    password = decryptPassword(encryptedPassword)
  } catch (e) {
    logger.warn('session_resolver_decrypt_failed', {
      userId,
      error: e instanceof Error ? e.message : String(e),
    })
    return { entry: null, reason: 'no_credentials' }
  }

  try {
    const origin = toOrigin(connection.districtUrl)
    let sessionToken: string
    if (system === 'HAC') {
      sessionToken = await loginHAC(origin, username, password, userId)
    } else if (system === 'InfiniteCampus') {
      const token = await reloginInfiniteCampus(origin, username, password, userId)
      if (!token) return { entry: null, reason: 'no_credentials' }
      sessionToken = token
    } else {
      sessionToken = await loginPowerSchool(origin, username, password, userId)
    }

    // Persist the fresh cookie to DB (non-fatal)
    const stored = getSessionByToken(sessionToken)
    if (stored) {
      await prisma.schoolConnection.update({
        where: { userId },
        // The portal just accepted the saved login, so it is up and the credentials work:
        // clear earlier failures, or the "portal is down" notice (GET /sync-status) would stay.
        // Without this nothing cleared it: lastSynced moves forward here, so background sync
        // treats the data as fresh and never runs to reset it.
        data: {
          cachedSession: wrapCachedSession(stored.sessionData),
          lastSynced: new Date(),
          syncError: null,
          consecutiveSyncFailures: 0,
        },
      }).catch(e => logger.warn('session_resolver_persist_failed', {
        userId,
        error: e instanceof Error ? e.message : String(e),
      }))
    }

    const entry = getSessionByUserId(userId)
    return entry ? { entry, reason: 'ok' } : { entry: null, reason: 'unreachable' }
  } catch (e) {
    logger.warn('session_resolver_relogin_failed', {
      userId,
      error: e instanceof Error ? e.message : String(e),
    })
    if (e instanceof ClasslinkLoginError) {
      await prisma.schoolConnection.update({
        where: { userId },
        data: { syncStatus: 'error', syncError: CREDENTIALS_REJECTED },
      }).catch(() => {})
    }
    return { entry: null, reason: isCredentialRejection(e) ? 'auth_failed' : 'unreachable', error: e }
  }
}

// Attempts to re-login using stored encrypted credentials. Returns the new
// session entry on success, or null if credentials are missing / login fails.
export async function autoReloginSilent(userId: number): Promise<SessionEntry | null> {
  return (await autoReloginDetailed(userId)).entry
}

// Priority: in-memory session → auto-relogin → DB-cache restore → null
export async function resolveSessionSilent(userId: number): Promise<SessionEntry | null> {
  return (await resolveSessionDetailed(userId)).entry
}

/** Why no portal session could be had. Only not_connected and auth_failed mean the student must act. */
export type SessionFailure = 'no_credentials' | 'auth_failed' | 'unreachable'

// Same as resolveSessionSilent, but says why it failed, so the AI only tells a
// student to reconnect when the portal really rejected them or isn't connected.
export async function resolveSessionDetailed(
  userId: number,
): Promise<{ entry: SessionEntry; reason: 'ok' } | { entry: null; reason: SessionFailure }> {
  // 1. Fast path: session already in memory
  let entry = getSessionByUserId(userId)
  if (entry) return { entry, reason: 'ok' }

  // 2. Auto-relogin with stored credentials
  const relogin = await autoReloginDetailed(userId)
  if (relogin.entry) return relogin

  // 3. Last resort: restore from DB cache if fresh enough
  const connection = await prisma.schoolConnection.findUnique({ where: { userId } }).catch(() => null)
  if (connection?.cachedSession) {
    const unwrapped = unwrapCachedSession(connection.cachedSession)
    if (unwrapped) {
      restoreSessionFromCache(
        userId,
        connection.systemType as SchoolSystemType,
        toOrigin(connection.districtUrl),
        unwrapped.data,
      )
      entry = getSessionByUserId(userId)
    }
  }

  return entry ? { entry, reason: 'ok' } : { entry: null, reason: relogin.reason }
}
