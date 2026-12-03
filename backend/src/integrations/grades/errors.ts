// Login/session pattern adapted from gradexis-api (Apache-2.0): github.com/ruskcoder/gradexis-api

export class APIError extends Error {
  status: number
  constructor(message: string, status = 500) {
    super(message)
    this.name = 'APIError'
    this.status = status
  }
}

/**
 * The school portal rejected the username or password. Not HTTP 401: clients
 * treat 401 as "our own login token expired", refresh and replay the request,
 * which would send the wrong password to the portal a second time.
 */
export class AuthenticationError extends APIError {
  constructor(message: string) {
    super(message, 422)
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

/** The portal was reached but answered with a server error (HTTP 5xx). */
export class PortalServerError extends ScrapeError {
  constructor(message: string) {
    super(message)
    this.name = 'PortalServerError'
  }
}

/** The stored school-portal session is gone or expired; the student needs to resync. */
export class SchoolSessionExpiredError extends APIError {
  constructor(message: string) {
    super(message, 409)
    this.name = 'SchoolSessionExpiredError'
  }
}
