import { assertSupportedHacUrl, hacHostOf, UnsupportedHacDistrictError } from '../hacDistricts'

const LISTED = 'https://homeaccess.katyisd.org'

describe('assertSupportedHacUrl', () => {
  const savedExtra = process.env.HAC_EXTRA_ALLOWED_ORIGINS
  afterEach(() => {
    if (savedExtra === undefined) delete process.env.HAC_EXTRA_ALLOWED_ORIGINS
    else process.env.HAC_EXTRA_ALLOWED_ORIGINS = savedExtra
  })

  it.each([
    LISTED,
    `${LISTED}/`,
    `${LISTED}/HomeAccess/Account/LogOn?ReturnUrl=%2fHomeAccess%2f`,
    'https://HomeAccess.KatyISD.org',
  ])('accepts a listed district portal: %s', url => {
    expect(() => assertSupportedHacUrl(url)).not.toThrow()
  })

  it.each([
    ['an unlisted look-alike host', 'https://homeaccess.katyisd.org.attacker.example'],
    ['an unlisted district', 'https://hac.notadistrict.example'],
    ['plain http to a listed host', 'http://homeaccess.katyisd.org'],
    ['a non-default port', 'https://homeaccess.katyisd.org:8443'],
    ['embedded credentials', 'https://user:pass@homeaccess.katyisd.org'],
    ['an unparseable URL', 'not a url'],
  ])('rejects %s', (_label, url) => {
    expect(() => assertSupportedHacUrl(url)).toThrow(UnsupportedHacDistrictError)
  })

  it('accepts an operator-configured extra origin, exactly', () => {
    process.env.HAC_EXTRA_ALLOWED_ORIGINS = ' https://hac.newdistrict.example , not-a-url '
    expect(() => assertSupportedHacUrl('https://hac.newdistrict.example/HomeAccess/')).not.toThrow()
    expect(() => assertSupportedHacUrl('http://hac.newdistrict.example')).toThrow(UnsupportedHacDistrictError)
    expect(() => assertSupportedHacUrl('https://other.newdistrict.example')).toThrow(UnsupportedHacDistrictError)
  })
})

describe('hacHostOf', () => {
  it('ignores trailing slashes, paths and case', () => {
    expect(hacHostOf('https://HomeAccess.KatyISD.org/')).toBe('homeaccess.katyisd.org')
    expect(hacHostOf('https://homeaccess.katyisd.org/HomeAccess/Home')).toBe('homeaccess.katyisd.org')
  })

  it('returns null for an unparseable URL', () => {
    expect(hacHostOf('nope')).toBeNull()
  })
})
