# School site: myfuturely.app

One codebase and one Vercel project (`futurely-9tgy`) serve two sites. Each
request's host picks the mode:

| Host | Mode | AI features | School portal (HAC and others) |
|------|------|-------------|--------------------------------|
| `myfuturely.ai`, `www.myfuturely.ai` | full | all on | on |
| `myfuturely.app`, `www.myfuturely.app` | school | none | none |

On the school site the UI hides both, and the API refuses them.

School content filters block AI tools, so students use `myfuturely.app` at
school. The same account works on both sites. Each site keeps its own
sign-in, because the auth cookies belong to one host.

## What the school site has

The school site has no school portal (Home Access Center, PowerSchool,
ClassLink, Infinite Campus). Students type in their own numbers instead.

| Page | Full site | School site |
|------|-----------|-------------|
| Today (`/dashboard`) | GPA and classes from the portal | GPA the student saved, and a Tools list |
| Classes / Grades (`/grades`) | portal grades, Canvas, what-if | calculators: weighted average, GPA, final exam grade |
| Plan (`/planner`) | portal and Canvas work, own tasks | Canvas work and own tasks. Class names come from the GPA calculator |
| My Future (`/colleges`) | chances from the portal GPA | chances from a GPA and SAT the student types in |
| Tools (`/tools`) | redirects to `/dashboard` | study timer, points to percent, SAT and ACT converter, days until |
| Settings | School portal section | no portal section. Canvas stays |
| Sign up | asks for portal login | email only |
| Parent dashboard | can add a student by their portal login | adding a student is off, with a note pointing to `.ai` |

- **Where the numbers live:** calculator inputs and the student's GPA stay in
  the browser, per account (`lib/savedState.ts`, `lib/myGpa.ts`). The SAT is
  saved to the profile through the existing Settings field, so it is the same
  on both sites. The school-site GPA is kept apart from the portal GPA on
  purpose, so typing a number on `.app` never overwrites what HAC synced.
- **College chances:** the school site scores colleges in the browser with
  `lib/collegeScore.ts`, a copy of `backend/src/services/collegeScoring.ts`.
  `backend/src/services/__tests__/collegeScoringParity.test.ts` fails if the
  two drift apart.
- **SAT and ACT:** `lib/satAct.ts` holds the 2018 concordance tables.

## How it works

- **Host to mode:** `lib/siteMode.ts` (Next.js) and `backend/src/lib/siteMode.ts`
  (Express) hold the same host list. School mode applies when either `Host` or
  `X-Forwarded-Host` names a school host, so a spoofed header can only turn
  school mode on, never off.
- **Pages:** the root layout reads the host (`lib/siteMode.server.ts`), sets
  `<html data-site>`, picks AI-free metadata, and provides
  `SiteModeProvider`. Components hide AI features with `useAiEnabled()` or
  `<AiOnly>`, so on the school site that HTML is never rendered. This makes
  every page render per request; the landing page used to be static.
- **Redirects:** `proxy.ts` redirects `/ai/**` and `/settings/ai-features` to
  `/dashboard`, `/parent/ai/**` to `/parent`, and every `/grades/...` subpage
  (Canvas, ClassLink, what-if and the rest) to `/grades`. On the full site it
  redirects `/tools` to `/dashboard`.
- **API, client side:** in school mode `lib/api.ts` refuses `/api/ai/*`, college
  insights, parent chat, `/api/integrations/grades/*` and
  `/api/integrations/classlink/*` before any request goes out, so no URL from
  the school site names an AI or portal path. Pages also skip those calls on
  the school site (`useIsSchoolSite()`).
- **API, server side:** `backend/src/middleware/blockInSchoolMode.ts` returns
  403 `NOT_AVAILABLE_ON_SCHOOL_SITE` on `/ai/**` (this covers the agent),
  `/colleges/:id/insights`, `/parent/students/:id/chat`,
  `/integrations/grades/**` (HAC, PowerSchool, Infinite Campus),
  `/integrations/classlink/**` and `/parent/link-student`. It runs before
  auth. `/roadmap/insights` serves the standard goals and makes no LLM call.
- **Sync:** `/integrations/auto-sync` still runs on the school site, but only
  syncs Canvas. It leaves the school portal alone.
