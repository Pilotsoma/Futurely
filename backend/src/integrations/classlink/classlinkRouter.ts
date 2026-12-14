import { Router, Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { blockDemoAccount } from '../../middleware/blockDemoAccount';
import { prisma } from '../../lib/prisma';
import { Prisma } from '@prisma/client';
import { loginClasslink, getOrRefreshSession } from './classlinkClient';
import { getSchoologyGradebook } from './schoologyClient';
import { getInfiniteCampusData } from './infiniteCampusClient';
import { getDistrict, listDistricts } from './districtConfig';
import { encryptPassword, decryptPassword } from '../grades/credentialCrypto';
import { waitUntil } from '@vercel/functions';
import { writeAuditLog } from '../../lib/auditLog';
import { PortalUnreachableError } from '../grades/errors';
import { SYNC_BUDGET_MS } from '../grades/syncFailure';
import { runBackgroundSync } from '../grades/gradesRouter';
import { loginInfiniteCampus } from '../infiniteCampus/icClient';
import { ClasslinkLoginError, IcSsoError } from '../infiniteCampus/classlinkSso';
import { icOrigin, type DistrictConfig } from './districtConfig';

const router = Router();

/**
 * Response body when ClassLink's login page can't be driven server-side.
 * Says plainly that the student's password is not the problem, so they don't
 * keep retrying (or lock their account) over an error on our side.
 */
export function classlinkUnsupportedBody(districtName: string) {
  return {
    error: {
      code: 'CLASSLINK_LOGIN_UNSUPPORTED',
      message:
        `myFuturely can't sign in to ClassLink for ${districtName} yet. ` +
        `This isn't a problem with your username or password — please don't keep retrying. ` +
        `We're working on support for your district.`,
    },
  };
}

/**
 * Status and body for a failed ClassLink → Infinite Campus sign-in. Each case
 * tells the student what to do; none of them echo internal error text.
 */
export function icLoginFailureResponse(err: unknown, district: DistrictConfig): { status: number; body: { error: { code: string; message: string } } } {
  const launchpad = district.classlink.loginUrl;
  const reply = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });
  if (err instanceof ClasslinkLoginError) {
    switch (err.reason) {
      case 'invalid_credentials':
        return reply(401, 'INVALID_CREDENTIALS', 'Incorrect ClassLink username or password. Please try again.');
      case 'captcha_required':
        return reply(403, 'CLASSLINK_CAPTCHA',
          `ClassLink is asking for a security check that myFuturely can't complete. Sign in once at ${launchpad} in your browser, then try connecting again in a few minutes.`);
      case 'mfa_required':
        return reply(403, 'CLASSLINK_MFA',
          "Your ClassLink account uses two-step verification, which myFuturely can't complete for you yet.");
      case 'password_change_required':
        return reply(403, 'CLASSLINK_PASSWORD_CHANGE',
          `ClassLink needs you to change your password. Sign in at ${launchpad} to change it, then connect here with the new password.`);
      case 'too_many_attempts':
        return reply(429, 'CLASSLINK_LOCKED',
          'ClassLink has paused sign-ins for this account after too many attempts. Please wait a while before trying again.');
      default:
        return reply(403, 'CLASSLINK_ACTION_REQUIRED',
          `ClassLink needs you to finish something in your account first. Sign in at ${launchpad} in your browser, then try again.`);
    }
  }
  if (err instanceof PortalUnreachableError) {
    return reply(502, 'PORTAL_UNREACHABLE', "ClassLink or Infinite Campus didn't respond. Please try again later.");
  }
  if (err instanceof IcSsoError) {
    return reply(502, 'IC_SSO_FAILED',
      `myFuturely couldn't finish opening Infinite Campus for ${district.name}. ` +
      `This isn't a problem with your username or password — please don't keep retrying. We've logged the error.`);
  }
  return reply(500, 'LOGIN_FAILED', 'Something went wrong connecting your school account. Please try again later.');
}

/**
 * Districts whose Infinite Campus is reached through ClassLink SAML: sign in
 * like a browser, store the connection as an 'InfiniteCampus' SchoolConnection
 * (districtUrl = the IC origin) and sync grades in the background, so the
 * Grades tab reads it through the same routes as HAC.
 */
