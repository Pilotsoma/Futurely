/**
 * How many reverse-proxy hops Express may trust when it reads X-Forwarded-For.
 *
 * req.ip (and so every per-IP rate limit) comes from X-Forwarded-For only for
 * proxy hops we actually have. Trusting a hop that isn't there lets any client
 * pick its own IP by sending the header. Hosted (Vercel, Render, production):
 * one hop. Anywhere else, such as a backend reached directly in development:
 * none. TRUST_PROXY_HOPS overrides both, e.g. 2 behind a CDN plus a load balancer.
 */
export function trustedProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.TRUST_PROXY_HOPS ?? '').trim()
  if (/^\d+$/.test(raw)) return Number(raw)
  const isHosted = Boolean(env.VERCEL) || Boolean(env.RENDER) || env.NODE_ENV === 'production'
  return isHosted ? 1 : 0
}
