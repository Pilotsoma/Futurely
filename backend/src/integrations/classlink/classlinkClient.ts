import axios, { type AxiosInstance } from 'axios';
import { CookieJar } from 'tough-cookie';
import { wrapper } from 'axios-cookiejar-support';
import * as cheerio from 'cheerio';
import { DistrictConfig } from './districtConfig';

export interface ClasslinkSession {
  http: AxiosInstance;
  cookieJar: CookieJar;
  districtId: string;
  userId: number;
  loggedInAt: Date;
}

const sessions = new Map<number, ClasslinkSession>();

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

export type ClasslinkLoginPlan =
  | { kind: 'google_sso' }
  | { kind: 'unsupported'; reason: string }
  | {
      kind: 'form';
      postUrl: string;
      fields: URLSearchParams;
      usernameField: string;
      passwordField: string;
    };

/**
 * Decide how to submit credentials from the HTML served at the ClassLink
 * login URL. Pure (no network) so it can be unit-tested against fixtures.
 *
 * ClassLink's current login (login.classlink.com/my/<tenant>) is an Angular
 * app: the server HTML has no <form>, and the real sign-in is a JSON call to
 * auth.apis.classlink.com made by its JavaScript. That is reported as
 * "unsupported" rather than guessed at.
 */
export function planClasslinkLogin(html: string, finalLandingUrl: string): ClasslinkLoginPlan {
  const $ = cheerio.load(html);

  const isGoogleSSO =
    finalLandingUrl.includes('accounts.google.com') ||
    $('a[href*="accounts.google.com"]').length > 0 ||
    $('form[action*="accounts.google.com"]').length > 0;
  if (isGoogleSSO) return { kind: 'google_sso' };

  const $form = $('form').filter((_i, el) => $(el).find('input[type="password"]').length > 0).first();
  if ($form.length === 0) {
    return {
      kind: 'unsupported',
      reason: $('form').length === 0
        ? 'no HTML login form (JavaScript-rendered login page)'
        : 'no form with a password field',
    };
  }

  const fieldName = (sel: string): string | undefined => {
    const name = $form.find(sel).first().attr('name');
    return name || undefined;
  };

  const usernameField =
    fieldName('input[name="username"]') ??
    fieldName('input[name="email"]') ??
    fieldName('input[name="j_username"]') ??
    fieldName('input[name="user"]') ??
    fieldName('input[type="email"]') ??
    fieldName('input[type="text"]');
  const passwordField = fieldName('input[type="password"]');

  // Inputs without a name attribute are driven by JavaScript, not a form post.
  if (!usernameField || !passwordField) {
    return { kind: 'unsupported', reason: 'login inputs have no name attributes (JavaScript-driven form)' };
  }

  const action = ($form.attr('action') ?? '').trim();
  if (!action) {
    return { kind: 'unsupported', reason: 'login form has no action URL' };
  }

  // Keep every other field (state, nonce, client_id, redirect_uri, csrf …):
  // OAuth/OIDC flows need them echoed back.
  const fields = new URLSearchParams();
  $form.find('input').each((_i, el) => {
    const name = $(el).attr('name');
    if (name) fields.set(name, ($(el).val() as string | undefined) ?? '');
  });

  return {
    kind: 'form',
    postUrl: new URL(action, finalLandingUrl).toString(),
    fields,
    usernameField,
    passwordField,
  };
}

