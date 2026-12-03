/**
 * Guards automatic school-portal re-logins made with a student's stored password.
 *
 * - One login per student at a time: the dashboard alone fires several grade
 *   requests in parallel, and each used to start its own portal login.
 * - After a failed login, no retries for `cooldownMs`. Repeated failures with a
 *   changed password are what trip a district's account lockout. `clear()` lifts
 *   the cooldown, e.g. when the student links the portal again.
 *
 * `login` resolves to null when no login was possible (nothing stored), which
 * does not start a cooldown, and throws when the portal login itself failed.
 */
export interface ReloginGate<T> {
  run(userId: number): Promise<T | null>
  clear(userId: number): void
}

interface ReloginGateOptions {
  cooldownMs: number
  now?: () => number
  onFailure?: (userId: number, err: unknown) => void
}

export function createReloginGate<T>(
  login: (userId: number) => Promise<T | null>,
  { cooldownMs, now = Date.now, onFailure }: ReloginGateOptions,
): ReloginGate<T> {
  const inFlight = new Map<number, Promise<T | null>>()
  const blockedUntil = new Map<number, number>()

  async function attempt(userId: number): Promise<T | null> {
    try {
      const result = await login(userId)
      if (result !== null) blockedUntil.delete(userId)
      return result
    } catch (err) {
      blockedUntil.set(userId, now() + cooldownMs)
      onFailure?.(userId, err)
      return null
    }
  }

  return {
    run(userId) {
      const until = blockedUntil.get(userId)
      if (until !== undefined && until > now()) return Promise.resolve(null)

      const existing = inFlight.get(userId)
      if (existing) return existing

      // .finally() always runs after set() below, even if login settles at once.
      const pending = attempt(userId).finally(() => inFlight.delete(userId))
      inFlight.set(userId, pending)
      return pending
    },
    clear(userId) {
      blockedUntil.delete(userId)
    },
  }
}
