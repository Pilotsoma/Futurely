/**
 * Sign in to Infinite Campus (IC) through ClassLink SAML SSO, the way a student's
 * browser does it. Used for districts like Palo Alto USD, whose IC student
 * accounts are SSO-only with ClassLink as the identity provider.
 *
 * The flow (read from ClassLink's public login app, login.classlink.com/main.*.js,
 * and the public redirects; checked 2026-12-14):
 *   1. GET  {ic}/campus/SSO/{app}/portal/students?configID=N
 *        → 302 idp.classlink.com/sso/SingleSignOnService/…?SAMLRequest…
 *        → 302 login.classlink.com/sso/saml?version=2&request=<blob>
 *      <blob> = base64("hash.nonce.data"), data = base64(JSON {sid, url, redirectUrl, …})
 *   2. GET  auth.apis.classlink.com/v1/XSRFCookie         → XSRF-TOKEN cookie (.classlink.com)
 *   3. POST auth.apis.classlink.com/v1/login/v3.0/authenticate {username, password, code}
 *        → { token }   (the "gwsToken"); errors carry a dotted statusCode (see below)
 *   4. POST auth.apis.classlink.com/v1/sso/saml/v1/token {request: <blob>, gwsToken}
 *        → { token }
 *   5. GET  <redirectUrl>?sid=…&token=…  (idp.classlink.com)  → auto-post form with SAMLResponse
 *   6. POST the form to IC's assertion consumer URL           → IC session cookies
 *
 * Never solves or bypasses a CAPTCHA, MFA, or lockout: those stop the login with
 * a ClasslinkLoginError the student is told about. Never logs credentials or tokens.
 */
import type { AxiosInstance, AxiosResponse } from 'axios'
import * as cheerio from 'cheerio'
import type { CookieJar } from 'tough-cookie'
import { AuthenticationError, PortalUnreachableError, isPortalNetworkError } from '../grades/errors'
import type { DistrictConfig } from '../classlink/districtConfig'

export const CLASSLINK_LOGIN_ORIGIN = 'https://login.classlink.com'
export const CLASSLINK_AUTH_API = 'https://auth.apis.classlink.com/v1'
const CLASSLINK_IDP_HOST = 'idp.classlink.com'

export type ClasslinkLoginReason =
  | 'invalid_credentials'
  | 'captcha_required'
  | 'mfa_required'
  | 'password_change_required'
  | 'too_many_attempts'
  | 'account_action_required'

/**
 * ClassLink refused the sign-in, or needs the student to do something in a
 * browser first. Extends AuthenticationError so background sync treats it as a
 * rejected login and stops retrying (repeated attempts can lock the account).
 */
export class ClasslinkLoginError extends AuthenticationError {
  reason: ClasslinkLoginReason
  constructor(reason: ClasslinkLoginReason, detail: string) {
    super(`CLASSLINK_${reason.toUpperCase()}: ${detail}`)
    this.name = 'ClasslinkLoginError'
    this.reason = reason
  }
}

/** The SSO handshake did something we didn't expect (not the student's fault). */
export class IcSsoError extends Error {
  constructor(step: string, detail: string) {
    super(`IC_SSO_FAILED at ${step}: ${detail}`)
    this.name = 'IcSsoError'
  }
}

/** Maps ClassLink's dotted status codes (handleAuthErrorResponse in its login app). */
export function classlinkAuthFailure(statusCode: string): ClasslinkLoginReason {
  switch (statusCode) {
    case '429.1': return 'captcha_required'
    case '429.2': return 'too_many_attempts'
    case '401.4':
    case '401.5': return 'mfa_required'
    case '403.1': return 'password_change_required'
    case '401':
    case '401.1':
    case '401.3': return 'invalid_credentials'
    default: return 'account_action_required'
  }
}

export interface SamlRequestInfo {
  /** The raw `request` query value, sent back unchanged to /sso/saml/v1/token. */
  request: string
  sid: string
  /** ClassLink tenant code the SAML request belongs to (e.g. "pausd"). */
  code: string | null
  redirectUrl: string
}

function b64decode(s: string): string {
  const norm = s.replace(/-/g, '+').replace(/_/g, '/')
  return Buffer.from(norm + '='.repeat((4 - (norm.length % 4)) % 4), 'base64').toString('utf8')
}

/**
 * Reads the `request` parameter of login.classlink.com/sso/saml. Throws unless
 * its redirectUrl is ClassLink's own IdP over https — that URL receives our
 * session token, so it must never be anything else.
 */
