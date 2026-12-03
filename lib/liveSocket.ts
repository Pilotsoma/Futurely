/**
 * Where live features (notifications, feed, games, forced logout) open their WebSocket, or null when there
 * is no WebSocket server to talk to.
 *
 * The production backend (backend/api/index.ts, a stateless Vercel function) has no WebSocket server; only
 * the persistent local server (backend/src/index.ts) does. Deriving a URL from NEXT_PUBLIC_API_URL, or the
 * old `ws://localhost:3001` default, made every deployed tab try to reach port 3001 on the visitor's own
 * machine every 3 seconds, forever. The production CSP (next.config.ts) blocks plain ws:// to localhost, so
 * those attempts could never succeed anyway.
 *
 * So: connect when NEXT_PUBLIC_WS_URL is set (use wss:// in production), or in a dev build served from
 * localhost, where the local backend's WebSocket server is up. Otherwise return null and let the feature fall
 * back to its non-live behaviour (polling, or a manual refresh).
 */
export function liveSocketUrl(): string | null {
  const explicit = process.env.NEXT_PUBLIC_WS_URL
  if (explicit) return explicit
  const isDevOnLocalhost =
    process.env.NODE_ENV !== 'production' &&
    typeof window !== 'undefined' &&
    window.location.hostname === 'localhost'
  if (!isDevOnLocalhost) return null
  return (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/^http/, 'ws')
}
