/**
 * School-portal (HAC) hosts the backend is allowed to log in to.
 *
 * Linking used to accept any public URL, so anyone could point the server at a
 * look-alike portal they control and have it accept any username. The list below
 * mirrors the `hacUrl` entries in `lib/isds.ts` and
 * `nextstep-mobile/src/constants/isds.ts`; keep the three in sync.
 *
 * A district that is not listed can be enabled without a code change through
 * HAC_EXTRA_ALLOWED_ORIGINS: a comma-separated list of exact origins such as
 * `https://hac.newdistrict.org`.
 */

const LISTED_HAC_HOSTS: readonly string[] = [
  'accesscenter.roundrockisd.org',
  'denhac.dentonisd.org',
  'esphac.irvingisd.net',
  'esphac.killeenisd.org',
  'grades.tomballisd.net',
  'hac.aldineisd.org',
  'hac.allenisd.org',
  'hac.baps.net',
  'hac.bisd.us',
  'hac.bluevalleyk12.org',
  'hac.burlesonisd.net',
  'hac.canutillo-isd.org',
  'hac.ccisd.us',
  'hac.chisd.net',
  'hac.conroeisd.net',
  'hac.csisd.org',
  'hac.derbyschools.com',
  'hac.desotoisd.org',
  'hac.duncanvilleisd.org',
  'hac.ectorcountyisd.org',
  'hac.edmondschools.net',
  'hac.friscoisd.org',
  'hac.georgetownisd.org',
  'hac.harlandale.net',
  'hac.hcps.org',
  'hac.jenksps.org',
  'hac.lajoyaisd.com',
  'hac.leanderisd.org',
  'hac.magnoliaisd.org',
  'hac.mansfieldisd.org',
  'hac.mckinneyisd.net',
  'hac.midlandisd.net',
  'hac.mooreschools.com',
  'hac.nacisd.org',
  'hac.nbisd.org',
  'hac.nisd.net',
  'hac.nisdtx.org',
  'hac.olatheschools.com',
  'hac.pfisd.net',
  'hac.seguin-isd.org',
  'hac.smcisd.net',
  'hac.smsd.org',
  'hac.tylerisd.org',
  'hac.usd259.org',
  'hac.wacoisd.org',
  'hac.willisisd.org',
  'hac.wylieisd.net',
  'hac.yukonisd.net',
  'hacdoe.doe.k12.de.us',
  'home-access.cfisd.net',
  'homeaccess.alvinisd.net',
  'homeaccess.humbleisd.net',
  'homeaccess.katyisd.org',
  'homeaccess.psjaisd.us',
  'homeaccess.puyallup.k12.wa.us',
]

const LISTED_HAC_HOST_SET: ReadonlySet<string> = new Set(LISTED_HAC_HOSTS)

export const UNSUPPORTED_DISTRICT_MESSAGE =
  "This school portal isn't supported yet. Pick your district from the list, or email support to have it added."

export class UnsupportedHacDistrictError extends Error {
  constructor() {
    super(UNSUPPORTED_DISTRICT_MESSAGE)
    this.name = 'UnsupportedHacDistrictError'
  }
}

export function extraAllowedOrigins(): ReadonlySet<string> {
  const raw = process.env.HAC_EXTRA_ALLOWED_ORIGINS ?? ''
  const origins = raw
    .split(',')
    .map(entry => entry.trim())
    .filter(entry => entry.length > 0)
    .flatMap(entry => {
      try {
        return [new URL(entry).origin.toLowerCase()]
      } catch {
        return []
      }
    })
  return new Set(origins)
}

/**
 * Lower-cased hostname of a portal URL, or null when the URL cannot be parsed.
 * Used to compare stored district URLs regardless of trailing slashes or paths.
 */
export function hacHostOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Throws UnsupportedHacDistrictError unless the URL points at a listed district
 * over https (default port, no embedded credentials) or exactly matches an
 * operator-configured extra origin.
 */
export function assertSupportedHacUrl(rawUrl: string): void {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new UnsupportedHacDistrictError()
  }
  if (url.username || url.password) throw new UnsupportedHacDistrictError()

  if (extraAllowedOrigins().has(url.origin.toLowerCase())) return

  const isListedHost = LISTED_HAC_HOST_SET.has(url.hostname.toLowerCase())
  if (!isListedHost || url.protocol !== 'https:' || url.port !== '') {
    throw new UnsupportedHacDistrictError()
  }
}