async function connectInfiniteCampusSso(
  req: AuthRequest, res: Response, district: DistrictConfig, username: string, password: string,
): Promise<void> {
  const userId = req.userId!;
  const requestStartedAt = Date.now();
  const districtUrl = icOrigin(district);

  let sessionToken: string;
  try {
    sessionToken = await loginInfiniteCampus(district, username, password, userId);
  } catch (err) {
    const failure = icLoginFailureResponse(err, district);
    console.warn(`[IC-SSO:${district.id}] connect failed (${failure.body.error.code}):`, err instanceof Error ? err.message : String(err));
    res.status(failure.status).json(failure.body);
    return;
  }

  const taken = await prisma.schoolConnection.findFirst({
    where: { systemType: 'InfiniteCampus', districtUrl, hacUsername: username, NOT: { userId } },
  });
  if (taken) {
    res.status(409).json({ error: { code: 'SCHOOL_ACCOUNT_TAKEN', message: 'This school account is already linked to another myFuturely account. Each school ID can only be used once.' } });
    return;
  }

  const encryptedPassword = encryptPassword(password);
  const fields = { systemType: 'InfiniteCampus', districtUrl, hacUsername: username, encryptedPassword };
  await prisma.schoolConnection.upsert({
    where: { userId },
    create: { userId, ...fields },
    update: { ...fields, lastSynced: null, syncError: null, consecutiveSyncFailures: 0, hacDataCache: Prisma.DbNull },  // drop another portal's cached grades
  });
  await writeAuditLog({ userId, resourceType: 'SCHOOL_CONNECTION', resourceId: district.id, action: 'IC_CONNECT', ipAddress: req.ip ?? 'unknown' });

  res.json({ success: true, districtName: district.name, schoology: false, infiniteCampus: true });

  waitUntil(runBackgroundSync(userId, sessionToken, {
    force: true,
    trigger: 'portal_connect',
    deadline: requestStartedAt + SYNC_BUDGET_MS,
  }).catch(e => console.error(`[IC-SSO:${district.id}] background sync error:`, e instanceof Error ? e.message : String(e))));
}

const asyncHandler = (fn: (req: AuthRequest, res: Response) => Promise<void>) =>
  (req: AuthRequest, res: Response, next: (err?: unknown) => void) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

// GET /integrations/classlink/districts
router.get('/districts', asyncHandler(async (_req, res) => {
  res.json({ districts: listDistricts() });
}));

// POST /integrations/classlink/connect
// Body: { districtId, username, password }
router.post('/connect', blockDemoAccount, asyncHandler(async (req, res) => {
  const userId = req.userId!;
  const { districtId, username, password } = req.body as {
    districtId?: string; username?: string; password?: string;
  };

  if (!districtId || !username || !password) {
    res.status(400).json({ error: { code: 'MISSING_FIELDS', message: 'districtId, username, and password are required' } });
    return;
  }

  let district;
  try {
    district = getDistrict(districtId);
  } catch {
    res.status(400).json({ error: { code: 'UNKNOWN_DISTRICT', message: `Unknown district: "${districtId}"` } });
    return;
  }

  if (district.infiniteCampus.enabled && district.infiniteCampus.sso) {
    await connectInfiniteCampusSso(req, res, district, username, password);
    return;
  }

  try {
    await loginClasslink(userId, username, password, district);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('CLASSLINK_GOOGLE_SSO')) {
      res.status(400).json({ error: { code: 'GOOGLE_SSO', message: 'This district uses Google SSO — username/password login is not supported. Contact your school for direct ClassLink credentials.' } });
      return;
    }
    if (msg.startsWith('CLASSLINK_LOGIN_UNSUPPORTED')) {
      console.warn(`[ClassLink:${district.id}] ${msg}`);
      res.status(501).json(classlinkUnsupportedBody(district.name));
      return;
    }
    if (msg.startsWith('CLASSLINK_INVALID_CREDENTIALS')) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Incorrect username or password. Please try again.' } });
      return;
    }
    // Network / timeout / unexpected — surface the real message so we can diagnose
    res.status(502).json({ error: { code: 'LOGIN_FAILED', message: `ClassLink login failed: ${msg || 'Unknown error'}` } });
    return;
  }

  // Persist credentials using existing SchoolConnection model:
  //   systemType = "CLASSLINK", districtUrl = districtId slug, hacUsername = username
  const encrypted = encryptPassword(password);
  await prisma.schoolConnection.upsert({
    where: { userId },
    create: {
      userId,
      systemType: 'CLASSLINK',
      districtUrl: districtId,
      hacUsername: username,
      encryptedPassword: encrypted,
    },
    update: {
      systemType: 'CLASSLINK',
      districtUrl: districtId,
      hacUsername: username,
      encryptedPassword: encrypted,
    },
  });

  res.json({
    success: true,
    districtName: district.name,
    schoology: district.schoology.enabled,
    infiniteCampus: district.infiniteCampus.enabled,
  });
}));

