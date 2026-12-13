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
  type SchoolSystemType,
} from '../integrations/grades/sessionStore'
import {
  loginHAC,
} from '../integrations/grades/hacClient'
import {
  loginPowerSchool,
} from '../integrations/grades/powerSchoolClient'
import { decryptPassword } from '../integrations/grades/credentialCrypto'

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

// Attempts to re-login using stored encrypted credentials. Returns the new
// session entry on success, or null if credentials are missing / login fails.
export async function autoReloginSilent(userId: number): Promise<SessionEntry | null> {
  const connection = await prisma.schoolConnection.findUnique({ where: { userId } }).catch(() => null)
  if (!connection) return null

  const username = connection.hacUsername
  const encryptedPassword = connection.encryptedPassword
  if (!username || !encryptedPassword) return null

  let password: string
  try {
    password = decryptPassword(encryptedPassword)
  } catch (e) {
    logger.warn('session_resolver_decrypt_failed', {
      userId,
      error: e instanceof Error ? e.message : String(e),
    })
    return null
  }

  try {
    const origin = toOrigin(connection.districtUrl)
    let sessionToken: string
    if (connection.systemType === 'HAC') {
      sessionToken = await loginHAC(origin, username, password, userId)
    } else {
      sessionToken = await loginPowerSchool(origin, username, password, userId)
    }

    // Persist the fresh cookie to DB (non-fatal)
    const stored = getSessionByToken(sessionToken)
    if (stored) {
      await prisma.schoolConnection.update({
        where: { userId },
        data: { cachedSession: wrapCachedSession(stored.sessionData), lastSynced: new Date() },
      }).catch(e => logger.warn('session_resolver_persist_failed', {
        userId,
        error: e instanceof Error ? e.message : String(e),
      }))
    }

    return getSessionByUserId(userId)
  } catch (e) {
    logger.warn('session_resolver_relogin_failed', {
      userId,
      error: e instanceof Error ? e.message : String(e),
    })
    return null
  }
}

// Priority: in-memory session → auto-relogin → DB-cache restore → null
export async function resolveSessionSilent(userId: number): Promise<SessionEntry | null> {
  // 1. Fast path: session already in memory
  let entry = getSessionByUserId(userId)
  if (entry) return entry

  // 2. Auto-relogin with stored credentials
  entry = await autoReloginSilent(userId)
  if (entry) return entry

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

  return entry ?? null
}
