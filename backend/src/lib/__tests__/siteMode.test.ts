import { appUrlFor, knownSiteOrigin, normalizeHost, siteModeFromHeaders } from '../siteMode'

describe('normalizeHost', () => {
  it('lower-cases, strips the port and takes the first of a comma list', () => {
    expect(normalizeHost('MyFuturely.APP:443')).toBe('myfuturely.app')
    expect(normalizeHost('school.localhost:3000')).toBe('school.localhost')
    expect(normalizeHost('myfuturely.app, internal.vercel')).toBe('myfuturely.app')
    expect(normalizeHost(['myfuturely.ai'])).toBe('myfuturely.ai')
    expect(normalizeHost(undefined)).toBe('')
  })
})

describe('siteModeFromHeaders', () => {
  it.each([
    ['myfuturely.app'],
    ['www.myfuturely.app'],
    ['school.localhost:3000'],
  ])('is school for host %s', host => {
    expect(siteModeFromHeaders({ host }, {})).toBe('school')
  })

  it.each([
    ['myfuturely.ai'],
    ['www.myfuturely.ai'],
    ['localhost:3001'],
    ['futurely-9tgy.vercel.app'],
    [''],
  ])('is full for host %s', host => {
    expect(siteModeFromHeaders({ host }, {})).toBe('full')
  })

  it('is school when only X-Forwarded-Host names the school site (local Next.js /api rewrite)', () => {
    expect(siteModeFromHeaders({ host: 'localhost:3001', 'x-forwarded-host': 'school.localhost:3000' }, {})).toBe('school')
  })

  it('cannot be switched off by a spoofed X-Forwarded-Host on the school host', () => {
    expect(siteModeFromHeaders({ host: 'myfuturely.app', 'x-forwarded-host': 'myfuturely.ai' }, {})).toBe('school')
  })

  it('treats hosts listed in SCHOOL_HOSTS as school', () => {
    const env = { SCHOOL_HOSTS: 'school-preview.vercel.app, other.example:8080' }
    expect(siteModeFromHeaders({ host: 'school-preview.vercel.app' }, env)).toBe('school')
    expect(siteModeFromHeaders({ host: 'other.example' }, env)).toBe('school')
    expect(siteModeFromHeaders({ host: 'futurely-9tgy.vercel.app' }, env)).toBe('full')
  })

  it('honours SITE_MODE_OVERRIDE=school only outside production', () => {
    expect(siteModeFromHeaders({ host: 'localhost:3001' }, { SITE_MODE_OVERRIDE: 'school' })).toBe('school')
    expect(siteModeFromHeaders({ host: 'myfuturely.ai' }, { SITE_MODE_OVERRIDE: 'school', NODE_ENV: 'production' })).toBe('full')
  })
})

describe('knownSiteOrigin / appUrlFor', () => {
  it('returns the production site the request came in on', () => {
    expect(knownSiteOrigin({ host: 'myfuturely.app' })).toBe('https://myfuturely.app')
    expect(knownSiteOrigin({ host: 'www.myfuturely.ai' })).toBe('https://www.myfuturely.ai')
    expect(knownSiteOrigin({ host: 'internal', 'x-forwarded-host': 'myfuturely.app' })).toBe('https://myfuturely.app')
  })

  it('ignores hosts that are not ours, so a forged host never becomes a link target', () => {
    expect(knownSiteOrigin({ host: 'evil.example' })).toBeNull()
    expect(knownSiteOrigin({ host: 'school.localhost:3000' })).toBeNull()
    expect(appUrlFor({ host: 'evil.example' }, { APP_URL: 'https://myfuturely.ai' })).toBe('https://myfuturely.ai')
    expect(appUrlFor({ host: 'evil.example' }, {})).toBe('https://myfuturely.ai')
  })
})