export async function loginClasslink(
  userId: number,
  username: string,
  password: string,
  district: DistrictConfig
): Promise<ClasslinkSession> {
  const jar = new CookieJar();
  const http = wrapper(axios.create({
    jar,
    withCredentials: true,
    headers: BROWSER_HEADERS,
    maxRedirects: 10,
    timeout: 20000,
  }));

  // Step 1: GET the launchpad page — this sets cookies and may redirect to the
  // district's IdP (ClassLink, Google, ADFS, etc.)
  const launchpadUrl = `https://launchpad.classlink.com/${district.classlink.tenant}`;
  const loginPageResp = await http.get(launchpadUrl);
  const finalLandingUrl: string = (loginPageResp.request?.res?.responseUrl as string) || launchpadUrl;

  const plan = planClasslinkLogin(loginPageResp.data as string, finalLandingUrl);

  if (plan.kind === 'google_sso') {
    throw new Error(
      `CLASSLINK_GOOGLE_SSO: District "${district.id}" uses Google SSO. ` +
      `ClassLink credential login is not available.`
    );
  }

  if (plan.kind === 'unsupported') {
    // Never POST the student's password to a guessed endpoint, and never report
    // this as a wrong password: the page simply has no form we know how to drive.
    throw new Error(
      `CLASSLINK_LOGIN_UNSUPPORTED: District "${district.id}" login page at ${finalLandingUrl} ` +
      `cannot be scraped (${plan.reason}).`
    );
  }

  const loginPostUrl = plan.postUrl;
  const formData = plan.fields;

  console.log(`[ClassLink:${district.id}] loginUrl=${finalLandingUrl} postUrl=${loginPostUrl} userField=${plan.usernameField} passField=${plan.passwordField}`);

  formData.set(plan.usernameField, username);
  formData.set(plan.passwordField, password);

  // Step 3: POST credentials — follow redirects back to the launchpad
  const postResp = await http.post(loginPostUrl, formData.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Referer': finalLandingUrl,
      'Origin': new URL(finalLandingUrl).origin,
    },
    maxRedirects: 15,
  });
  const postFinalUrl: string = (postResp.request?.res?.responseUrl as string) || '';
  console.log(`[ClassLink:${district.id}] postFinalUrl=${postFinalUrl}`);

  // Step 4: Verify login success.
  // Primary check: inspect the session cookies on the ClassLink domain.
  // A successful ClassLink login sets a session cookie (e.g. clsession, .AspNet.Cookies, or similar).
  const classlinkCookies = jar.getCookiesSync('https://launchpad.classlink.com');
  const hasSessionCookie = classlinkCookies.some(c =>
    c.key.toLowerCase().includes('session') ||
    c.key.toLowerCase().includes('clsession') ||
    c.key.toLowerCase().includes('auth') ||
    c.key.toLowerCase().includes('.aspnet')
  );
  console.log(`[ClassLink:${district.id}] cookies after login: ${classlinkCookies.map(c => c.key).join(', ')}`);

  // Secondary check: if the POST redirect ended back on a login/error page
  const landedOnLoginPage =
    postFinalUrl.includes('idp/login') ||
    postFinalUrl.includes('/login') ||
    postFinalUrl.includes('accounts.google.com');

  if (landedOnLoginPage && !hasSessionCookie) {
    throw new Error('CLASSLINK_INVALID_CREDENTIALS: Login failed. Check username and password.');
  }

  if (landedOnLoginPage && hasSessionCookie) {
    // Redirected to login page but have a cookie — verify by fetching launchpad
    const verifyResp = await http.get(launchpadUrl);
    const verifyUrl: string = (verifyResp.request?.res?.responseUrl as string) || '';
    console.log(`[ClassLink:${district.id}] verifyUrl=${verifyUrl}`);
    if (verifyUrl.includes('idp/login') || verifyUrl.includes('accounts.google.com')) {
      throw new Error('CLASSLINK_INVALID_CREDENTIALS: Login failed. Check username and password.');
    }
  }

  const session: ClasslinkSession = {
    http,
    cookieJar: jar,
    districtId: district.id,
    userId,
    loggedInAt: new Date(),
  };

  sessions.set(userId, session);
  console.log(`[ClassLink:${district.id}] Session stored for userId=${userId}`);
  return session;
}

export function getClasslinkSession(userId: number): ClasslinkSession | undefined {
  return sessions.get(userId);
}

export function clearClasslinkSession(userId: number): void {
  sessions.delete(userId);
}

export async function getOrRefreshSession(
  userId: number,
  username: string,
  password: string,
  district: DistrictConfig
): Promise<ClasslinkSession> {
  const existing = sessions.get(userId);
  if (existing) {
    const ageMs = Date.now() - existing.loggedInAt.getTime();
    if (ageMs < 45 * 60 * 1000) return existing;
  }
  return loginClasslink(userId, username, password, district);
}