- **Search:** on the school site, pages carry `noindex`, `robots.txt` disallows
  everything and the sitemap is empty. The manifest drops the AI shortcut and
  the AI wording.
- **Sign-in links:** Google and Microsoft OAuth redirect URIs, and the
  verify-email and reset-password links, use the site the request came from
  when it is one of the four production origins. Otherwise they use `APP_URL`.
- **CORS:** the four production origins are always allowed, in addition to
  `ALLOWED_ORIGINS`.

## Steps for the owner (nothing here has been changed yet)

### 1. Vercel: add the domain

Project `futurely-9tgy`, then Settings, then Domains:

1. Add `myfuturely.app`.
2. Add `www.myfuturely.app`, set to redirect to `myfuturely.app`, the same way
   `www.myfuturely.ai` is set up today.
3. Vercel shows the DNS records each domain needs. Use exactly those values.

### 2. DNS at the `.app` registrar

Add the records Vercel shows. Usually that is:

- `myfuturely.app`: an `A` record pointing to the IP Vercel lists.
- `www.myfuturely.app`: a `CNAME` to the target Vercel lists.

If you'd rather move the whole domain to Vercel's nameservers, set those at the
registrar instead. `.app` is HTTPS-only (HSTS preloaded), and Vercel issues the
certificate automatically once DNS resolves.

### 3. Vercel environment variables

- `NEXT_PUBLIC_API_URL`: **must be empty or unset** in Production. If it holds
  an absolute `https://myfuturely.ai` URL, the school site would call the
  blocked `.ai` domain for every API request. It is read in `lib/api.ts`.
- `ALLOWED_ORIGINS`, `APP_URL`: no change needed.
- Optional: `SCHOOL_HOSTS` (comma-separated) turns school mode on for other
  hosts, such as a preview URL, so you can test before DNS is live. Both the
  pages and the API read it.

### 4. Sign-in providers

- **Google Cloud Console**, under APIs & Services, Credentials, then the OAuth
  client:
  - Authorized JavaScript origins: add `https://myfuturely.app`.
  - Authorized redirect URIs: add
    `https://myfuturely.app/api/auth/oauth/google/callback`.
- **Microsoft Entra**, under App registrations, then the app, then
  Authentication, then Web, then Redirect URIs: add
  `https://myfuturely.app/api/auth/oauth/microsoft/callback`.

Keep the existing `.ai` entries. Until the new ones are added, "Sign in with
Google/Microsoft" on the school site fails with a redirect-URI error. Email and
password sign-in works without them.

### 5. Getting through school filters

A brand-new domain is often "uncategorized", and some filters block that by
default. Submit `myfuturely.app` for categorization as **Education** with the
common school filter vendors (GoGuardian, Securly, Lightspeed, Cisco Umbrella,
Fortinet, iboss, ContentKeeper). Also ask the district's IT team to allowlist
it.

## Known limits

- The JavaScript bundles are the same for both sites, so they still contain AI
  wording and `/api/ai` paths as code. That code never runs or renders on the
  school site, and no request to those paths is sent.
- The privacy policy text (`lib/legalText.ts`) mentions "AI-assisted features"
  and shows on the school site when the policy is opened. Changing legal text
  per site is a decision for the owner.
- The support address shown in the app is `support@myfuturely.ai`.
- Autonomous AI check-ins (dev/admin only) run from cron and do not depend on
  the host.
- Portal data a student already synced on `.ai` stays in their account. The
  school site does not show it, and does not delete it. It only refreshes when
  the student opens `.ai`, because the school site never starts a portal sync.
- A parent's student detail pages are unchanged on the school site, so a
  parent who linked a student on `.ai` still sees that student's synced grades
  there.

## Testing locally

Chrome resolves `*.localhost` to your machine, so no hosts-file edit is needed:

- Run `npm run dev`, then open `http://school.localhost:3000` (school) and
  `http://localhost:3000` (full).
- Or set `SITE_MODE_OVERRIDE=school`, which is ignored in production.
- Backend tests: `cd backend; npx jest src/routes/__tests__/schoolMode.test.ts src/lib/__tests__/siteMode.test.ts src/integrations/autoSync src/services/__tests__/collegeScoringParity.test.ts`.
