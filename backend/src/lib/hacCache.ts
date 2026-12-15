// HAC data-cache helpers — shared by gradesRouter and the AI chat tool layer.
// All writes are non-fatal (a cache miss just causes a live fetch, never a crash).

import { prisma } from './prisma'
import { logger } from '../common/logger'

// ── Per-endpoint TTLs ─────────────────────────────────────────────────────────
export const HAC_CACHE_TTL_MS: Record<string, number> = {
  transcript:      24 * 60 * 60 * 1000, // 24h
  schedule:         7 * 24 * 60 * 60 * 1000, // 7d
  gpa:              4 * 60 * 60 * 1000, // 4h
  contactTeachers: 24 * 60 * 60 * 1000, // 24h
}
export const CLASSWORK_TTL_MS   = 2 * 60 * 60 * 1000  // 2h
/** A finished grading period's classwork: its grades no longer change. */
export const PAST_PERIOD_TTL_MS = 24 * 60 * 60 * 1000 // 24h
export const REPORT_CARD_TTL_MS = 6 * 60 * 60 * 1000  // 6h
export const ATTENDANCE_TTL_MS  = 4 * 60 * 60 * 1000  // 4h
export const PROGRESS_TTL_MS    = 4 * 60 * 60 * 1000  // 4h

// ── Cache read ────────────────────────────────────────────────────────────────
export async function readHacCache(userId: number, key: string, ttlMs: number): Promise<unknown> {
  try {
    const conn = await prisma.schoolConnection.findUnique({
      where: { userId },
      select: { hacDataCache: true },
    })
    if (!conn?.hacDataCache) return null
    const cache = conn.hacDataCache as Record<string, { data: unknown; cachedAt: number }>
    const entry = cache[key]
    if (!entry || Date.now() - entry.cachedAt > ttlMs) return null
    return entry.data
  } catch {
    return null
  }
}

// ── Cache write ───────────────────────────────────────────────────────────────
export async function writeHacCache(userId: number, key: string, data: unknown): Promise<void> {
  try {
    const conn = await prisma.schoolConnection.findUnique({
      where: { userId },
      select: { hacDataCache: true },
    })
    const existing = (conn?.hacDataCache ?? {}) as Record<string, unknown>
    await prisma.schoolConnection.update({
      where: { userId },
      data: {
        hacDataCache: {
          ...existing,
          [key]: { data, cachedAt: Date.now() },
        } as Record<string, unknown>,
      },
    })
  } catch (e) {
    logger.warn('hac_cache_write_failed', {
      userId,
      key,
      error: e instanceof Error ? e.message : String(e),
    })
  }
}
