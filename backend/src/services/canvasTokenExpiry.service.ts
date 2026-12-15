// Warns students before their Canvas access token expires, so Canvas keeps
// syncing. Run by the scheduled cron ping (routes/cron.ts, every 10 minutes).

import { prisma } from '../lib/prisma'
import { logger } from '../common/logger'
import { createAndSendNotification } from '../lib/notifications'
import { decryptPassword } from '../integrations/grades/credentialCrypto'
import { fetchCanvasTokenExpiry } from '../integrations/canvas/canvasClient'

/** How far ahead of expiry the student is told. */
export const CANVAS_TOKEN_WARN_DAYS = 3
const DAY_MS = 86_400_000

/** "today", "tomorrow" or "in 3 days", counting whole days left. */
export function expiresInText(expiresAt: Date, now: Date): string {
  const days = Math.floor((expiresAt.getTime() - now.getTime()) / DAY_MS)
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`
}

/**
 * Connections saved before expiry tracking have no expiry yet: ask Canvas once
 * for each (a few per run). If Canvas won't say, the save date is unknown, so
 * no estimate is made; the student is still told once the token stops working.
 */
async function backfillExpiries(now: Date): Promise<number> {
  const rows = await prisma.canvasConnection.findMany({
    where: { tokenSavedAt: null, tokenInvalid: false },
    select: { id: true, canvasInstanceUrl: true, encryptedToken: true },
    take: 10,
  })
  for (const row of rows) {
    let read: Date | null | undefined
    try {
      read = await fetchCanvasTokenExpiry(row.canvasInstanceUrl, decryptPassword(row.encryptedToken))
    } catch {
      read = undefined
    }
    await prisma.canvasConnection.update({
      where: { id: row.id },
      data: { tokenSavedAt: now, tokenExpiresAt: read ?? null, tokenExpiryEstimated: read === undefined },
    }).catch(() => {})
  }
  return rows.length
}

/**
 * Sends one notification per token once it is within CANVAS_TOKEN_WARN_DAYS of
 * expiring. Marks it sent only after the notification was saved, so a failure
 * is retried on the next run.
 */
export async function warnExpiringCanvasTokens(now = new Date()): Promise<{ warned: number; backfilled: number }> {
  const backfilled = await backfillExpiries(now)

  const due = await prisma.canvasConnection.findMany({
    where: {
      tokenInvalid: false,
      tokenExpiryNotifiedAt: null,
      tokenExpiresAt: { gt: now, lte: new Date(now.getTime() + CANVAS_TOKEN_WARN_DAYS * DAY_MS) },
    },
    select: { id: true, userId: true, canvasInstanceUrl: true, tokenExpiresAt: true, tokenExpiryEstimated: true },
    take: 200,
  })

  let warned = 0
  for (const c of due) {
    const when = expiresInText(c.tokenExpiresAt as Date, now)
    const sent = await createAndSendNotification({
      userId: c.userId,
      fromUserId: c.userId,
      type: 'CANVAS_TOKEN_EXPIRING',
      preview: `Your Canvas token for ${c.canvasInstanceUrl} ${c.tokenExpiryEstimated ? 'probably expires' : 'expires'} ${when}. Make a new one so Canvas keeps syncing.`,
    })
    if (!sent) {
      logger.error('canvas_token_expiry_notification_failed', { connectionId: c.id })
      continue
    }
    await prisma.canvasConnection.update({ where: { id: c.id }, data: { tokenExpiryNotifiedAt: now } })
    warned++
  }
  return { warned, backfilled }
}
