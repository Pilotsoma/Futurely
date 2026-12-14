// Login/session pattern adapted from gradexis-api (Apache-2.0): github.com/ruskcoder/gradexis-api

export class APIError extends Error {
  status: number
  constructor(message: string, status = 500) {
    super(message)
    this.name = 'APIError'
    this.status = status
  }
}

export class AuthenticationError extends APIError {
  constructor(message: string) {
    super(message, 401)
    this.name = 'AuthenticationError'
  }
}

export class ValidationError extends APIError {
  constructor(message: string) {
    super(message, 400)
    this.name = 'ValidationError'
  }
}

export class ScrapeError extends APIError {
  constructor(message: string) {
    super(message, 502)
    this.name = 'ScrapeError'
  }
}

/**
 * The school portal itself could not be reached: a network error on the way to it (DNS,
 * refused, reset, timed out) or an HTTP 5xx from it. Only this (and a rejected login) counts
 * toward the "your school portal is down" notice; our own timeouts and server problems don't.
 */
export class PortalUnreachableError extends ScrapeError {
  code?: string
  httpStatus?: number
  constructor(message: string, details: { code?: string; httpStatus?: number } = {}) {
    super(message)
    this.name = 'PortalUnreachableError'
    this.code = details.code
    this.httpStatus = details.httpStatus
  }
}

const PORTAL_NETWORK_CODES = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN',
  'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'ERR_SOCKET_CONNECTION_TIMEOUT',
])

/** True for a request error (axios shape) that means the portal is down or unreachable. */
export function isPortalNetworkError(err: unknown): boolean {
  if (err instanceof PortalUnreachableError) return true
  const e = err as { isAxiosError?: boolean; code?: string; response?: { status?: number } } | null
  if (!e || typeof e !== 'object' || !e.isAxiosError) return false
  if (e.code && PORTAL_NETWORK_CODES.has(e.code)) return true
  const status = e.response?.status
  return typeof status === 'number' && status >= 500
}