// GET /integrations/classlink/schoology/gradebook
router.get('/schoology/gradebook', asyncHandler(async (req, res) => {
  const userId = req.userId!;
  const connection = await prisma.schoolConnection.findFirst({
    where: { userId, systemType: 'CLASSLINK' },
    select: { districtUrl: true, hacUsername: true, encryptedPassword: true },
  });

  if (!connection?.districtUrl || !connection.hacUsername || !connection.encryptedPassword) {
    res.status(404).json({ error: { code: 'NOT_CONNECTED', message: 'No ClassLink connection found. POST /connect first.' } });
    return;
  }

  let district;
  try {
    district = getDistrict(connection.districtUrl);
  } catch {
    res.status(400).json({ error: { code: 'UNKNOWN_DISTRICT', message: `Stored district "${connection.districtUrl}" is no longer configured.` } });
    return;
  }

  if (!district.schoology.enabled) {
    res.status(400).json({ error: { code: 'SCHOOLOGY_DISABLED', message: `Schoology is not enabled for district "${district.id}".` } });
    return;
  }

  try {
    const password = decryptPassword(connection.encryptedPassword);
    const session = await getOrRefreshSession(userId, connection.hacUsername, password, district);
    const gradebook = await getSchoologyGradebook(session, district);
    res.json(gradebook);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith('SCHOOLOGY_SSO_FAILED')) {
      res.status(502).json({ error: { code: 'SCHOOLOGY_SSO_FAILED', message: 'Could not establish Schoology session via ClassLink. Try reconnecting.' } });
      return;
    }
    if (msg.startsWith('CLASSLINK_LOGIN_UNSUPPORTED')) {
      res.status(501).json(classlinkUnsupportedBody(district.name));
      return;
    }
    if (msg.startsWith('CLASSLINK_INVALID_CREDENTIALS')) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'ClassLink credentials are no longer valid. Please reconnect.' } });
      return;
    }
    throw err; // re-throw for the global error handler
  }
}));

// GET /integrations/classlink/infinitecampus
router.get('/infinitecampus', asyncHandler(async (req, res) => {
  const userId = req.userId!;
  const connection = await prisma.schoolConnection.findFirst({
    where: { userId, systemType: 'CLASSLINK' },
    select: { districtUrl: true, hacUsername: true, encryptedPassword: true },
  });

  if (!connection?.districtUrl || !connection.hacUsername || !connection.encryptedPassword) {
    res.status(404).json({ error: { code: 'NOT_CONNECTED', message: 'No ClassLink connection found. POST /connect first.' } });
    return;
  }

  let district;
  try {
    district = getDistrict(connection.districtUrl);
  } catch {
    res.status(400).json({ error: { code: 'UNKNOWN_DISTRICT', message: `Stored district "${connection.districtUrl}" is no longer configured.` } });
    return;
  }

  if (!district.infiniteCampus.enabled) {
    res.status(400).json({ error: { code: 'IC_DISABLED', message: `Infinite Campus is not enabled for district "${district.id}".` } });
    return;
  }

  try {
    const password = decryptPassword(connection.encryptedPassword);
    const session = await getOrRefreshSession(userId, connection.hacUsername, password, district);
    const data = await getInfiniteCampusData(session, district);
    res.json(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith('IC_SSO_FAILED')) {
      res.status(502).json({ error: { code: 'IC_SSO_FAILED', message: 'Could not establish Infinite Campus session via ClassLink. Try reconnecting.' } });
      return;
    }
    if (msg.startsWith('CLASSLINK_LOGIN_UNSUPPORTED')) {
      res.status(501).json(classlinkUnsupportedBody(district.name));
      return;
    }
    if (msg.startsWith('CLASSLINK_INVALID_CREDENTIALS')) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'ClassLink credentials are no longer valid. Please reconnect.' } });
      return;
    }
    throw err;
  }
}));

export default router;
