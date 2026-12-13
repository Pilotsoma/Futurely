// ENABLE_DEV_INTEGRATION_AUTH_BYPASS=true makes every protected route fall
// back to userId=1 when a request has no Bearer token (see devBypass in
// app.ts): no authentication at all. It exists for local Expo Go testing and
// must never take effect on a deployed server.

type Env = Record<string, string | undefined>

/**
 * A deployed server: NODE_ENV=production, or any Vercel production or
 * preview deployment. Vercel sets VERCEL_ENV itself, so this still holds
 * when NODE_ENV was left unset there.
 */
export function isDeployedEnvironment(env: Env): boolean {
  return env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production' || env.VERCEL_ENV === 'preview'
}

/**
 * Whether the dev auth bypass is on. On a deployed server the flag is
 * ignored (normal authentication stays on) and a warning is logged.
 */
export function resolveDevAuthBypass(env: Env = process.env, warn: (msg: string) => void = console.warn): boolean {
  if (env.ENABLE_DEV_INTEGRATION_AUTH_BYPASS !== 'true') return false
  if (isDeployedEnvironment(env)) {
    warn(
      'SECURITY: ENABLE_DEV_INTEGRATION_AUTH_BYPASS=true is ignored on a deployed server ' +
      `(NODE_ENV=${env.NODE_ENV ?? 'unset'}, VERCEL_ENV=${env.VERCEL_ENV ?? 'unset'}). ` +
      'Authentication stays on. Remove the variable from this environment.',
    )
    return false
  }
  return true
}
