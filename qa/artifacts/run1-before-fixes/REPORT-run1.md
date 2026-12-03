# myFuturely: Full QA Pass (Web + Mobile + API)

Run: 2026-12-02 → 2026-12-03 · commit `cda4865` · branch `claude/blissful-franklin-aihswu` · Linux cloud container (Chromium only, no KVM/Android SDK).
Every credential value is masked. No application source file was changed. All evidence paths are relative to `qa/`.
Files under `artifacts/private/` are gitignored and exist only on the QA machine, because they show account data or PowerSchool's proprietary pages.

---

## 1. Summary

| Platform | Tests | Passed | Failed | Skipped / not run |
|---|---:|---:|---:|---:|
| API (local backend) | 65 | 41 | 18 | 6 (need a live HAC session) |
| Web desktop 1440×900 | 19 | 14 | 5 | 0 |
| Web mobile, Pixel 7 | 19 | 14 | 5 | 0 |
| Web mobile, iPhone 14 viewport (Chromium, not WebKit) | 19 | 14 | 5 | 0 |
| Android stand-in: Expo app on react-native-web at Pixel 7 size (incl. parity) | 9 | 6 | 3 | 0 |
| Android emulator (Maestro) | 13 flows written | 0 | 0 | 13 (no emulator possible in this container) |
| Production smoke (read-only) | 3 | 1 | 2 | 0 |
| **Total executed** | **134** | **90** | **38** | **6 + 13 Maestro flows** |

**Bugs:** 4 × P0, 5 × P1, 21 × P2, 11 × P3 (41 total).

**HAC logins used: 3 of 3.**
- Two were valid-credential link attempts; both got HTTP 500 from Katy HAC (app returned 502).
- One was a non-existent username; the app returned a clean 401.
- Attempts were ≥ 60 s apart. No lockout, captcha or 429 was seen.
- The backend log shows exactly 3 login POSTs to `homeaccess.katyisd.org` and 0 auto-relogins.
- Ledger: `artifacts/hac-budget.json`.

**AI calls:** each endpoint was called ≤ 3 times, at the API layer only (local, no provider key). Every browser and mobile AI request was answered by a recorded mock.

> ## Launch verdict: **NOT READY**
> There are four P0 security and privacy holes:
> - any student can make themselves an admin;
> - a real student's school-portal pages are committed to the public repo;
> - any self-registered "counselor" can read any student;
> - any signed-in user can read every user's date of birth and legal name.
>
> Linking HAC with valid credentials also failed in this environment (P1).

---

## 2. Bugs (sorted by severity)

"Protected" means the fix would touch a system on the do-not-modify list: the HAC SSO-bypass login flow, the Katy ISD weighted GPA logic, AES-256-GCM credential encryption, JWT auth, dormant ClassLink, or Canvas outside Planner. Any change there needs an architect ruling first.

### P0: crash, data loss, security hole, launch blocker

#### BUG-001: Any student can become DEV (full admin) by linking a fake HAC server under a hardcoded student ID
- **Platforms:** API (affects every client). Proven locally against a fake HAC server; prod not attacked.
- **Repro:**
  1. Register a normal student account.
  2. Stand up any public HTTPS host that serves an HTML page at `/HomeAccess/Account/LogOn` and sets an `.ASPXAUTH` cookie on the POST.
  3. `POST /api/integrations/grades/hac/login` with `{ baseUrl: "<that host>", username: <one of the IDs in DEV_USERNAMES, public in the repo>, password: "anything" }`.
  4. `GET /api/admin/stats`, `GET /api/admin/users/<any id>`, `GET /api/admin/educator-requests?status=ALL`.
  5. `DELETE /api/integrations/grades/session` (unlink), then repeat step 4.
- **Expected:**
  - The link is refused: the base URL is not the district's HAC host.
  - Role never changes because of a school username.
  - `/admin` returns 403.
- **Actual:**
  - Link returns 200 and the role becomes `DEV`.
  - All three admin endpoints return 200, including any user's email and real name.
  - After unlink the stored credentials are gone but the role **stays DEV**.
  - The real-HAC forwarder saw 0 connections during this PoC.
  - The HAC student ID supplied for this QA run is itself on that hardcoded list. That student's school ID is therefore public in the repo, and their real account becomes DEV when it links. The value is not reproduced here.
- **Evidence:** `artifacts/api/sec-dev-escalation-link.json`, `sec-dev-escalation-admin.json`, `hac-unlink-fake-link.json` (API, no screenshot). Spec: `api/07-security-hac-dev-role.spec.ts`.
- **Suspected files:**
  - `backend/src/integrations/grades/gradesRouter.ts`: `DEV_USERNAMES` around L731; the "already linked" check around L683 is scoped by `(systemType, districtUrl, hacUsername)`, so an attacker's own fake URL never collides.
  - `backend/src/integrations/grades/hacClient.ts`: trusts any server that looks like HAC.
  - `backend/src/lib/ssrfGuard.ts`: only blocks private IPs.
  - `backend/src/middleware/requireAdmin.ts`: DEV counts as admin.
- **Protected:** **YES** (HAC login flow, JWT/role). Needs an architect ruling.

#### BUG-002: A real Katy ISD student's HAC pages are committed to the public GitHub repo
- **Platforms:** source repository (`pilotsoma/futurely` is **public**).
- **Repro:** `git ls-files backend | grep -E "debug_.*\.html|hac_debug_grades.html"`
- **Expected:** no student data in the repo.
- **Actual:**
  - 8 tracked files have been in the repo since 2026-07-18 (commit `f9d2d8f`): `backend/debug_{attendance,attendance_nav,classwork,ipr,reportcard,schedule,transcript}.html` and `backend/hac_debug_grades.html`.
  - Four contain a student-ID-format value; three carry the student-name banner.
  - `debug_classwork.html` holds about 950 grade cells.
  - Values were counted, not printed or copied.
- **Evidence:** this report only. No screenshot, deliberately.
- **Suspected files:** the 8 files above. Producer: `backend/src/integrations/grades/hacClient.ts` `dumpDebugHtml` (L40) and `backend/scripts/debug-hac.ts`.
- **Protected:** removing the files and purging them from git history does not touch protected logic. Changing `dumpDebugHtml` does (HAC flow).
- **Note:** this needs a history rewrite and a privacy/FERPA review, not just a delete commit.

