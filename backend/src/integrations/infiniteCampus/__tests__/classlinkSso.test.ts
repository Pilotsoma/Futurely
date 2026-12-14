// ClassLink → Infinite Campus SAML sign-in, driven by a fake HTTP client.
// Every URL, token and page below is synthetic; nothing touches the network.

import { CookieJar } from 'tough-cookie'
import type { AxiosInstance } from 'axios'
import {
  parseSamlRequest, parseSamlPostForm, classlinkAuthFailure,
  signInToInfiniteCampusViaClasslink, ClasslinkLoginError, IcSsoError,
} from '../classlinkSso'
import { getDistrict } from '../../classlink/districtConfig'

const b64 = (s: string) => Buffer.from(s).toString('base64')
const b64url = (s: string) => b64(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function samlBlob(data: Record<string, unknown>): string {
  return b64url(`hash123.nonce456.${b64(JSON.stringify(data))}`)
}

const GOOD_DATA = { sid: 'SID-1', url: 'pausd', urls: ['pausd'], redirectUrl: 'https://idp.classlink.com/sso/slip/TEST' }
const LANDING = `https://login.classlink.com/sso/saml?version=2&request=${samlBlob(GOOD_DATA)}`

const SAML_FORM = `<html><body onload="document.forms[0].submit()">
<form method="post" action="https://pausdca.infinitecampus.org/campus/SSO/paloalto/SAMLAssertionConsumer">
  <input type="hidden" name="SAMLResponse" value="PHNhbWw+ZmFrZTwvc2FtbD4=">
  <input type="hidden" name="RelayState" value="/paloalto/portal/students">
</form></body></html>`

describe('parseSamlRequest', () => {
  it('reads sid, tenant and the IdP redirect from ClassLink\'s SAML landing URL', () => {
    const info = parseSamlRequest(LANDING)
    expect(info).toEqual({
      request: samlBlob(GOOD_DATA),
      sid: 'SID-1',
      code: 'pausd',
      redirectUrl: 'https://idp.classlink.com/sso/slip/TEST',
    })
  })

  it('refuses a redirectUrl that is not ClassLink\'s IdP (the token would leak there)', () => {
    const evil = `https://login.classlink.com/sso/saml?request=${samlBlob({ ...GOOD_DATA, redirectUrl: 'https://evil.example/steal' })}`
    expect(() => parseSamlRequest(evil)).toThrow(IcSsoError)
  })

  it('refuses a landing page that is not login.classlink.com/sso/saml', () => {
    expect(() => parseSamlRequest('https://login.classlink.com/my/pausd')).toThrow(/did not land/)
    expect(() => parseSamlRequest(`https://evil.example/sso/saml?request=${samlBlob(GOOD_DATA)}`)).toThrow(IcSsoError)
  })

  it('rejects an undecodable request', () => {
    expect(() => parseSamlRequest('https://login.classlink.com/sso/saml?request=bm90LWEtYmxvYg')).toThrow(/undecodable/)
  })
})

describe('parseSamlPostForm', () => {
  it('returns the SAMLResponse form when it posts to the district\'s IC host', () => {
    const form = parseSamlPostForm(SAML_FORM, 'https://idp.classlink.com/sso/slip/TEST', 'pausdca.infinitecampus.org')
    expect(form?.action).toBe('https://pausdca.infinitecampus.org/campus/SSO/paloalto/SAMLAssertionConsumer')
    expect(form?.fields.get('SAMLResponse')).toBe('PHNhbWw+ZmFrZTwvc2FtbD4=')
    expect(form?.fields.get('RelayState')).toBe('/paloalto/portal/students')
  })

  it('refuses to hand the assertion to any other host', () => {
    const html = SAML_FORM.replace('pausdca.infinitecampus.org', 'evil.example')
    expect(() => parseSamlPostForm(html, 'https://idp.classlink.com/x', 'pausdca.infinitecampus.org')).toThrow(/evil\.example/)
  })

  it('returns null for a page with no SAML form', () => {
    expect(parseSamlPostForm('<html><form action="/x"><input name="q"></form></html>', 'https://idp.classlink.com/x', 'a.b')).toBeNull()
  })
})

describe('classlinkAuthFailure', () => {
  it.each([
    ['429.1', 'captcha_required'],
    ['429.2', 'too_many_attempts'],
    ['401.4', 'mfa_required'],
    ['401.5', 'mfa_required'],
    ['403.1', 'password_change_required'],
    ['401', 'invalid_credentials'],
    ['401.1', 'invalid_credentials'],
    ['999.9', 'account_action_required'],
  ])('%s -> %s', (code, reason) => {
    expect(classlinkAuthFailure(code)).toBe(reason)
  })
})

describe('signInToInfiniteCampusViaClasslink', () => {
  const district = getDistrict('pausd')
  let jar: CookieJar
  let get: jest.Mock
  let post: jest.Mock
  let http: AxiosInstance
  let authResponse: { status: number; data: unknown }

  const res = (url: string, data: unknown = '', status = 200) => ({ status, data, request: { res: { responseUrl: url } } })
  const setXsrf = () => jar.setCookieSync('XSRF-TOKEN=xsrf-abc; Domain=.classlink.com; Path=/', 'https://auth.apis.classlink.com/')

  beforeEach(() => {
    jar = new CookieJar()
    authResponse = { status: 200, data: { token: 'GWS-TOKEN' } }
    get = jest.fn(async (url: string) => {
      if (url.startsWith('https://pausdca.infinitecampus.org/campus/SSO/paloalto/portal/students')) return res(LANDING)
      if (url === 'https://auth.apis.classlink.com/v1/XSRFCookie') { setXsrf(); return res(url) }
      if (url.startsWith('https://idp.classlink.com/sso/slip/TEST')) return res(url, SAML_FORM)
      throw new Error(`unexpected GET ${url}`)
    })
    post = jest.fn(async (url: string) => {
      if (url.startsWith('https://auth.apis.classlink.com/v1/login/v3.0/authenticate')) return { ...authResponse, request: {} }
      if (url === 'https://auth.apis.classlink.com/v1/sso/saml/v1/token') return { status: 200, data: { token: 'SAML-TOKEN' }, request: {} }
      if (url === 'https://pausdca.infinitecampus.org/campus/SSO/paloalto/SAMLAssertionConsumer') {
        return res('https://pausdca.infinitecampus.org/campus/nav-wrapper/student/portal/student/home')
      }
      throw new Error(`unexpected POST ${url}`)
    })
    http = { get, post } as unknown as AxiosInstance
  })

  it('runs the whole handshake and posts the assertion to Infinite Campus', async () => {
    await signInToInfiniteCampusViaClasslink(http, jar, district, 'student', 's3cret')

    expect(get.mock.calls[0][0]).toBe('https://pausdca.infinitecampus.org/campus/SSO/paloalto/portal/students?configID=10')

    const [authUrl, authBody, authOpts] = post.mock.calls[0]
    expect(authUrl).toMatch(/^https:\/\/auth\.apis\.classlink\.com\/v1\/login\/v3\.0\/authenticate/)
    expect(authBody).toEqual({ username: 'student', password: 's3cret', code: 'pausd' })
    expect(authBody).not.toHaveProperty('recaptchaToken')
    expect(authOpts.headers['X-XSRF-TOKEN']).toBe('xsrf-abc')

    expect(post.mock.calls[1]).toEqual([
      'https://auth.apis.classlink.com/v1/sso/saml/v1/token',
      { request: samlBlob(GOOD_DATA), gwsToken: 'GWS-TOKEN' },
      expect.anything(),
    ])

    const idpCall = get.mock.calls.find(c => String(c[0]).startsWith('https://idp.classlink.com/'))!
    const idpUrl = new URL(idpCall[0])
    expect(idpUrl.searchParams.get('sid')).toBe('SID-1')
    expect(idpUrl.searchParams.get('token')).toBe('SAML-TOKEN')

    const [acsUrl, acsBody] = post.mock.calls[2]
    expect(acsUrl).toBe('https://pausdca.infinitecampus.org/campus/SSO/paloalto/SAMLAssertionConsumer')
    expect(new URLSearchParams(acsBody).get('SAMLResponse')).toBe('PHNhbWw+ZmFrZTwvc2FtbD4=')
  })

  it('sends the password to ClassLink\'s auth API only', async () => {
    await signInToInfiniteCampusViaClasslink(http, jar, district, 'student', 's3cret')
    const carriers = [...get.mock.calls, ...post.mock.calls]
      .filter(c => JSON.stringify(c.slice(0, 2)).includes('s3cret'))
      .map(c => new URL(c[0]).host)
    expect(carriers).toEqual(['auth.apis.classlink.com'])
  })

  it('stops at a CAPTCHA request without asking for a SAML token', async () => {
    authResponse = { status: 429, data: { statusCode: '429.1', message: 'captcha' } }

    const err = await signInToInfiniteCampusViaClasslink(http, jar, district, 'student', 's3cret').catch(e => e)

    expect(err).toBeInstanceOf(ClasslinkLoginError)
    expect(err.reason).toBe('captcha_required')
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('reports a wrong password as invalid_credentials', async () => {
    authResponse = { status: 401, data: { statusCode: 401, message: 'Invalid username or password' } }

    await expect(signInToInfiniteCampusViaClasslink(http, jar, district, 'student', 'wrong'))
      .rejects.toMatchObject({ name: 'ClasslinkLoginError', reason: 'invalid_credentials' })
  })

  it('reports MFA as mfa_required', async () => {
    authResponse = { status: 401, data: { statusCode: '401.4' } }

    await expect(signInToInfiniteCampusViaClasslink(http, jar, district, 'student', 's3cret'))
      .rejects.toMatchObject({ reason: 'mfa_required' })
  })

  it('fails with IcSsoError when the IdP page has no SAML form and never reaches IC', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.startsWith('https://pausdca.infinitecampus.org/')) return res(LANDING)
      if (url.endsWith('/XSRFCookie')) { setXsrf(); return res(url) }
      return res('https://login.classlink.com/error', '<html>Invalid login session</html>')
    })

    await expect(signInToInfiniteCampusViaClasslink(http, jar, district, 'student', 's3cret')).rejects.toThrow(IcSsoError)
  })

  it('refuses a district without SSO config before any request', async () => {
    await expect(signInToInfiniteCampusViaClasslink(http, jar, getDistrict('srvusd'), 'student', 's3cret'))
      .rejects.toThrow(/no Infinite Campus SSO config/)
    expect(get).not.toHaveBeenCalled()
  })
})