export function parseSamlRequest(landingUrl: string): SamlRequestInfo {
  let url: URL
  try { url = new URL(landingUrl) } catch { throw new IcSsoError('saml_request', 'landing URL is not a URL') }
  if (url.origin !== CLASSLINK_LOGIN_ORIGIN || !url.pathname.startsWith('/sso/saml')) {
    throw new IcSsoError('saml_request', `SSO did not land on ClassLink's SAML page (${url.host}${url.pathname})`)
  }
  const request = url.searchParams.get('request')
  if (!request) throw new IcSsoError('saml_request', 'no request parameter')

  let data: { sid?: unknown; url?: unknown; redirectUrl?: unknown }
  try {
    const parts = b64decode(request).split('.')
    if (parts.length !== 3) throw new Error('expected hash.nonce.data')
    data = JSON.parse(b64decode(parts[2]))
  } catch (e) {
    throw new IcSsoError('saml_request', `undecodable request (${e instanceof Error ? e.message : 'error'})`)
  }

  if (typeof data.sid !== 'string' || typeof data.redirectUrl !== 'string') {
    throw new IcSsoError('saml_request', 'request is missing sid or redirectUrl')
  }
  let redirect: URL
  try { redirect = new URL(data.redirectUrl) } catch { throw new IcSsoError('saml_request', 'redirectUrl is not a URL') }
  if (redirect.protocol !== 'https:' || redirect.host !== CLASSLINK_IDP_HOST) {
    throw new IcSsoError('saml_request', `unexpected redirect host ${redirect.host}`)
  }

  return {
    request,
    sid: data.sid,
    code: typeof data.url === 'string' && data.url ? data.url : null,
    redirectUrl: redirect.toString(),
  }
}

export interface SamlPostForm {
  action: string
  fields: URLSearchParams
}

/**
 * Finds the auto-submitting SAML form ClassLink's IdP returns, and checks it
 * posts to the district's own Infinite Campus host (the assertion must not be
 * sent anywhere else). Returns null when the page has no SAMLResponse form.
 */
export function parseSamlPostForm(html: string, pageUrl: string, icHost: string): SamlPostForm | null {
  const $ = cheerio.load(html)
  const $form = $('form').filter((_i, el) => $(el).find('input[name="SAMLResponse"]').length > 0).first()
  if ($form.length === 0) return null

  const rawAction = ($form.attr('action') ?? '').trim()
  if (!rawAction) throw new IcSsoError('saml_post', 'SAML form has no action')
  const action = new URL(rawAction, pageUrl)
  if (action.protocol !== 'https:' || action.host !== icHost) {
    throw new IcSsoError('saml_post', `SAML form posts to ${action.host}, expected ${icHost}`)
  }

  const fields = new URLSearchParams()
  $form.find('input').each((_i, el) => {
    const name = $(el).attr('name')
    if (name) fields.set(name, ($(el).val() as string | undefined) ?? '')
  })
  return { action: action.toString(), fields }
}

function finalUrl(res: AxiosResponse, fallback: string): string {
  return (res.request?.res?.responseUrl as string | undefined) || fallback
}

/** Network trouble / 5xx on the way to a portal is an outage, not our bug. */
async function call<T>(step: string, work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (e) {
    if (isPortalNetworkError(e)) {
      const err = e as { code?: string; response?: { status?: number } }
      throw new PortalUnreachableError(`${step}: portal unreachable`, { code: err.code, httpStatus: err.response?.status })
    }
    throw e
  }
}

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  Accept: 'application/json, text/plain, */*',
  Origin: CLASSLINK_LOGIN_ORIGIN,
  Referer: `${CLASSLINK_LOGIN_ORIGIN}/`,
}

function xsrfToken(jar: CookieJar): string | null {
  const c = jar.getCookiesSync(CLASSLINK_LOGIN_ORIGIN).find(k => k.key === 'XSRF-TOKEN')
  return c?.value ? decodeURIComponent(c.value) : null
}

function statusCodeOf(res: AxiosResponse): string {
  const body = res.data as { statusCode?: unknown } | undefined
  const code = body && typeof body === 'object' ? body.statusCode : undefined
  return code !== undefined && code !== null ? String(code) : String(res.status)
}

/**
 * Runs the whole ClassLink → IC SAML sign-in on `http` (an axios instance backed
 * by `jar`). On return, `jar` holds the IC session cookies.
 */