#### BUG-003: A self-registered COUNSELOR can attach to any student without consent and read their records
- **Platforms:** API (counselor web portal).
- **Repro:**
  1. `POST /api/auth/register` with `role: "COUNSELOR"`. There is no approval step.
  2. `POST /api/counselor/students` with any student's id.
  3. `GET /api/counselor/students/:id` and `GET /api/counselor/students/:id/courses`.
  4. `POST` an action item to that student.
- **Expected:** counselor role requires approval, and a link requires the student's (or parent's) consent.
- **Actual:**
  - Registration returns 201 with the COUNSELOR role.
  - The link is created `ACTIVE` immediately.
  - The record includes the student's email and private plans; courses return 200; action items can be pushed.
- **Evidence:** `artifacts/api/self-registered-counselor.json`.
- **Suspected files:** `backend/src/routes/auth.ts` (L273, L327: role taken from the signup body) and `backend/src/routes/counselor.ts` (L61 search, L94 link, L270 read).
- **Protected:** no.

#### BUG-004: "Public profile" endpoints expose every user's date of birth, school-portal legal name and account metadata
- **Platforms:** API (any signed-in client). User IDs are sequential, so the whole user base can be enumerated.
- **Repro:** signed in as any student, `GET /api/feed/user/profile/<other id>` or `GET /api/feed/users/<other id>/profile`.
- **Expected:** public fields only (display name, avatar, badges).
- **Actual:** the response includes:
  - identity: `dateOfBirth`, `hacName`;
  - consent: `coppaConsentStatus`, `tosAcceptedAt`, `privacyAcceptedAt`, `ageConfirmedAt`, `autonomousConsentAcceptedAt`, `dobCorrectionAttempts`;
  - account state: `accountStatus`, `lastSeenAt`, `deletedAt`, …
- **Evidence:** `artifacts/api/profile-field-exposure.json`.
- **Suspected file:** `backend/src/routes/feed.ts` (L499, L570; denylist filtering near L507/L590, which should be an allowlist).
- **Protected:** no.

### P1: feature broken for a normal user

#### BUG-005: Linking HAC with valid Katy ISD credentials fails, and the app says "Could not reach the school portal"
- **Platforms:** API, and therefore web and mobile.
- **Repro:** `POST /api/integrations/grades/hac/login` with valid Katy credentials (Settings → School portal → Katy ISD on web; Connect school on mobile).
- **Expected:** 200 and grades load.
- **Actual:**
  - 2 of 2 attempts failed: HAC answered the login form POST with HTTP 500; the app returned 502 `LOGIN_FAILED` "Could not reach the school portal. Please try again later."
  - Attempt 1 went out with an empty cookie jar, because axios's proxy CONNECT agent replaces the cookie agent (latent bug, P2 BUG-017).
  - Attempt 2 went through a network-only shim and carried the session cookies, and still got 500.
  - A non-existent username through the same path got HAC's normal page and a clean 401, so the request shape works and the 500 is specific to valid credentials.
  - The message blames the network for what is an upstream rejection.
