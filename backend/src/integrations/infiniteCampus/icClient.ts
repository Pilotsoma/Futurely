/**
 * Infinite Campus (Campus Student portal) client for districts that sign in
 * through ClassLink SAML SSO. Sessions live in the shared grades sessionStore
 * with systemType 'InfiniteCampus', so the grades router's session handling,
 * DB cookie cache and background sync work the same as for HAC.
 */
import axios from 'axios'
import { wrapper } from 'axios-cookiejar-support'
import { CookieJar } from 'tough-cookie'
import { saveSession, getSessionByToken } from '../grades/sessionStore'
import { AuthenticationError, PortalUnreachableError, ScrapeError, isPortalNetworkError } from '../grades/errors'
import { icOrigin, findIcSsoDistrictByOrigin, type DistrictConfig } from '../classlink/districtConfig'
import { signInToInfiniteCampusViaClasslink, IcSsoError } from './classlinkSso'
import {
  mapClasswork, mapSchedule, mapContacts, teacherEmailsFromSections,
  type IcAssignment, type IcGradesSchool, type IcRosterCourse, type IcClassworkResult, type IcContact,
} from './icMapping'

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
}

/** The stored IC session no longer works (IC answered 401/403 or with its login page). */
export class IcSessionExpiredError extends ScrapeError {
  constructor(path: string) {
    super(`Infinite Campus session expired (${path})`)
    this.name = 'IcSessionExpiredError'
  }
}

function makeHttp(jar: CookieJar) {
  return wrapper(axios.create({
    withCredentials: true,
    jar,
    timeout: 30_000,
    maxRedirects: 10,
    headers: { ...BROWSER_HEADERS },
  }))
}

type Http = ReturnType<typeof makeHttp>

function sessionHttp(sessionToken: string): { http: Http; base: string } {
  const stored = getSessionByToken(sessionToken)
  if (!stored || stored.systemType !== 'InfiniteCampus') {
    throw new AuthenticationError('No active Infinite Campus session')
  }
  const jar = CookieJar.fromJSON(JSON.parse(stored.sessionData)) as CookieJar
  return { http: makeHttp(jar), base: stored.baseUrl }
}

/** GET a Campus Student JSON route (path relative to {origin}campus/). */
async function getJson<T>(http: Http, base: string, path: string): Promise<T> {
  let res
  try {
    res = await http.get(`${base}campus/${path}`, {
      headers: { Accept: 'application/json' },
      validateStatus: () => true,
      responseType: 'text',
      transformResponse: (r: unknown) => r,
    })
  } catch (e) {
    if (isPortalNetworkError(e)) {
      const err = e as { code?: string }
      throw new PortalUnreachableError(`Infinite Campus unreachable (${path})`, { code: err.code })
    }
    throw e
  }
  if (res.status >= 500) throw new PortalUnreachableError(`Infinite Campus ${res.status} (${path})`, { httpStatus: res.status })
  if (res.status === 401 || res.status === 403) throw new IcSessionExpiredError(path)
  if (res.status >= 400) throw new ScrapeError(`Infinite Campus ${res.status} (${path})`)
  const body = typeof res.data === 'string' ? res.data : ''
  try {
    return JSON.parse(body) as T
  } catch {
    // An expired session is redirected to the sign-in page: HTML with status 200.
    if (/<html|<!doctype/i.test(body)) throw new IcSessionExpiredError(path)
    throw new ScrapeError(`Infinite Campus returned non-JSON (${path})`)
  }
}

interface IcStudent { personID?: number }

async function personIdOf(http: Http, base: string): Promise<number> {
  const students = await getJson<IcStudent[]>(http, base, 'api/portal/students')
  const id = Array.isArray(students) ? students.find(s => typeof s?.personID === 'number')?.personID : undefined
  if (id === undefined) throw new ScrapeError('Infinite Campus returned no student record')
  return id
}

/**
 * Signs in through ClassLink, checks the IC session really works, and stores
 * it. Returns the sessionStore token.
 */
export async function loginInfiniteCampus(
  district: DistrictConfig,
  username: string,
  password: string,
  userId: number,
): Promise<string> {
  const jar = new CookieJar()
  const http = makeHttp(jar)
  await signInToInfiniteCampusViaClasslink(http, jar, district, username, password)

  const base = icOrigin(district)
  try {
    await personIdOf(http, base)
  } catch (e) {
    if (e instanceof IcSessionExpiredError) {
      throw new IcSsoError('ic_session', 'signed in to ClassLink but Infinite Campus did not accept the session')
    }
    throw e
  }
  return saveSession(userId, 'InfiniteCampus', base, JSON.stringify(jar.toJSON()))
}

/**
 * Re-login from a stored SchoolConnection (districtUrl = the IC origin).
 * Returns null when no district with IC SSO lives at that origin, so callers
 * treat the row like one without usable credentials instead of guessing a login.
 */
export async function reloginInfiniteCampus(
  districtUrl: string,
  username: string,
  password: string,
  userId: number,
): Promise<string | null> {
  const district = findIcSsoDistrictByOrigin(districtUrl)
  if (!district) return null
  return loginInfiniteCampus(district, username, password, userId)
}

export interface IcRawData {
  grades: IcGradesSchool[]
  roster: IcRosterCourse[]
  assignments: IcAssignment[]
}

const ROSTER_PATH = `resources/portal/roster?_expand=${encodeURIComponent('{sectionPlacements-{term}}')}`
const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

/** Grades, roster and assignments. Assignments are optional (some districts hide them). */
export async function fetchIcData(sessionToken: string): Promise<IcRawData> {
  const { http, base } = sessionHttp(sessionToken)
  const personID = await personIdOf(http, base)
  const [grades, roster, assignments] = await Promise.all([
    getJson<unknown>(http, base, 'resources/portal/grades'),
    getJson<unknown>(http, base, ROSTER_PATH),
    getJson<unknown>(http, base, `api/portal/assignment/listView?personID=${personID}`).catch(e => {
      if (e instanceof IcSessionExpiredError || e instanceof PortalUnreachableError) throw e
      console.warn('[IC] assignment list unavailable:', e instanceof Error ? e.message : String(e))
      return []
    }),
  ])
  return {
    grades: asArray<IcGradesSchool>(grades),
    roster: asArray<IcRosterCourse>(roster),
    assignments: asArray<IcAssignment>(assignments),
  }
}

export async function getIcClasswork(sessionToken: string, period?: string, now = new Date()): Promise<IcClassworkResult> {
  return mapClasswork(await fetchIcData(sessionToken), period, now)
}

export async function getIcSchedule(sessionToken: string, now = new Date()): Promise<Record<string, string>[]> {
  const { http, base } = sessionHttp(sessionToken)
  return mapSchedule(asArray<IcRosterCourse>(await getJson<unknown>(http, base, ROSTER_PATH)), now)
}

/** Teachers from the roster; emails from section details when IC exposes them (best effort). */
export async function getIcContactTeachers(sessionToken: string, now = new Date()): Promise<{ teachers: IcContact[] }> {
  const { http, base } = sessionHttp(sessionToken)
  const roster = asArray<IcRosterCourse>(await getJson<unknown>(http, base, ROSTER_PATH))
  const sectionIds = [...new Set(roster.map(r => r.sectionID).filter((id): id is number => typeof id === 'number'))]
  const sections = await Promise.all(sectionIds.slice(0, 12).map(id =>
    getJson<unknown>(http, base, `resources/portal/section/${id}?_expand=${encodeURIComponent('{teachers}')}`).catch(() => null),
  ))
  return mapContacts(roster, teacherEmailsFromSections(sections.filter(s => s !== null)), now)
}