export async function signInToInfiniteCampusViaClasslink(
  http: AxiosInstance,
  jar: CookieJar,
  district: DistrictConfig,
  username: string,
  password: string,
): Promise<void> {
  const sso = district.infiniteCampus.sso
  if (!sso) throw new IcSsoError('config', `district "${district.id}" has no Infinite Campus SSO config`)
  const icBase = new URL(district.infiniteCampus.baseUrl)
  const tag = `[IC-SSO:${district.id}]`

  // 1. Start SP-initiated SSO at Infinite Campus; it redirects to ClassLink.
  const ssoStart = `${icBase.origin}/campus/SSO/${encodeURIComponent(sso.districtAppName)}/portal/students?configID=${sso.configId}`
  const startRes = await call('sso_start', http.get(ssoStart, { maxRedirects: 10, validateStatus: s => s < 500 }))
  const saml = parseSamlRequest(finalUrl(startRes, ssoStart))
  console.log(`${tag} SAML request received`)

  // 2. XSRF cookie, required on authenticate and the SAML token call.
  await call('xsrf', http.get(`${CLASSLINK_AUTH_API}/XSRFCookie`, {
    headers: { Origin: CLASSLINK_LOGIN_ORIGIN, Referer: `${CLASSLINK_LOGIN_ORIGIN}/` },
    validateStatus: s => s < 500,
  }))
  const xsrf = xsrfToken(jar)
  if (!xsrf) throw new IcSsoError('xsrf', 'ClassLink did not set an XSRF-TOKEN cookie')
  const headers = { ...JSON_HEADERS, 'X-XSRF-TOKEN': xsrf, recaptcha: '1' }

  // 3. Username + password. No recaptchaToken: ClassLink only asks for one
  //    (429.1) when it wants a challenge, and then we stop.
  const authRes = await call('authenticate', http.post(
    `${CLASSLINK_AUTH_API}/login/v3.0/authenticate?resolution=1920x1080`,
    { username, password, code: saml.code ?? district.classlink.tenant },
    { headers, validateStatus: () => true, maxRedirects: 0 },
  ))
  if (authRes.status >= 500) {
    throw new PortalUnreachableError('authenticate: ClassLink server error', { httpStatus: authRes.status })
  }
  const gwsToken = (authRes.data as { token?: unknown } | undefined)?.token
  if (authRes.status >= 300 || typeof gwsToken !== 'string' || !gwsToken) {
    const statusCode = statusCodeOf(authRes)
    const reason = authRes.status < 300 ? 'account_action_required' : classlinkAuthFailure(statusCode)
    console.warn(`${tag} ClassLink sign-in refused: status ${statusCode} → ${reason}`)
    throw new ClasslinkLoginError(reason, `ClassLink returned ${statusCode}`)
  }
  console.log(`${tag} ClassLink sign-in accepted`)

  // 4. Exchange the login token for a one-time SAML token.
  const tokenRes = await call('saml_token', http.post(
    `${CLASSLINK_AUTH_API}/sso/saml/v1/token`,
    { request: saml.request, gwsToken },
    { headers, validateStatus: () => true, maxRedirects: 0 },
  ))
  const samlToken = (tokenRes.data as { token?: unknown } | undefined)?.token
  if (tokenRes.status >= 300 || typeof samlToken !== 'string' || !samlToken) {
    if (tokenRes.status >= 500) throw new PortalUnreachableError('saml_token: ClassLink server error', { httpStatus: tokenRes.status })
    const message = (tokenRes.data as { message?: unknown } | undefined)?.message
    throw new IcSsoError('saml_token', `status ${tokenRes.status}${typeof message === 'string' ? ` (${message})` : ''}`)
  }

  // 5. ClassLink's IdP turns that into the SAML assertion form.
  const assertionUrl = new URL(saml.redirectUrl)
  assertionUrl.searchParams.set('sid', saml.sid)
  assertionUrl.searchParams.set('token', samlToken)
  const idpRes = await call('idp', http.get(assertionUrl.toString(), {
    maxRedirects: 10, validateStatus: s => s < 500, responseType: 'text',
  }))
  const idpUrl = finalUrl(idpRes, assertionUrl.toString())
  const form = typeof idpRes.data === 'string' ? parseSamlPostForm(idpRes.data, idpUrl, icBase.host) : null

  // 6. Hand the assertion to Infinite Campus.
  if (form) {
    await call('ic_acs', http.post(form.action, form.fields.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: idpUrl },
      maxRedirects: 10, validateStatus: s => s < 500,
    }))
  } else if (new URL(idpUrl).host !== icBase.host) {
    throw new IcSsoError('idp', `no SAML form and did not reach Infinite Campus (ended at ${new URL(idpUrl).host})`)
  }
  console.log(`${tag} SAML assertion delivered to Infinite Campus`)
}