- **Caveat:** possibly environment-specific (HAC may reject the egress proxy's IP). Prod was not checked (no HAC budget left; prod login refused). Verify on a real device first.
- **Evidence:** `artifacts/api/hac-link.json`, `artifacts/api/hac-link-attempt1-proxy-cookie-drop.json`, `artifacts/hac-budget.json`.
- **Suspected file:** `backend/src/integrations/grades/hacClient.ts` (`loginHAC`, L245–524; form build L323–365; the error log keeps the config URL and drops the redirect hop). Also `gradesRouter.ts` L616.
- **Protected:** **YES**.

#### BUG-006: One wrong HAC password sends **two** real HAC logins (web and mobile), which risks a Katy ISD lockout
- **Platforms:** Web (all viewports), Android stand-in.
- **Repro:** Settings (web) or Connect school (mobile) → Katy ISD → wrong password → Connect, once.
- **Expected:** 1 HAC login attempt.
- **Actual:**
  - 2 HAC login POSTs per tap.
  - The backend returns HTTP **401** for bad *school* credentials; both clients read 401 as an expired JWT, refresh, and replay the POST.
  - Web: 3 posts for 2 taps (wrong password, then upstream failure). Mobile: `invalid-hacPosts: 2`.
- **Screenshots:** `artifacts/web/web-desktop/settings-hac-invalid.png`, `artifacts/mobile/m6-hac-invalid.png`. Data: `artifacts/mobile/m6-hac-ui.json`.
- **Suspected files:**
  - Web: `lib/api.ts` (401 → refresh → retry).
  - Mobile: `nextstep-mobile/src/api/client.ts` L174.
  - Backend: `backend/src/integrations/grades/gradesRouter.ts` (status code for `AUTH_ERROR`).
- **Protected:** the backend status code is in the HAC flow (yes). A client-side fix (don't replay non-JWT 401s) is not protected.

#### BUG-007: Mobile: every new signup lands on "Confirm your date of birth" even though a DOB was entered
- **Platforms:** Android stand-in (same code on iOS).
- **Repro:** mobile → Create account → DOB → name/email/password → OTP → accept Terms and Privacy → Create my account.
- **Expected:** home, or the "Connect your school" step.
- **Actual:** the restriction screen asks for the DOB again, while the DB row is `ACTIVE` with the DOB stored.
- **Cause:** the register response user object has no `accountStatus`; the app checks `=== 'ACTIVE'`.
- **Screenshot:** `artifacts/mobile/m2-after-signup.png`. Data: `artifacts/mobile/m2-signup-gate.json`.
- **Suspected files:** `nextstep-mobile/src/context/AuthContext.tsx` (L154, L168), `backend/src/routes/auth.ts` (L381).
- **Protected:** no.

#### BUG-008: Self-registration as TEACHER grants educator powers with no approval
- **Platforms:** API (teacher portal).
- **Repro:** `POST /api/auth/register` with `role: "TEACHER"`, then `GET /api/educator/me` and create a classroom.
- **Expected:** a pending `EducatorRoleRequest` until an admin approves.
- **Actual:** role TEACHER at signup; `/educator/me` returns 200; classroom created (201).
- **Evidence:** `artifacts/api/self-registered-teacher.json`.
- **Suspected file:** `backend/src/routes/auth.ts` (L327).
- **Protected:** no.

#### BUG-009: HAC auto-relogin has no de-duplication, so one page load can fire several HAC logins (code review, not executed)
- **Platforms:** API, and therefore web and mobile.
- **Repro (code):**
  - After any backend restart, or when the in-memory session expires, every grades endpoint and even `GET /integrations/grades/status` calls `autoRelogin`.
  - The dashboard fires `/gpa`, `/current` and `/status` in parallel, giving up to 3 simultaneous HAC logins per student.
- **Expected:** one in-flight relogin per user, shared by concurrent requests.
- **Actual:** no lock and no cache-first behaviour.
- **Note:** not executed, to stay inside the HAC budget.
- **Suspected file:** `backend/src/integrations/grades/gradesRouter.ts` (`autoRelogin` L303, `resolveSession` L362, `/status` L1055–1069).
- **Protected:** **YES**.

### P2: wrong data, bad UX, layout break on one viewport

#### BUG-010: The same transcript produces four different GPAs depending on where you look
- **Platforms:** API, Web, Android.
- **Repro:** seed the transcript in §5 and compare `GET /api/grades`, `GET /api/students/me` (dashboard tile), and the what-if simulator (web and mobile share one scale).
- **Expected:** one Katy ISD weighted GPA everywhere.
- **Actual (weighted):**
  - 3.6 (lib, credit-weighted)
  - 3.667 (dashboard, equal weight)
  - 3.75 (simulator)
  - HAC transcript GPA: not testable.
- **Per-course differences:** a KAP A counts 4.5 in lib vs 5.0 in the simulator; a Dual Credit B counts 3.0 vs 3.5.
- **Evidence:** `artifacts/api/gpa-consistency.json`. Screenshot: `artifacts/web/web-desktop/dashboard-seeded-gpa.png`.
- **Suspected files:**
  - `backend/src/lib/gpa.ts` (`calculateGpa`)
  - `backend/src/routes/students.ts` (`computeGpa`)
  - `nextstep-mobile/src/constants/gradeScale.ts`
  - web what-if (`lib/whatIf`)
  - `gradesRouter.ts` L69 (fallback `computeGPA`)
- **Protected:** **YES** (Katy ISD weighted GPA logic).

#### BUG-011: Login error tells an attacker the account exists and how many tries remain
- **Platforms:** API, Web (all viewports), Android stand-in, **prod**.
- **Repro:** wrong password for a real account, then the same for an unknown email.
- **Expected:** identical "Invalid email or password".
- **Actual:** a real account shows "Invalid email or password. 4 attempts remaining before lockout."; an unknown email shows the plain message.
- **Screenshots:** `artifacts/web/web-desktop/login-wrong-password.png`, `artifacts/mobile/m4-wrong-password.png`. Data: `artifacts/api/login-enumeration.json`.
- **Suspected file:** `backend/src/routes/auth.ts` (login handler).
- **Protected:** JWT/auth area. The message text is not token logic, but treat it as auth-adjacent.

#### BUG-012: Forgot-password reveals whether an email is registered
- **Platforms:** API, Web.
- **Repro:** Forgot password with an unregistered email.
- **Expected:** the same "If an account exists…" response.
- **Actual:** 404 "No account found with that email address."
- **Screenshots:** `artifacts/web/web-desktop/forgot-unknown-email.png` vs `forgot-known-email.png`. Data: `artifacts/api/forgot-password-unknown.json`.
- **Suspected file:** `backend/src/routes/auth.ts` (forgot-password).
- **Protected:** no.

#### BUG-013: Production web pages send no CSP, X-Frame-Options, X-Content-Type-Options or Referrer-Policy, so `/login` can be framed (clickjacking)
- **Platforms:** prod web (Vercel). The API behind `/api` does send helmet headers.
- **Repro:** `curl -sI https://myfuturely.ai/login`
- **Expected:** CSP with `frame-ancestors`, or XFO, plus `nosniff`.
- **Actual:**
  - HSTS is present (`max-age=63072000`, no `includeSubDomains`).
  - Everything else is missing on `/`, `/login` and `/dashboard`.
- **Evidence:** `artifacts/prod/prod-headers-and-errors.json`.
- **Suspected files:** `next.config.*` (`headers()`) or `vercel.json`.
- **Protected:** no.

#### BUG-014: Unauthenticated `/api/health` exposes the database hostname (prod too)
- **Platforms:** API, **prod**.
- **Repro:** `GET https://myfuturely.ai/api/health`
- **Expected:** `{status, db}` only.
- **Actual:** also returns `dbHost` (the Neon pooler hostname, redacted in the artifacts).
- **Evidence:** `artifacts/api/health.json`, `artifacts/prod/prod-headers-and-errors.json`.
- **Suspected file:** `backend/src/app.ts` L253.
- **Protected:** no.

#### BUG-015: Navigating while offline shows a blank white page (web, all 3 viewports)
- **Platforms:** Web desktop, Pixel 7, iPhone 14.
- **Repro:** sign in, go offline, click "Plan".
- **Expected:** an offline message or the cached shell.
- **Actual:** an empty white page (0 characters of text). The app recovers when back online.
- **Caveat:** measured on the dev server; re-check on a prod build.
- **Screenshot:** `artifacts/web/web-desktop/offline-navigate-plan.png` (also `web-pixel7/`, `web-iphone14/`).
- **Suspected files:** `app/(app)/layout.tsx`, `app/error.tsx` (no offline/error boundary for failed RSC fetches).
- **Protected:** no.

#### BUG-016: College search returns HTTP 500 whenever the query is not already cached and College Scorecard is unreachable
- **Platforms:** API, Web.
- **Repro:** Colleges tab, then search a name that isn't cached. The same happens for SQL-ish or `<script>` strings.
- **Expected:** cached matches or a clean "search unavailable".
- **Actual:**
  - Raw 500 "Internal server error"; a cached query (e.g. Rice) returns 200.
  - The three injection strings also return 500. Not an injection: they are simply cache misses.
- **Caveat:** Scorecard (api.data.gov) is unreachable from the QA container, so in prod this fires only when Scorecard is down or rate-limited.
- **Screenshot:** `artifacts/web/web-desktop/colleges.png`. Data: `artifacts/api/college-search.json`, `artifacts/web/web-desktop/colleges-search.json`.
- **Suspected files:** `backend/src/routes/colleges.ts` (L111), `backend/src/integrations/scorecard/scorecardClient.ts`.
- **Protected:** no.

#### BUG-017: HAC client's cookie jar silently breaks when an HTTPS proxy is configured
- **Platforms:** API (any deployment with `HTTPS_PROXY` set).
- **Repro:** run the backend with `HTTPS_PROXY` set, then link HAC.
- **Expected:** cookies persist between GET LogOn and POST LogOn.
- **Actual:**
  - axios 1.16 installs its own CONNECT agent, which replaces the cookiejar agent; the jar stays empty and the POST goes out without cookies.
  - The error log records the configured URL, not the redirect that failed.
- **Evidence:** `artifacts/api/hac-link-attempt1-proxy-cookie-drop.json`.
- **Suspected file:** `backend/src/integrations/grades/hacClient.ts` (axios + `axios-cookiejar-support` setup).
- **Protected:** **YES**.

#### BUG-018: Accessibility: critical axe violations on Colleges and Sets, colour-contrast failures on several pages
- **Platforms:** Web (all viewports).
- **Critical:**
  - Colleges: `aria-allowed-attr`, `aria-required-children`.
  - Sets: `select-name` (a select without a label).
- **Serious:** `color-contrast` on Sets, Marketplace, Play, Classroom (all viewports), plus Landing and Colleges on Pixel 7 and iPhone 14.
- **Screenshots:** `artifacts/web/web-desktop/colleges.png`, `smoke-sets.png`. Data: `artifacts/web/*/axe-*.json`.
- **Suspected files:** `app/(app)/colleges/page.tsx`, `app/(app)/sets/page.tsx`, `app/globals.css` / `app/v7.css` (muted text tokens).
- **Protected:** no.

#### BUG-019: `POST /api/ai/chat` returns a raw 500 when the AI provider is unavailable
- **Platforms:** API. The UIs handle it; see BUG-034 for mobile.
- **Repro:** run with no or failed AI provider, then send a chat message.
- **Expected:** 503 `AI_UNAVAILABLE`, or the rule-based fallback that other AI routes use.
- **Actual:** 500 `INTERNAL_ERROR` "Internal server error".
- **Evidence:** `artifacts/api/ai-chat.json`. Screenshot: `artifacts/web/web-desktop/ai-chat-forced-500.png`.
- **Suspected files:** `backend/src/routes/ai.ts` (L176), `backend/src/lib/aiClient.ts`.
- **Protected:** no.

#### BUG-020: Deleting a study set that was used in a live game fails with 500
- **Platforms:** API (web and mobile Study).
- **Repro:** create a set, host a game with it, then `DELETE /api/sets/:id`.
- **Expected:** deleted (or a clear 409).
- **Actual:** 500 "Failed to delete set" (foreign key from Game).
- **Evidence:** `artifacts/api/set-delete-after-game.json`.
- **Suspected files:** `backend/src/routes/sets.ts` (L135), `backend/prisma/schema.prisma` (Game→Set `onDelete`).
- **Protected:** no.

#### BUG-021: The same email in different letter case can start a second signup
- **Platforms:** API, Web, Mobile.
- **Repro:** register `qa+x@…`, then `POST /api/auth/send-otp` with the upper-cased address.
- **Expected:** 409 "already exists".
- **Actual:** 200 `{sent: true}`.
- **Evidence:** `artifacts/api/duplicate-email-case.json`.
- **Suspected file:** `backend/src/routes/auth.ts` (send-otp / register; no lower-casing).
- **Protected:** no.

#### BUG-022: Assignment API accepts wrong types and 500s on a huge id
- **Platforms:** API.
- **Repro:** `POST /api/assignments` with `estimatedMinutes: "abc"`; `PATCH /api/assignments/99999999999999999999/complete`.
- **Expected:** 4xx for both.
- **Actual:** 201 (invalid value stored) and 500.
- **Evidence:** `artifacts/api/validation-matrix.json`.
- **Suspected file:** `backend/src/routes/assignments.ts`.
- **Protected:** no.

#### BUG-023: "No school connected" is reported as HTTP 401, and web tells a never-linked student their "Session expired"
- **Platforms:** API, Web, Android.
- **Repro:** a new student skips Connect school, then opens Grades (web) or Today (mobile).
- **Expected:** a non-401 status (e.g. 409/424 `NO_SCHOOL_CONNECTED`) and copy like "Connect your school portal".
- **Actual:**
  - 401 `NO_SCHOOL_SESSION`, which also drives BUG-006's retry.
  - Web says "Session expired. Resync to load your grades again."
  - Mobile says "No active school session. Please log in to your school portal first."
- **Screenshots:** `artifacts/mobile/p5-web-grades.png`, `artifacts/mobile/p5-mobile-today.png`. Data: `artifacts/api/no-hac-grades-status.json`.
- **Suspected files:** `backend/src/integrations/grades/gradesRouter.ts` (L287, L398), `app/(app)/grades/page.tsx`.
- **Protected:** gradesRouter is in the HAC flow (yes). The copy fix is not.

#### BUG-024: Backend writes raw school-portal pages, including the demographic page, to disk during normal use
- **Platforms:** API (prod disk, if writable).
- **Repro:** link HAC and open Classwork, Transcript or Schedule.
- **Expected:** no PII on disk or in logs.
- **Actual:**
  - `backend/src/debug_*.html` files are created.
  - In this run they held the fake HAC page only; they were deleted in cleanup.
  - The same code produced BUG-002's committed files.
  - The HAC login route also logs the school username in plain text (`HAC login parsed: { username: … }`, and "Auto-assigned DEV role … for HAC user: …"). QA redacted these lines in its local copy of the log.
- **Suspected file:** `backend/src/integrations/grades/hacClient.ts` (`dumpDebugHtml` L40; calls at L847, L1059, …).
- **Protected:** **YES**.

#### BUG-025: The public demo login (the `MF_TEST_EMAIL` account) is a full student account with social features
- **Platforms:** API, prod.
- **Repro:** read `backend/src/lib/demoAccount.ts`: the email at L8 and the password literal at L9.
- **Expected:** a shared, public login can't post to the student feed or marketplace or be messaged by other users; or its password comes from env.
- **Actual:**
  - The code calls the credentials "intentionally not secret" and creates a normal STUDENT, so anyone on the internet can post as "Test Student" in a minors' social feed.
  - This is the same address the QA brief calls `MF_TEST_EMAIL`.
  - `ensureDemoAccount` sets the password only on create, and the password supplied in `qa/.env.test` differs from the source literal. Prod rejected the supplied one, which suggests prod still uses the public literal. Not tried: it was not a credential supplied for this run.
- **Suspected file:** `backend/src/lib/demoAccount.ts`.
- **Protected:** no.

#### BUG-026: SSRF guard is check-then-use (DNS rebinding)
- **Platforms:** API.
- **Repro (code):** `ssrfGuard` resolves the hostname and checks the IP; axios then resolves again when connecting. A rebinding host can return a public IP first and a private IP second.
- **Expected:** connect to the IP that was validated, by pinning a `lookup`.
- **Actual:** two independent resolutions.
- **Suspected files:** `backend/src/lib/ssrfGuard.ts`, `backend/src/integrations/grades/hacClient.ts`.
- **Protected:** partly (HAC flow).

#### BUG-027: `prisma migrate deploy` cannot build a fresh database
- **Platforms:** infra (new environments, disaster recovery).
- **Repro:** run `prisma migrate deploy` against an empty Postgres.
- **Expected:** a complete schema.
- **Actual:** the first migration uses SQLite `AUTOINCREMENT` and fails. QA had to use `prisma db push --skip-generate` on the local DB.
- **Suspected file:** `backend/prisma/migrations/20260601032048_init/migration.sql` (33 migrations total).
- **Protected:** no.

#### BUG-028: Mobile: the GPA Overview card's gradient fills only part of the card, and text spills off it
- **Platforms:** Android stand-in (react-native-web). **Verify on a device:** this may be web-only rendering of the gradient.
- **Repro:** open the Grades or Today tab.
- **Expected:** the gradient fills the whole rounded card.
- **Actual:**
  - The purple fill is a hard-edged rectangle covering about 65% of the card's width.
  - The "Portal" and "Re-sync" pills and the error text sit half on, half off it.
  - Much worse in landscape.
- **Screenshots:** `artifacts/mobile/m5-tab-grades.png`, `artifacts/mobile/m10-tab-today-landscape.png`.
- **Suspected file:** `nextstep-mobile/src/components/grades/GpaOverviewCard.tsx`.
- **Protected:** no.

#### BUG-029: Mobile shows no GPA where web shows one (same account)
- **Platforms:** Android stand-in vs Web.
- **Repro:** a student with stored courses but no live portal session opens Today (mobile) and Dashboard (web).
- **Expected:** the same GPA.
- **Actual:**
  - Web shows 4.17 / 3.67 (profile GPA fallback).
  - Mobile shows "No average yet · 0 courses": it only calls `/integrations/grades/gpa`.
- **Screenshots:** `artifacts/mobile/p5-web-dashboard.png` vs `artifacts/mobile/p5-mobile-today.png`. Data: `artifacts/mobile/p5-parity.json`.
- **Suspected files:** `nextstep-mobile/src/screens/DashboardScreen.tsx` (L105), `app/(app)/dashboard/page.tsx` (L386–405).
- **Protected:** no (display only).

#### BUG-030: Per-IP rate limits can be bypassed by changing `X-Forwarded-For` (local; verify prod topology)
- **Platforms:** API.
- **Repro:** hit `/api/auth/login` until it returns 429, then change the `X-Forwarded-For` header.
- **Expected:** still limited.
- **Actual:** the limit resets (400 validation response instead of 429).
- **Note:**
  - Locally, Next dev forwards the browser's header and the backend uses `trust proxy 1`.
  - In prod (Vercel → backend) the trusted hop may be Vercel's, which would be safe. Confirm.
- **Evidence:** `artifacts/api/rate-limits.json`.
- **Suspected file:** `backend/src/app.ts` (`trust proxy`, rate limiter key).
- **Protected:** no.

### P3: cosmetic or minor

| ID | Title | Platforms | Repro → expected vs actual | Evidence | Suspected file | Protected |
|---|---|---|---|---|---|---|
| BUG-031 | Web signup accepts a 6-character password, but the API requires 8 | Web | Sign up with a 7-char password → expected: client says "at least 8"; actual: client allows it (placeholder "At least 6 characters"), and the API rejects it at the final step, after OTP (code review) | `artifacts/api/register-validation.json` | `app/login/LoginForm.tsx` L203, L450 | no |
| BUG-032 | "Display name already taken" appears only at the last signup step | Web | Reuse a display name → expected: inline check on the first step; actual: error after OTP and consent | `artifacts/web/web-desktop/signup-consent.png` | `app/login/LoginForm.tsx`, `backend/src/routes/auth.ts` | no |
| BUG-033 | Dashboard tile says "0 courses" while 6 courses exist (low confidence: seeded semester string) | Web | Seed 6 courses → tile reads "3.67 / 3.33 · 0 courses, Fall 2026" | `artifacts/web/web-desktop/dashboard-seeded-gpa.png`, `gpa-dashboard-vs-api.json` | `app/(app)/dashboard/page.tsx` | no |
| BUG-034 | Mobile AI chat header says "Online and ready" while requests fail | Android | Force a chat 500 → the message bubble shows "I had trouble connecting just now", but the header stays "Online" | `artifacts/mobile/m7-ai-chat-forced-500.png` | `nextstep-mobile/src/screens/AIChatScreen.tsx` | no |
| BUG-035 | Slow 3G: dashboard usable only after about 26 s | Web (all) | CDP 400 kbps / 400 ms latency → 26.3–26.5 s (dev server; re-measure on a prod build) | `artifacts/web/*/slow3g.json`, `slow3g-dashboard-early.png` | Next bundle and dashboard data fan-out | no |
| BUG-036 | `calculateGpa` edge cases | API | Negative credits give GPA 10.0; NaN credits give null; lowercase `a` and `'A '` are ignored; course type `'ap'` or `'KAP'` is treated as STANDARD | `artifacts/api/gpa-edge-cases.json` | `backend/src/lib/gpa.ts` | **YES** |
| BUG-037 | Cross-user DELETE college / mark-notification-read return 200 although nothing changes | API | User B calls `DELETE /colleges/<A's id>` and `POST /notifications/<A's id>/read` → expected 404; actual 200 (A's data is intact) | `artifacts/api/idor-matrix.json`, `idor-integrity.json` | `backend/src/routes/colleges.ts`, `notifications.ts` | no |
| BUG-038 | Unknown API routes return Express's HTML "Cannot GET …" page (prod too) | API, prod | `GET /api/<nonexistent>` → expected JSON 404 envelope; actual Express default HTML (no stack trace) | `artifacts/prod/prod-headers-and-errors.json` | `backend/src/app.ts` (no 404 handler) | no |
| BUG-039 | Access JWT stays valid for up to 15 min after logout | API | Logout, then reuse the access token → 200 until expiry (refresh token is revoked correctly) | `artifacts/api/logout-access-token.json` | `backend/src/middleware/auth.ts` | **YES** (JWT) |
| BUG-041 | Demo account (`MF_TEST_EMAIL`): canned portal GPA disagrees with its own courses | API, Web, Android | Sign in as the demo account → portal GPA (web tile, mobile Today/Grades) is a hardcoded 3.90 / 3.60, while `GET /grades` and `/students/me` compute 3.967 / 3.55 from the same 6 demo courses | `artifacts/mobile/p5-mf-demo-parity.json` | `backend/src/integrations/grades/demoGradesData.ts` (`demoGpa`, L100) | no |
| BUG-040 | The Expo web build cannot stay signed in | Mobile web only | The web build sends `X-Client-Platform: web` → cookie mode → the app never stores a token, and the next request is 401 (QA rewrote the header to test screens) | `artifacts/mobile/m1-cold-launch.png` | `nextstep-mobile/src/api/client.ts` | no |

---

## 3. Feature coverage

PASS / FAIL (bug IDs) / n/a / NT = not tested. "Web mobile" = Pixel 7 and iPhone-14-viewport runs (same results on both). "Android" = Expo app on react-native-web at Pixel 7 size.

| # | Feature | API | Web desktop | Web mobile | Android |
|---|---|---|---|---|---|
| F01 | Landing | n/a | PASS (prod signed-out PASS) | PASS · contrast FAIL (018) | n/a |
| F02 | Signup | PASS validation/happy path · FAIL case-dup (021) | PASS (UI signup) · P3 031/032 | PASS | FAIL (007) |
| F03 | Login / logout / refresh | PASS refresh, logout, lockout, authn matrix · FAIL enumeration (011) | PASS login, httpOnly cookie, logout, double-click · FAIL 011 | same as desktop | PASS relaunch keeps session · FAIL 011 |
| F04 | Password reset | PASS reset end-to-end · FAIL 012 | FAIL 012 | FAIL 012 | NT |
| F05 | Email verification | PASS (junk rejected) | n/a | n/a | n/a |
| F06 | Consent / DOB / restriction | PASS | PASS (3 consent boxes required) | PASS | FAIL (007) |
| F07 | OAuth | PASS (clean error when not configured) | NT | NT | NT |
| F08 | Account deletion | PASS (password required, data removed; 145 cleanup deletions) | NT (UI) | NT | NT |
| F09 | HAC connect / status / unlink | FAIL valid link (005), escalation (001) · PASS wrong-creds 401, encryption at rest (fake link), unlink | PASS error states (guarded) · FAIL double login (006) | same as desktop | PASS clean errors · FAIL 006 |
| F10 | Current grades | NT live HAC · PASS demo data (6 courses) | PASS (demo: 6/6 courses) · empty-state copy (023) | PASS empty state | PASS (demo: 6/6 courses) · copy (023) |
| F11 | Grade sub-views | NT live HAC (demo data served) | PASS 8/8 render (demo) | NT | PASS 8/8 open, no red box (demo) |
| F12 | GPA | FAIL (010) | PASS web = mobile for a linked/demo account (3.90/3.60) · FAIL vs API (010) | same | PASS (demo) · FAIL unlinked (029) |
| F13 | What-if simulator | FAIL scale differs (010) | PASS renders | PASS | PASS opens (demo); scale compared in API |
| F14 | PowerSchool | PASS validation only | NT | NT | NT |
| F15 | Planner (+Canvas validation) | PASS CRUD, 409 on double submit | PASS (double-click → 1 row) | PASS | PASS (create on mobile; parity both ways) |
| F16 | Dashboard / Today | FAIL 401 semantics (023) | PASS · P3 033, 035 | PASS · 015 offline | PASS · FAIL 029, layout 028 |
| F17 | Colleges search / list | FAIL search 500 (016) · PASS add/score/delete | FAIL 016, critical axe 018 | same | PASS (saved list parity) |
| F18 | Admissions score + insights | PASS (Likely/Possible/Reach/Far Reach; insights 503 clean, not cached on failure) | PASS (mocked insights) | PASS | NT |
| F19 | Roadmap + insights | PASS | PASS | PASS | PASS (card renders; not opened) |
| F20 | AI chat | FAIL raw 500 (019) | PASS (empty prompt blocked, forced 500 handled) | PASS | PASS · P3 034 |
| F21 | AI activity / autonomous consent | PASS | PASS (smoke, no axe issues) | PASS | n/a |
| F22 | Settings / profile | PASS (mass assignment blocked) | PASS (persists across reload) | PASS | PASS (grade level parity) |
| F23 | Notifications | PASS · P3 037 | NT | NT | NT |
| F24 | Study feed | PASS post/like/comment/search · FAIL profile leak (004) | PASS smoke | PASS | PASS (Study tab renders) |
| F25 | Study sets | FAIL delete after game (020) | FAIL critical axe (018) | same | PASS (Study tab renders) |
| F26 | Live games | PASS | PASS smoke · contrast (018) | same | NT |
| F27 | Classrooms | PASS (teacher creates, student joins) | PASS smoke · contrast (018) | same | n/a |
| F28 | Counselor link (student side) | PASS endpoints respond | NT | NT | PASS (card renders) |
| F29 | Marketplace | PASS (no 500s) | PASS smoke · contrast (018) | same | n/a |
| F30 | Parent portal | PASS (no read without verified link) | NT | NT | n/a |
| F31 | Teacher portal | FAIL (008) | NT | NT | n/a |
| F32 | Counselor portal | FAIL (003) | NT | NT | n/a |
| F33 | Admin | PASS 403 for students · FAIL reachable via 001 | NT | NT | n/a |
| F34 | Cron | PASS (secret required) | n/a | n/a | n/a |
| F35 | Health / version | FAIL (014) · PASS version | n/a | n/a | n/a |
| F36 | ClassLink (protected, dormant) | PASS unauth → 401 only; not exercised | n/a | n/a | n/a |
| F37 | Canvas outside Planner (out of scope) | PASS unauth → 401 only; not exercised | n/a | n/a | n/a |

**Production smoke (read-only, `MF_TEST_EMAIL` only):**
- HTTPS redirect: PASS (308 → https).
- HSTS: PASS.
- CSP / XFO / nosniff on web pages: FAIL (BUG-013).
- Error responses (unknown route, malformed JSON, bad token, `.env`, `.git/config`, source maps): no stack traces or env values. PASS; `/api/health` leaks the DB host (BUG-014).
- Signed-out walk (public pages render; 12 protected pages redirect to `/login`): PASS.
- Authenticated walk: **blocked**. Prod rejected the `MF_TEST_EMAIL` password ("Invalid email or password. 4 attempts remaining before lockout.").
  - The stored value parses cleanly (no whitespace, quotes or CR).
  - Exactly one attempt was made.
  - The spec now refuses to retry unless `QA_PROD_LOGIN_RETRY=1` is set.
  - Screenshot: `artifacts/private/prod/01-after-login.png` (local only).

---

## 4. Parity mismatches (web vs mobile)

Two accounts, both local:
- a qa+ account with a seeded transcript, a saved college and a default profile (`mobile/web/02-parity.spec.ts`, `artifacts/mobile/p5-parity.json`);
- `MF_TEST_EMAIL`, which is the app's demo account (`mobile/web/03-demo-account-parity.spec.ts`, `artifacts/mobile/p5-mf-demo-parity.json`). For it, the grades router serves canned HAC-shaped data and refuses HAC login, so the full grades UI ran with zero HAC traffic.

| Item | Web | Mobile | Match? |
|---|---|---|---|
| GPA (3-course transcript) | 4.17 / 3.67 (dashboard) | none: "No average yet · 0 courses" | **NO** (BUG-029) |
| GPA source | dashboard = `students/me` (impl B); `/grades` = `lib/gpa` (A); what-if = C | Today/Grades = HAC transcript only (D); simulator = C | **NO** (BUG-010) |
| Grade list (not linked) | "Three classes" in header, cumulative "-", "Session expired. Resync…" | "0 courses", "No active school session…" | **NO** (wording and course count; BUG-023) |
| Planner: create on web → shows on mobile | created through UI (1 row) | visible | yes |
| Planner: create on mobile → shows on web | n/a | created through UI (1 row) | yes (visible on web) |
| Saved colleges | list shows the college | "My colleges · 1 college saved" and list shows it | yes |
| Profile: grade level | "9th grade" | "Grade 9" | yes (format differs) |
| Post-signup landing | dashboard | "Confirm your date of birth" | **NO** (BUG-007) |
| HAC wrong-password behaviour | 2 HAC posts per tap | 2 HAC posts per tap | same (both wrong: BUG-006) |
| Login error text | reveals attempts left | reveals attempts left | same (both wrong: BUG-011) |
| `MF_TEST_EMAIL` (demo account, local): GPA | 3.90 / 3.60 (dashboard and Grades) | 3.900 / 3.600 (Today and Grades) | yes |
| `MF_TEST_EMAIL`: grade list | 6/6 courses | 6/6 courses | yes |
| `MF_TEST_EMAIL`: grade sub-views | 8/8 render (classwork, report card, progress, transcript, schedule, attendance, contact, what-if) | 8/8 open | yes |
| `MF_TEST_EMAIL`: planner both ways | created on web → seen on mobile | created on mobile → seen on web | yes (items deleted afterwards) |
| `MF_TEST_EMAIL`: profile | "Test Student", "12th grade", "Class of 2027" | "Test Student", "Grade 12", "Class of 2027" | yes |
| `MF_TEST_EMAIL`: saved colleges | none saved on the account | none | yes (nothing to compare) |
| `MF_TEST_EMAIL` in **prod** | — | — | **not tested** (prod rejected the supplied password) |
| HAC-linked qa+ account parity | — | — | **not tested** (valid HAC link failed: BUG-005) |

---

## 5. GPA spot-check data (for Sai to verify by hand)

### 5a. Fabricated 6-course transcript (no real student data)

| Course | % | Letter | Credits | DB `courseType` | Simulator level | lib pts (A) | simulator pts (C) |
|---|---:|---|---:|---|---|---:|---:|
| AP Calculus BC | 95 | A | 1 | AP | AP | 5.0 | 5.0 |
| KAP English 10 | 92 | A | 1 | HONORS | KAP | **4.5** | **5.0** |
| Chemistry | 85 | B | 1 | STANDARD | Regular | 3.0 | 3.0 |
| Dual Credit Government | 88 | B | 0.5 | DUAL_CREDIT | Dual Credit | **3.0** | **3.5** |
| Spanish III | 75 | C | 1 | STANDARD | Regular | 2.0 | 2.0 |
| Athletics | 98 | A | 0.5 | STANDARD | Regular | 4.0 | 4.0 |

| Implementation | Where it shows | Weighted | Unweighted | How it computes |
|---|---|---:|---:|---|
| A `backend/src/lib/gpa.ts calculateGpa` | `GET /grades`, counselor view, AI agent tools | **3.600** | **3.300** | credit-weighted: (5+4.5+3+1.5+2+2)/5 credits; unweighted (4+4+3+1.5+2+2)/5 |
| B `backend/src/routes/students.ts computeGpa` | web dashboard tile (`/students/me`) | **3.667** | **3.333** | equal weight per course, +1.0 AP/IB, +0.5 Honors/Dual, cap 5: (5+4.5+3+3.5+2+4)/6 |
| C what-if simulator (web `lib/whatIf`, mobile `constants/gradeScale.ts`) | Grades → What-If (both apps) | **3.750** | **3.333** | equal weight, Regular 4 / KAP 5 / AP 5 / Dual Credit 4.5: (5+5+3+3.5+2+4)/6 |
| D `gradesRouter /integrations/grades/gpa` | mobile Today/Grades, web when linked | not testable | — | HAC transcript GPA (needs a live HAC session) |

**Questions for Sai, against a real Katy ISD transcript:**
1. Does KAP get 5.0 like AP, or 4.5?
2. What is a Dual Credit B worth?
3. Does Katy weight by credits (0.5-credit courses), or count every course equally?
4. Which of A, B or C matches HAC's own weighted GPA?

### 5b. Parity transcript (3 courses, all 1 credit)
AP Calc BC A (95), KAP English 10 A (92), Chemistry B (85):
- A = B = 4.167 weighted / 3.667 unweighted.
- Web tile showed 4.17 / 3.67; mobile showed no GPA (BUG-029).

### 5c. `MF_TEST_EMAIL` demo transcript (+/- letters, all 1 credit)
AP English Language A- (92) · AP Calculus BC B+ (88) · U.S. History A (95) · Spanish III B (83) · Honors Chemistry B+ (87) · Physical Education A (98).
- `lib/gpa.ts` and `/students/me`: weighted **3.967** = (4.7 + 4.3 + 4.0 + 3.0 + 3.8 + 4.0) / 6; unweighted **3.55** = (3.7 + 3.3 + 4.0 + 3.0 + 3.3 + 4.0) / 6.
- Canned portal GPA shown in both apps: 3.90 / 3.60 (BUG-041).
- For Sai: does Katy ISD use +/- letters (A- = 3.7) at all, or the numeric average?

### 5d. Malformed inputs to `calculateGpa` (`artifacts/api/gpa-edge-cases.json`)

| Input | Output |
|---|---|
| no courses | null |
| negative credits | **10.0** weighted / 8.0 unweighted |
| 0 credits | null |
| NaN credits | null |
| numeric grade "95" instead of a letter | ignored |
| `a` (lowercase) | ignored |
| `"A "` (trailing space) | ignored |
| `courseType: "ap"` | treated as STANDARD |
| `courseType: "KAP"` | treated as STANDARD |

---

## 6. Not tested, and why

| Area | Why | What was done instead |
|---|---|---|
| Android emulator: all 13 Maestro flows, `adb logcat`, native crashes (P0 class) | The container has no `/dev/kvm` and no Android SDK, so no emulator can run | Flows written in `mobile/maestro/` (README has the `expo run:android`, `maestro test` and `adb logcat` commands). The same screens were exercised through the Expo web export (`mobile/web/`) |
| Real iOS / Safari / WebKit | WebKit not installed; no iOS | "iPhone 14" = viewport and UA on Chromium |
| Mobile flows 9 (background 30 s), 12 (keyboard over inputs), native rotation, real airplane mode, pull-to-refresh | Native-only behaviours | Rotation: `app.json` locks portrait (the web export was rotated anyway → BUG-028). Offline: browser offline mode (session survives; offline banner shown on Today) |
| Real HAC grades, real sub-view data, HAC transcript GPA | Valid HAC link failed 2/2 (BUG-005); budget of 3 spent | Fake HAC server for link, encryption, unlink and escalation; GPA with a fabricated transcript; every grades screen on web and mobile rendered with the demo account's canned data |
| Auto-relogin storm (BUG-009) | Would spend real HAC logins | Code review only |
| `MF_TEST_EMAIL` in prod (authenticated) | It is the app's built-in public demo account (`backend/src/lib/demoAccount.ts`). Prod rejected the supplied password, which differs from the literal in source (not tried) | Signed-out prod walk and header/error checks. Locally (provisioned with the supplied password) the full web↔mobile parity ran, see §4 |
| Authenticated prod page walk | Same | — |
| AI output quality (chat, insights, study plan, roadmap) | No AI provider key in the QA env. The app uses OpenRouter / NVIDIA NIM / Gemini, not Anthropic | Failure handling only, ≤ 3 calls per endpoint |
| Admissions FastAPI service | Does not exist; scoring is in-process TypeScript | Scores and labels tested via `/colleges` |
| PowerSchool login, ClassLink, Canvas sync | No credentials / protected / Canvas scoped to Planner | Input validation only; unauth → 401 |
| Email and push delivery (OTP, welcome, reset) | No email provider configured locally | OTP and reset tokens read from the server log |
| Real Google / Microsoft OAuth | Not configured locally | Clean-error check |
| Teacher / counselor / parent / admin web UIs | Time; the API layer showed the blocking issues | API-level role tests |
| Account deletion through the Settings UI | Covered via the API delete flow (same endpoint) | 145 accounts deleted through `DELETE /auth/account` |
| Performance or load beyond slow-3G | Out of scope for this pass | — |

**HAC traffic in full** (`artifacts/hac-budget.json`, `artifacts/logs/backend.log`):
- 3 login POSTs:
  - 22:47:34Z valid credentials → HAC 500
  - 22:51:31Z valid credentials → HAC 500
  - 22:53:17Z non-existent username → normal HAC page, app 401
- Non-login GETs (no credentials sent): 1 cookie-jar probe; 1 `/health/connectivity`; 1 login page plus its 3 JS files for diagnosis (stored in `artifacts/private/`).
- One extra TCP connection at 22:57:04Z had no matching login POST or relogin in the backend log.

---

## 7. Phase 7 cleanup record

- All 150 accounts in `artifacts/created-accounts.json` were printed, then deleted one at a time by exact email. Spec: `cleanup/01-delete-qa-accounts.spec.ts`; log: `artifacts/cleanup.json`.
  - 145 via the app's own delete flow (`DELETE /auth/account`).
  - 2 via an exact-email single-row delete on the local DB. These were locked out by the lockout test, so the app flow refused them.
  - 3 were already deleted by tests.
- Verification: every email returns 0 rows (case-insensitive check), and 0 `qa+` users remain.
- No account was ever created in prod.
- Runtime byproducts outside `qa/` were removed: 5 fake-HAC `backend/src/debug_*.html` files and the `nextstep-mobile/.expo/` export cache. Both are gitignored.
- Stopped: backend, Next dev, static server, ws-pg proxy, HAC forwarder, Postgres. No emulator was started.

---

## 8. Manual testing checklist (needs a human)

- [ ] Install on a real iPhone (TestFlight or Expo Go) and walk all five tabs.
- [ ] Install on a real Android phone. Run `qa/mobile/maestro/` and capture `adb logcat` (see that folder's README).
- [ ] Verify the §5 GPA spot-check numbers against an actual Katy ISD transcript.
- [ ] Read AI recommendation and chatbot outputs for tone and accuracy (would a high schooler trust this?).
- [ ] Check that push notifications and emails (password reset, welcome) actually arrive and look right.
- [ ] Test on a slow school Wi-Fi network.
- [ ] Have someone who has never seen the app sign up cold, and watch where they get stuck.
- [ ] (From this run) Link HAC with valid Katy credentials from a real device on a home network, to confirm or clear BUG-005.
- [ ] (From this run) Confirm the `MF_TEST_EMAIL` prod password. It is the public demo account; the supplied password was rejected (4 attempts left before lockout). Then rerun `npx playwright test --project=prod-smoke` with `QA_PROD_LOGIN_RETRY=1`.
