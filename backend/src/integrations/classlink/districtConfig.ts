export interface DistrictConfig {
  id: string;
  name: string;
  state: string;
  classlink: {
    loginUrl: string;
    tenant: string;
  };
  schoology: {
    domain: string;
    enabled: boolean;
  };
  infiniteCampus: {
    baseUrl: string;
    appName: string;
    enabled: boolean;
    /**
     * Set only for districts whose Infinite Campus student login has been
     * verified as SAML SSO with ClassLink as the identity provider. Enables the
     * grades-router Infinite Campus integration (integrations/infiniteCampus).
     */
    sso?: {
      /** IC district app name, e.g. "paloalto" (from IC's district directory). */
      districtAppName: string;
      /** The configID on IC's "Single Sign-On (SSO)" student login link. */
      configId: number;
    };
  };
}

export const DISTRICTS: Record<string, DistrictConfig> = {
  pausd: {
    id: 'pausd',
    name: 'Palo Alto Unified School District',
    state: 'CA',
    classlink: { loginUrl: 'https://launchpad.classlink.com/pausd', tenant: 'pausd' },
    schoology: { domain: 'pausd.schoology.com', enabled: true },
    // Verified 2026-12-14 via Infinite Campus district search
    // (mobile.infinitecampus.com/api/district/searchDistrict?query=Palo Alto&state=CA):
    // host pausdca.infinitecampus.org, district app name "paloalto". The old
    // pausd.infinitecampus.org host does not resolve. Student login is SSO-only
    // (SAML, ClassLink as IdP): /campus/SSO/paloalto/portal/students?configID=10
    infiniteCampus: {
      baseUrl: 'https://pausdca.infinitecampus.org',
      appName: 'campus',
      enabled: true,
      sso: { districtAppName: 'paloalto', configId: 10 },
    },
  },
  srvusd: {
    id: 'srvusd',
    name: 'San Ramon Valley Unified School District',
    state: 'CA',
    classlink: { loginUrl: 'https://launchpad.classlink.com/srvusd', tenant: 'srvusd' },
    schoology: { domain: 'srvusd.schoology.com', enabled: true },
    infiniteCampus: { baseUrl: 'https://srvusd.infinitecampus.org', appName: 'campus', enabled: true },
  },
  dasd: {
    id: 'dasd',
    name: 'Downingtown Area School District',
    state: 'PA',
    classlink: { loginUrl: 'https://launchpad.classlink.com/dasd', tenant: 'dasd' },
    schoology: { domain: 'dasd.schoology.com', enabled: true },
    infiniteCampus: { baseUrl: 'https://dasd.infinitecampus.org', appName: 'campus', enabled: true },
  },
  shakopee: {
    id: 'shakopee',
    name: 'Shakopee Public Schools',
    state: 'MN',
    classlink: { loginUrl: 'https://launchpad.classlink.com/shakopee', tenant: 'shakopee' },
    schoology: { domain: '', enabled: false },
    infiniteCampus: { baseUrl: 'https://shakopee.infinitecampus.org', appName: 'campus', enabled: true },
  },
  norristown: {
    id: 'norristown',
    name: 'Norristown Area School District',
    state: 'PA',
    classlink: { loginUrl: 'https://launchpad.classlink.com/norristown', tenant: 'norristown' },
    schoology: { domain: 'norristown.schoology.com', enabled: true },
    infiniteCampus: { baseUrl: 'https://nasd.infinitecampus.org', appName: 'campus', enabled: true },
  },
  fulton: {
    id: 'fulton',
    name: 'Fulton County Schools',
    state: 'GA',
    classlink: { loginUrl: 'https://launchpad.classlink.com/fulton', tenant: 'fulton' },
    schoology: { domain: 'fultonschools.schoology.com', enabled: true },
    infiniteCampus: { baseUrl: 'https://fultonschools.infinitecampus.org', appName: 'campus', enabled: true },
  },
  d303: {
    id: 'd303',
    name: 'St. Charles CUSD 303',
    state: 'IL',
    classlink: { loginUrl: 'https://launchpad.classlink.com/d303', tenant: 'd303' },
    schoology: { domain: 'd303.schoology.com', enabled: true },
    infiniteCampus: { baseUrl: 'https://d303.infinitecampus.org', appName: 'campus', enabled: false },
  },
};

export function getDistrict(districtId: string): DistrictConfig {
  const config = DISTRICTS[districtId];
  if (!config) {
    throw new Error(`Unknown district: "${districtId}". Add it to districtConfig.ts.`);
  }
  return config;
}

/** Origin ("https://host/") of a district's Infinite Campus, as stored in SchoolConnection.districtUrl. */
export function icOrigin(district: DistrictConfig): string {
  return `${new URL(district.infiniteCampus.baseUrl).origin}/`;
}

/**
 * The district whose Infinite Campus SSO integration lives at this origin, or
 * null. Used to re-login from a stored SchoolConnection (districtUrl = origin).
 */
export function findIcSsoDistrictByOrigin(origin: string): DistrictConfig | null {
  let host: string;
  try { host = new URL(origin).host; } catch { return null; }
  return Object.values(DISTRICTS).find(d =>
    d.infiniteCampus.enabled && d.infiniteCampus.sso && new URL(d.infiniteCampus.baseUrl).host === host,
  ) ?? null;
}

export function listDistricts(): { id: string; name: string; state: string }[] {
  return Object.values(DISTRICTS).map(({ id, name, state }) => ({ id, name, state }));
}
