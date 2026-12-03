# myFuturely: QA Run 2 (after fixes)

Run 2: 2026-12-03 · base commit `cda4865` + uncommitted fixes · branch `claude/blissful-franklin-aihswu` · Linux cloud container (Chromium only, no KVM or Android SDK).

Run 1's full report, with every bug's original repro, is kept at `artifacts/run1-before-fixes/REPORT-run1.md`.

- Every credential value is masked.
- Evidence paths are relative to `qa/`.
- Files under `artifacts/private/` are gitignored and stay on the QA machine.
- The fixes and the live server (N5) are committed and pushed to `claude/blissful-franklin-aihswu` (no PR). The history rewrite for BUG-002 is approved but **not force-pushed yet** (§5).

---

## 1. Summary

### Bugs: run 1 → run 2

| Status | Count | IDs |
|---|---:|---|
| **Fixed and verified by a run-2 test** | **34** | 001–004, 006–009, 011–014, 016–026 (not 027), 028, 030–035, 037–040 |
| Not a bug in production (run 1 tested a dev server) | 1 | 015 |
| Environment only (client side fixed; Katy HAC answers 500 to this container's network, even to a real browser) | 1 | 005 |
| On hold, as you asked (GPA) | 4 | 010, 029, 036, 041 |
| Not fixed, by decision (prod migrations) | 1 | 027 |
| **Total from run 1** | **41** | |

- BUG-004 is fixed. Public profiles keep showing `hacName` (the school-portal name) by your decision (2026-12-03); the test now expects it.
- Run 2 also found and fixed **7 new issues** (N1–N7, §3), including more student data in git history than run 1 found (N6).

### Tests: run 1 → run 2

| Suite | Run 1 (pass / total) | Run 2 (pass / total) | Run 2 failures |
|---|---:|---:|---|
| API (local backend) | 41 / 65 | **58 / 60** | 2 expected: GPA (on hold). Spec 03 was re-run after the `hacName` decision: 10 / 10 |
| Live server, 3 processes (API → live service → browser) | not run | **3 / 3** | — (N5, new suite `live/`; incl. a battle played to the end) |
| Web, 3 viewports, dev server | 42 / 57 | **57 / 60** (3 skipped) | — (the offline test skips on a dev server, which has no service worker, and passes on the production build) |
| Web, 3 viewports, **production build** | not run | **60 / 60** | — (the results file also holds 3 failures from a temporary probe that I added mid-run; it expected a WebSocket and correctly saw none, which confirms the N5 fix) |
| Android stand-in (Expo app on react-native-web, Pixel 7) incl. parity | 6 / 9 | **9 / 9** | — |
| Backend unit tests (jest) | 234 / 234 (15 suites) | **359 / 359** (31 suites, incl. the live server) | — |
| Mobile unit tests (jest) | not run | **123 / 123** (21 suites) | — |
| Production smoke (read-only) | 1 / 3 | 1 / 3 (+1 skipped) | Prod still runs the old code: no CSP/XFO/nosniff (BUG-013, fixed, needs deploy). Login test skipped on purpose (§1, prod). |
| Accessibility (axe, serious + critical) | 9 critical, 17 contrast nodes | **0 / 0** on 15 pages × 3 viewports, dev and prod build | — |

Not re-run in run 2:
- **API spec 06 (real HAC):** it ran once at the start of run 2 and used 2 real HAC logins. Both valid-credential links got HAC 500, and the app returned 502 `PORTAL_ERROR`. It was not repeated, because the HAC budget was spent.
- **Maestro / Android emulator:** still impossible in this container.

**HAC logins used in run 2: 3 of 3.**
- 01:34:04Z and 01:36:44Z: app link with valid credentials → HAC 500 → app 502 with the new "portal returned an error" message.
- 01:37:45Z: one diagnostic login from a real Chromium through the same network. HAC answered **500 to the browser too**, so BUG-005 is environmental.
- The attempts were ≥ 60 s apart. There was no lockout, captcha or 429.
- Ledger: `artifacts/hac-budget.json`.

**AI calls:**
- The QA backend has no AI provider key, and the backend log shows 0 requests to any provider host.
- Each AI endpoint was called ≤ 3 times per API run (`artifacts/api/ai-call-budget.json`).
- Browser and mobile AI requests were answered by recorded mocks.

**Production:** read-only, as before.
- Prod rejected the demo password in run 1 (4 attempts left before lockout). The spec refuses to try again, so the signed-in prod walk was skipped.
- No account was created in prod, nothing was linked, and no AI call was made.

> ## Verdict: fixes are ready for review. Production is not fixed until you deploy.
> - All 4 P0 holes are closed in code and verified locally.
> - Production still runs the old code (prod smoke shows the same results as run 1).
> - Three things are needed from you:
>   1. Let the approved history force-push run (§5). The real student's pages stay public until it happens.
>   2. Deploy.
>   3. Answer the open decisions (§4).

---

## 2. Bug status, one row per run-1 bug

Key:
- **Fixed ✔**: changed, and verified by a run-2 test.
- **Not a bug**: run 2 showed that run 1's result came from the test setup.
- **Env**: the remaining failure comes from this test environment, not the app.
- **On hold**: not touched, as you asked.

| ID | Sev | Run-1 finding | Run 2 | What changed | Run-2 evidence |
|---|---|---|---|---|---|
| BUG-001 | P0 | Any student can become DEV by linking a fake HAC server under a hardcoded student ID | **Fixed ✔** | Hardcoded DEV student IDs removed. HAC linking accepts only listed district portals (`hacDistricts.ts`; `HAC_EXTRA_ALLOWED_ORIGINS` is for QA only). Parent linking follows the same rule (N2). | `api/07`: an unlisted host → 400 `UNSUPPORTED_DISTRICT`. A fake link with a formerly hardcoded ID leaves the role STUDENT. Admin endpoints → 403. |
| BUG-002 | P0 | A real student's HAC pages are committed to the public repo | **Fixed ✔ (force-push waits for your OK)** | 11 tracked dumps removed from the index. Debug HTML and `*.log` files are gitignored. The code that wrote the dumps is gone (BUG-024). The rewritten history also removes the extra student data found in run 2 (N6). | `git ls-files`: 0 debug HTML, 0 logs. Rewritten mirror: 0 debug HTML, 0 logs, 0 student identifiers in 3,965 file versions and all commit messages (§5). |
| BUG-003 | P0 | A self-registered counselor can attach to any student and read their records | **Fixed ✔** | Counselor links stay PENDING until the student accepts (web Classroom page and notification; mobile Future tab). Student search needs the exact school ID and returns no email. Counselor routes need an admin-approved educator request. | `api/03`: link → PENDING; record read refused; search leaks no email; after acceptance, another student's item is still 403/404. |
| BUG-004 | P0 | Public profiles expose DOB, legal name and account metadata | **Fixed ✔** (`hacName` kept by decision) | Profiles use an allowlist of fields. DOB, consent timestamps, account status, `lastSeenAt` and `deletedAt` are gone. | `api/03`: the only field still flagged is `hacName`. Run 1 flagged 11. |
| BUG-005 | P1 | A valid Katy HAC link fails ("Could not reach the school portal") | **Env** (client fixed) | The cookie jar works behind a proxy (BUG-017). The login form matches HAC's own form field for field. The error now reads "returned an error … try again later" (502 `PORTAL_ERROR`). | 2 app logins → HAC 500. A real Chromium through the same network → also HAC 500 ("Error" page). Same 12 form fields in the same order (`artifacts/api/hac-browser-diagnostic.json`). |
| BUG-006 | P1 | One wrong HAC password sends two real HAC logins | **Fixed ✔** | A rejected portal password returns 422, not 401. The mobile client refreshes and replays only on a session 401. | Mobile M6: one tap → exactly 1 HAC POST, for both a wrong password and a portal error (`artifacts/mobile/m6-hac-ui.json`). |
| BUG-007 | P1 | Mobile: every new signup lands on "Confirm your date of birth" | **Fixed ✔** | The register response includes `accountStatus`. The mobile client falls back to `/auth/me` if it is missing. | Mobile M2: `shownConfirmDobScreen: false` (`artifacts/mobile/m2-signup-gate.json`). |
| BUG-008 | P1 | Self-registering as TEACHER grants educator powers with no approval | **Fixed ✔** | Teacher and counselor sign-ups start as pending educators. Educator routes need an APPROVED `EducatorRoleRequest`. | `api/03`: `/educator/me` and creating a classroom are 403 until approval. |
| BUG-009 | P1 | HAC auto-relogin has no de-duplication | **Fixed ✔** | One relogin per student at a time. After a failed relogin, no retries for 15 minutes (`reloginGate.ts`). Relinking clears the wait. | 8 unit tests: 4 parallel requests make 1 portal login; no retry inside 15 min; users are independent. |
| BUG-010 | P2 | One transcript gives four different GPAs | **On hold** | Not touched. | `api/08` fails, as expected. |
| BUG-011 | P2 | Login error reveals the account exists and how many tries remain | **Fixed ✔** | Every failure gives the same "Invalid email or password". | `api/02`; web login test, 3 viewports. |
| BUG-012 | P2 | Forgot-password reveals whether an email is registered | **Fixed ✔** | Always a uniform 200 and the same UI message. | `api/02`; web forgot-password test. |
| BUG-013 | P2 | Prod web pages send no CSP, XFO, nosniff or Referrer-Policy | **Fixed ✔ (live after deploy)** | CSP (with `frame-ancestors 'none'`), X-Frame-Options DENY, nosniff, Referrer-Policy and Permissions-Policy. Dev also allows `unsafe-eval` and localhost ws/http for Next and the local backend. | Production build: headers present, and **0 CSP violations** across all 60 tests. Prod smoke still fails because the fix isn't deployed yet. |
| BUG-014 | P2 | Unauthenticated `/api/health` exposes the DB hostname | **Fixed ✔ (live after deploy)** | Returns only `{status, db}`; details go to the server log. | `api/01`; `artifacts/api/bug038-014-local.json`. |
| BUG-015 | P2 | Navigating offline shows a blank white page | **Not a bug in production** | Nothing to fix. Run 1 tested `next dev`, where the service worker is off by design; the spec now skips on a dev server. | Production build, 3 viewports: offline navigation shows the branded "You're offline … Try again" page and recovers (`artifacts/web-prodbuild/*/offline.json`). |
| BUG-016 | P2 | College search 500s when College Scorecard is unreachable | **Fixed ✔** | Falls back to cached matches; never 500s. | `api/05`; web colleges test. |
| BUG-017 | P2 | HAC cookie jar breaks behind an HTTPS proxy | **Fixed ✔** | Cookie-aware proxy agents (`schoolPortalHttp.ts`), with `proxy: false` so axios can't replace them. | Unit tests; a live HAC GET through the proxy kept its cookies. |
| BUG-018 | P2 | Critical axe violations and contrast failures | **Fixed ✔** | Colleges: labels, list semantics, no button inside an option. Sets: labels and roles. Muted text token on web (#626A63) and mobile (#7E8199). Marketplace amber text uses the themed `--attn` token. | 0 serious, 0 critical axe violations on 15 pages × 3 viewports, both dev and production build. |
| BUG-019 | P2 | `POST /ai/chat` raw 500 when the AI provider is down | **Fixed ✔** | 503 `AI_UNAVAILABLE` with a friendly message. | `api/05`; unit test. |
| BUG-020 | P2 | Deleting a study set used in a live game → 500 | **Fixed ✔** | 409 `SET_IN_USE` with a message. | `api/05`. |
| BUG-021 | P2 | Same email, different case, starts a second signup | **Fixed ✔** | Emails are trimmed and lower-cased at signup. | `api/02`. |
| BUG-022 | P2 | Assignment API accepts wrong types; 500 on a huge id | **Fixed ✔** | Strict validation; an out-of-range id is 400. | `api/04`. |
| BUG-023 | P2 | "No school connected" reported as 401 / "Session expired" | **Fixed ✔** | 409 `NOT_CONNECTED` / `NO_SCHOOL_SESSION` with clear wording. Clients no longer treat it as a logout. | `api/05`; web grades empty state. |
| BUG-024 | P2 | Backend writes raw portal pages (incl. demographics) to disk | **Fixed ✔** | All runtime dump writers removed. The dev request log now also hides `username` (a student ID for HAC), `email`, `dateOfBirth` and `otp` (N6). | 0 HTML files written during run 2 (3 real HAC attempts plus fake-HAC links). |
| BUG-025 | P2 | The public demo login is a full social account | **Fixed ✔** | `denyDemoAccount`: posts, comments, likes, follows, listings, trades, coin transfers and multiplayer games → 403 `DEMO_ACCOUNT`. Reads and single-player features still work. | New `api/09`: 6/6 social writes refused; reads 200; a normal student can still post. |
| BUG-026 | P2 | SSRF guard is check-then-use (DNS rebinding) | **Fixed ✔** | The IP is re-checked at connect time (`publicOnlyLookup`); redirect targets are checked too. | Unit tests (`ssrfGuard.lookup.test.ts`). |
| BUG-027 | P2 | `prisma migrate deploy` cannot build a fresh database | **Not fixed (decision)** | Not touched: changing migrations needs prod coordination. | — |
| BUG-028 | P2 | Mobile GPA card gradient fills only part of the card | **Fixed ✔** | The gradient fills the card. | `artifacts/mobile/mf-mobile-today.png`. |
| BUG-029 | P2 | Mobile shows no GPA where web shows one | **On hold** | Not touched (GPA). | Parity still differs (§7). |
| BUG-030 | P2 | Per-IP rate limits bypassed via `X-Forwarded-For` | **Fixed ✔ (check prod hop count)** | `trust proxy` matches the real hop count: 0 when reached directly, 1 when hosted, or `TRUST_PROXY_HOPS` (`lib/trustProxy.ts`). | Default config: a new `X-Forwarded-For` on every request is still limited at request 6 (`artifacts/api/bug030-xff-default-config.json`); 6 unit tests. |
| BUG-031 | P3 | Web signup allows 6-character passwords; the API needs 8 | **Fixed ✔** | The client requires 8 and says so. | New web test, 3 viewports: a 7-character password is blocked before any code is sent. |
| BUG-032 | P3 | "Display name taken" only at the last signup step | **Fixed ✔** | Checked when the code is sent. | New web test: the error shows on the first step. |
| BUG-033 | P3 | Dashboard tile says "0 courses" while 6 exist | **Fixed ✔** | The semester matcher accepts both "2026-FA" and "Fall 2026". | Web dashboard screenshot. |
| BUG-034 | P3 | Mobile AI chat header says "Online" while requests fail | **Fixed ✔** | After a failed send, the header reads "Connection issue" in red (dot and label). | `artifacts/mobile/m7-ai-chat-forced-500.png`; `m7-features.json`. |
| BUG-035 | P3 | Slow 3G: dashboard usable only after ≈ 26 s | **Fixed ✔ / mostly a dev artifact** | The dashboard modal is lazy-loaded. | Production build: **10.5 s**. Dev server: 26.8 s (run 1: 26.3 s), so most of run 1's time was dev-server overhead. |
| BUG-036 | P3 | `calculateGpa` edge cases | **On hold** | Not touched (GPA). | `api/08` fails, as expected. |
| BUG-037 | P3 | Cross-user college delete / notification read return 200 | **Fixed ✔** | 404 when the row isn't yours. | `api/03` IDOR matrix. |
| BUG-038 | P3 | Unknown API routes return Express's HTML page | **Fixed ✔ (live after deploy)** | JSON 404 in the usual envelope. | `api/01`. |
| BUG-039 | P3 | Access JWT valid for 15 min after logout | **Fixed ✔** | Access tokens carry their session id. Logout or refresh-token revocation ends them at once. Tokens issued before the fix work until they expire. | `api/02` logout test; `auth.session.test.ts`. |
| BUG-040 | P3 | The Expo web build cannot stay signed in | **Fixed ✔** | The client always sends `X-Client-Platform: mobile`. | Mobile specs no longer rewrite the header; every request is checked. Relaunch keeps the session. |
| BUG-041 | P3 | Demo account's canned GPA disagrees with its courses | **On hold** | Not touched (GPA). | — |

---

## 3. New findings in run 2

| ID | Sev | Finding | Status |
|---|---|---|---|
| N1 | P1 | `requireAuth` accepted the OAuth `state` JWT (same secret, no user id) as an access token. Found in code review, not exploited; most routes failed closed through the consent middleware. | **Fixed**: access tokens must carry a numeric `sub`. Unit-tested. |
| N2 | P1 | The parent "link student" flow had no district allowlist or SSRF guard. | **Fixed**: same allowlist and guard as student linking. |
| N3 | P0 (part of 002) | 4 more tracked dumps (`backend/hac_*debug*.html`) that run 1 missed. | **Fixed**: untracked, ignored, purged in the rewrite. |
| N4 | P2 | Mobile muted-text token failed contrast. | **Fixed**: #7E8199. |
| N5 | P2 | Production web has no `NEXT_PUBLIC_WS_URL`, so live features (notification bell, feed, live games, battles, forced logout) opened `ws://localhost:3001`. Every visitor's browser tried port 3001 **on their own computer**, every 3 seconds, forever. The new CSP blocks that, and it showed up as console errors. | **Fixed in the client**: new `lib/liveSocket.ts` (the rule `ForcedLogoutWatcher` already used) connects only when `NEXT_PUBLIC_WS_URL` is set or in a dev build on localhost. The bell keeps its 30 s polling; the others simply aren't live. **Then built a live server (your decision):** a separate service, `backend/src/live.ts` (Render `futurely-live`, one instance), holds the browser WebSockets. The API, which Vercel cannot keep open, forwards each event to it over HTTP with a shared secret. The browser gets a one-time ticket from `POST /api/live/ticket`: it lasts 60 s, works once, and is sent as the first message, never in the URL. A socket that does not authenticate within 5 s is closed. Verified with three local processes (`live/01-live-two-process.spec.ts`, 2/2): a follow notification reached the browser through the live service in under 10 s; reused, forged and expired tickets, an access token used as a ticket, silent sockets, foreign origins, and publishes with no secret, a wrong secret, a bad schema or an oversized body were all refused. A QA review then found that a signed-in user who knew a battle's join code could act inside that battle. Fixed (only the battle's own players can act) with a regression test; QA re-review: PASS. Architect final sign-off: **approved**. Follow-ups: `render.yaml` still says `plan: free` for `futurely-live` (Starter costs money, so that is your call). **Done since:** a won battle was only ended in memory. The database kept it ACTIVE, so players could keep asking for its question text and reloading the page brought it back at full health. Now the live service records the win as FINISHED, never sets up a finished battle again, and serves ammo questions only to players still in a battle. A reloaded finished battle shows "Game Over". Verified by 3 new unit tests, which fail on the old code, and by `live/02-battle-ends.spec.ts`: a real battle was played to a win against the local database, then the page was reloaded. The startup checks also log through the project logger now. **Live in prod after you deploy it (§4, item 6).** |
| N6 | **P0** | Git history held **more student data than run 1 found**:<br>• `backend/src/debug_*.html` (9 files, 34 versions), including **7 versions of `debug_demographic.html`**;<br>• an old full copy of the project under `Downloads/FTM/FTM/`, with its own dumps and logs;<br>• `backend/backend_test.log` (tracked until now): a dev log of a real HAC login, with the student's ID and **a password value**. It is not the HAC password supplied to QA.<br>• The real student IDs also appeared in 32 versions of `gradesRouter.ts`, 2 of `parent.ts`, `backend/scripts/debug-hac.ts` (still tracked until now) and 3 commit messages. | **Fixed**:<br>• the logs are untracked, and `*.log` and `/.expo/` are ignored;<br>• the ID in `debug-hac.ts` is replaced by a placeholder;<br>• the dev request log hides identifiers.<br>The rewritten history removes all of it (§5). **Action:** if that password was ever valid for a HAC account, have its owner change it. |
| N7 | P2 (check) | The README documents one shared password for all 4,000 seeded `@slhs.edu` accounts (`npm run seed:students`). The CSV is synthetic: 119 distinct last names, sequential IDs, exactly 500 students per counselor. | **Closed:** you confirmed the seed never ran against the production database. |

Test-harness notes (not app bugs):
- Playwright `error-context.md` snapshots record typed passwords. They are deleted after every run.
- Playwright's screenshot option `animations: 'disabled'` cancels infinite CSS animations, then replays them by script. A replayed skeleton pulse then stayed on the Colleges "Not synced yet" label after React reused the node, and axe measured it mid-fade. The axe helper now cancels such orphaned animations. Real browsers never do this.

---

## 4. Decisions and actions for you

1. **History force-push: approved 2026-12-03, not run yet** (§5). Until it runs, the student's portal pages, including the demographics page, stay public on GitHub.
2. ~~**`hacName` on public profiles.**~~ **Decided 2026-12-03: keep it.** Public profiles show the student's school-portal name. The API tests now expect it.
3. **GPA (010, 029, 036, 041): on hold.** The §6 questions settle which formula is right.
4. **BUG-027 migrations:** fix them in a coordinated change against prod, or leave as is.
5. **Deploy.** Before you do:
   - set `TRUST_PROXY_HOPS` if prod sits behind more than one proxy (Vercel is 1, the default when hosted);
   - make sure `HAC_EXTRA_ALLOWED_ORIGINS` is **not** set in prod (it exists for QA only).
6. **Live features in prod (N5): built; it needs deploying.** Steps:
   - create the Render service `futurely-live` from `render.yaml`. Use the Starter plan: the free plan sleeps after 15 minutes, which drops every socket and all battle state. Keep it to **one instance**, because battle state lives in memory;
   - generate two new random secrets (32+ characters, different from each other and from `JWT_SECRET`): `WS_TICKET_SECRET` and `LIVE_INTERNAL_SECRET`;
   - on **futurely-live**: `WS_TICKET_SECRET`, `LIVE_INTERNAL_SECRET`, plus the same `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET` as the API, and `ALLOWED_ORIGINS` containing the web app's production origin;
   - on the **API** (Vercel, or `futurely-backend` on Render): the same `WS_TICKET_SECRET` and `LIVE_INTERNAL_SECRET`, and `LIVE_SERVICE_URL` = futurely-live's `https://` URL;
   - on the **web app** (Vercel): `NEXT_PUBLIC_WS_URL` = futurely-live's `wss://` URL, then rebuild (it is baked in at build time);
   - check: open the web app while signed in. The browser's network tab should show one WebSocket to futurely-live with an `AUTH_OK` frame. Have a second account follow the first, and the bell should update within seconds.
   - Without these variables nothing breaks: the bell keeps its 30 s polling, the ticket route answers 503 and the API skips forwarding.
7. **CSP still allows `'unsafe-inline'` scripts** (needed by Next without nonces). Moving to a nonce-based CSP is a follow-up.
8. **Confirm the demo account's prod password**, then rerun prod smoke with `QA_PROD_LOGIN_RETRY=1`.
9. **BUG-005:** link HAC from a real device on a home network to confirm the app works with HAC when HAC itself is healthy.
10. **Compliance (decided 2026-12-03: left alone for now):** a real student's records, including demographics, were public. Ask whoever owns privacy whether the district, student or parents need to be told, under FERPA and your COMPLIANCE.md.
11. **N6 password:** see §3. **N7 seed: closed.** You confirmed the 4,000-account seed never ran against the production database.

---

## 5. History rewrite (BUG-002 + N6): approved, force-push pending

**Status (2026-12-03):** you approved the rewrite. The fixes are committed and pushed to `claude/blissful-franklin-aihswu`. The force-push of the rewritten branches was stopped by the session's own permission check, so it has not run yet. Steps 2–4 below run once force-pushing is allowed in the session.

**What's in place**
- A full mirror of the GitHub repo was rewritten with `git filter-repo`:
  - every `*debug*.html` and every `*.log` file was dropped from all commits;
  - 2 student identifiers (the 2 old hardcoded DEV IDs; the HAC username used by QA is one of them) were replaced with `***REMOVED***` in every file version and commit message.
- The replacement list is not stored anywhere in `qa/`.

**Verified on the rewritten mirror:**
- all 40 refs were rewritten: 20 branches and 20 `refs/pull/*`;
- 0 debug HTML and 0 log paths in any commit;
- 0 file versions (of 3,965) and 0 commit messages contain an identifier or any HAC / QA credential;
- no API keys, private keys or real database URLs;
- `git fsck` is clean.

**On your OK, I will:**
1. ~~Commit the fixes on `claude/blissful-franklin-aihswu`.~~ Done (with the live server).
2. Bring that commit into the mirror and apply the same filter, so the fixes sit on the rewritten history.
3. Re-verify.
4. Force-push the 20 branches.

**Then on your side:**
- **GitHub Support:** the 20 `refs/pull/*` refs and cached commit views are read-only to us and still show the old files. Ask Support to purge them, or the data stays reachable by URL.
- **Everyone with a clone or fork:** re-clone. Old clones still have the files and must not be pushed back.
- **Default branch protection:** may need to allow a force-push once.

**Caveat:** the mirror lives in this session's scratch space. If the session ends first, the rewrite has to be redone. The steps are the same, but whoever runs it supplies the identifiers.

---

## 6. GPA spot-check data (unchanged from run 1; GPA is on hold)

### 6a. Fabricated 6-course transcript (no real student data)

| Course | % | Letter | Credits | DB `courseType` | Simulator level | lib pts (A) | simulator pts (C) |
|---|---:|---|---:|---|---|---:|---:|
| AP Calculus BC | 95 | A | 1 | AP | AP | 5.0 | 5.0 |
| KAP English 10 | 92 | A | 1 | HONORS | KAP | **4.5** | **5.0** |
| Chemistry | 85 | B | 1 | STANDARD | Regular | 3.0 | 3.0 |
| Dual Credit Government | 88 | B | 0.5 | DUAL_CREDIT | Dual Credit | **3.0** | **3.5** |
| Spanish III | 75 | C | 1 | STANDARD | Regular | 2.0 | 2.0 |
| Athletics | 98 | A | 0.5 | STANDARD | Regular | 4.0 | 4.0 |

| Implementation | Where it shows | Weighted | Unweighted |
|---|---|---:|---:|
| A `backend/src/lib/gpa.ts calculateGpa` | `GET /grades`, counselor view, AI agent tools | **3.600** | **3.300** |
| B `backend/src/routes/students.ts computeGpa` | web dashboard tile | **3.667** | **3.333** |
| C what-if simulator (web and mobile) | Grades → What-If | **3.750** | **3.333** |
| D `gradesRouter /integrations/grades/gpa` | mobile Today/Grades, web when linked | HAC transcript GPA | — |

**Questions for Sai, against a real Katy ISD transcript:**
1. Does KAP get 5.0 like AP, or 4.5?
2. What is a Dual Credit B worth?
3. Does Katy weight by credits, or count every course equally?
4. Which of A, B or C matches HAC's own weighted GPA?
5. Does Katy use +/- letters (A- = 3.7), or the numeric average?

The other spot-check sets, run 1's §5b–5d (parity transcript, demo transcript, malformed inputs), are unchanged. They are in `artifacts/run1-before-fixes/REPORT-run1.md`.

---

## 7. Feature coverage and parity (run 2)

PASS / FAIL (bug) / n/a / NT = not tested. "Android" = Expo app on react-native-web at Pixel 7 size.

| # | Feature | API | Web (3 viewports) | Android |
|---|---|---|---|---|
| F01 | Landing | n/a | PASS · axe clean | n/a |
| F02 | Signup | PASS (case-dup fixed) | PASS · 8-char rule and early name check | PASS (no DOB gate) |
| F03 | Login / logout / refresh | PASS · uniform error · token dies at logout | PASS | PASS · relaunch keeps session |
| F04 | Password reset | PASS · uniform response | PASS | NT |
| F06 | Consent / DOB | PASS | PASS | PASS |
| F09 | HAC connect / status / unlink | PASS allowlist, no escalation, 1 login per tap · valid link: Env (005) | PASS error states | PASS · 1 HAC POST per tap |
| F10–F11 | Grades and sub-views | PASS demo data · live HAC NT (005) | PASS 8/8 (demo) | PASS 8/8 (demo) |
| F12–F13 | GPA, what-if | FAIL (010, on hold) | PASS renders | PASS (demo) · FAIL unlinked (029, on hold) |
| F15 | Planner | PASS | PASS (double-click → 1 row) | PASS · parity both ways |
| F16 | Dashboard / Today | PASS (409 semantics) | PASS · course count right · 10.5 s on slow 3G (prod build) | PASS · gradient fixed |
| F17 | Colleges | PASS (no 500, cache fallback) | PASS · axe clean | PASS |
| F20 | AI chat | PASS (503 when provider down) | PASS | PASS · header shows "Connection issue" |
| F24–F29 | Feed, sets, games, classrooms, marketplace | PASS · demo account read-only for social | PASS smoke · axe clean | PASS (Study tab) |
| F31–F33 | Teacher / counselor / admin | PASS approval and consent required | NT (UI) | n/a |
| F35 | Health | PASS (no DB host) | n/a | n/a |

**Parity (web vs mobile):**
- **Matches:**
  - planner, both ways;
  - saved colleges;
  - profile;
  - demo-account GPA, grade list and 8 sub-views;
  - post-signup landing (now both dashboard);
  - HAC wrong-password behaviour (now 1 POST on both);
  - login error text (now uniform on both).
- **Still different:** GPA for an unlinked account. Web shows 4.17 / 3.67 from the transcript; mobile shows only the portal GPA (BUG-029, on hold).
- Evidence: `artifacts/mobile/p5-parity.json` and `p5-mf-demo-parity.json`.

---

## 8. Not tested, and why

| Area | Why |
|---|---|
| Android emulator, Maestro flows, `adb logcat`, real iOS / WebKit | No KVM, Android SDK or WebKit in this container. The Expo web export stood in. |
| Real HAC grades and HAC transcript GPA | Katy HAC answers 500 to this network, even to a real browser (BUG-005). The budget of 3 was spent. |
| Authenticated prod walk | Prod rejected the supplied demo password in run 1. Not retried, to protect the public demo account. |
| AI output quality | No provider key in the QA environment. |
| Email / push delivery, real OAuth, PowerSchool, ClassLink, Canvas outside Planner | Not configured, protected, or out of scope. |
| Teacher / counselor / parent / admin web UIs | Covered at the API level only. |
| Whether `seed:students` ever ran in prod (N7) | No prod DB access by design. You confirmed it never did. |

---

## 9. Cleanup record (run 2)

**Accounts.** All 318 run-2 accounts in `artifacts/created-accounts.json` were printed, then deleted one at a time by exact email. Spec: `cleanup/01-delete-qa-accounts.spec.ts`; log: `artifacts/cleanup.json`.
- 310 via the app's own delete flow (`DELETE /auth/account`).
- 4 via an exact-email single-row delete on the local DB. The lockout test (one per API run) had locked them, so the app's login refused them.
- 4 were already deleted by tests.
- Verification: every listed email returns 0 rows (case-insensitive). 0 `qa+` users remain, and the database held none outside the ledger.
- **After your decisions (same day):** the spec 03 re-run and the live-server runs created 22 more accounts. A second cleanup run printed the whole ledger (now 340) and deleted those 22 through the app's delete flow; the other 318 were already gone. Again 0 remain, and none outside the ledger.

**Production:** no account was created there.

**Removed:**
- The run-2 build outputs: `.next/` and `nextstep-mobile/.expo/`.
- Probe-only evidence files from debugging.
- The HAC username and student IDs, redacted (`***`) from the QA backend log. The old dev logger had written them there during the real HAC logins.

**Stopped:** backend, Next dev (:3000), Next production server (:3101), production routing proxy (:3100), mobile static server (:19006), ws-pg proxy, Postgres. All ports were verified closed. No emulator was started. After the live-server work: API (:3001), live service (:3002), Next dev (:3000), ws-pg proxy and Postgres were stopped again, and all ports were verified closed.

**Kept:** `backend/backend_test.log` and `.expo/dev/logs/start.log` stay on disk. They were the repo's own files; they are now untracked and ignored.

---

## 10. Manual checklist (needs a human)

- [ ] Approve the force-push, then ask GitHub Support to purge the old `refs/pull/*` and cached views (§5).
- [ ] Deploy, then rerun `npx playwright test --project=prod-smoke` (headers, health and 404 should pass).
- [ ] Confirm the demo account's prod password, then rerun prod smoke with `QA_PROD_LOGIN_RETRY=1`.
- [ ] Link HAC with valid Katy credentials from a real device on a home network (BUG-005).
- [ ] Verify the §6 GPA numbers against a real Katy ISD transcript.
- [ ] Install on a real iPhone and a real Android phone; run `qa/mobile/maestro/` and capture `adb logcat`.
- [ ] Read AI chatbot and recommendation outputs for tone and accuracy.
- [ ] Check that reset and welcome emails and push notifications arrive.
- [ ] Have someone new sign up cold and watch where they get stuck.

---

## 11. What changed (for reviewers)

Totals: 56 files modified, 15 added, 13 removed from the index (11 portal dumps and 2 logs). About 2,700 lines added and 450 removed outside `qa/`. Committed as `974a49e` (fixes) and `0efc04b` + `2eaf940` (live server, below).

| Area | Files | Bugs |
|---|---|---|
| Auth and access control | `backend/src/middleware/auth.ts` (session-bound tokens, numeric `sub`), `requireAdmin.ts` (approved educators), new `denyDemoAccount.ts`, `backend/src/index.ts` (WebSocket handshake uses the same token check), `routes/auth.ts`, `routes/counselor.ts`, `routes/feed.ts`, `routes/parent.ts`, `routes/games.ts`, `routes/marketplace.ts`, auth DTOs | 003, 004, 008, 011, 012, 021, 025, 039, N1, N2 |
| School-portal integration (protected, changed with your approval) | `integrations/grades/gradesRouter.ts`, `hacClient.ts`, `powerSchoolClient.ts`, `errors.ts`; new `hacDistricts.ts`, `reloginGate.ts`, `schoolPortalHttp.ts`; `lib/ssrfGuard.ts`. New deps: `http-cookie-agent`, `https-proxy-agent`, `proxy-from-env`. | 001, 005, 006, 009, 017, 023, 024, 026 |
| Platform | `backend/src/app.ts` (health detail, JSON 404, request-log redaction), new `lib/trustProxy.ts` | 014, 024, 030, 038, N6 |
| Other API fixes | `routes/ai.ts`, `assignments.ts`, `colleges.ts`, `notifications.ts`, `sets.ts`, `integrations/scorecard/scorecardClient.ts` | 016, 019, 020, 022, 037 |
| Backend tests | 12 new test files (relogin gate, trust proxy, SSRF lookup, session tokens, educator approval, routes) | — |
| Web | `next.config.ts` (security headers), `lib/api.ts` (no replay on portal 401s), new `lib/liveSocket.ts` and its 5 call sites, `app/login/LoginForm.tsx`, dashboard, colleges, sets, marketplace, classroom (accept counselor requests), counselor dashboard, `globals.css`, `v7.css` | 003, 006, 011, 012, 013, 018, 031–033, 035, N5 |
| Mobile | `src/api/client.ts`, `context/AuthContext.tsx`, `types/auth.ts`, `screens/LoginScreen.tsx`, `AIChatScreen.tsx`, `components/ui/Card.tsx`, `future/FutureHomeScreen.tsx`, `api/counselorApi.ts`, `theme/tokens.ts` | 003, 006, 007, 028, 034, 040, N4 |
| Live server (N5, new) | new `backend/src/live.ts` (separate service: `/health`, `/internal/publish`, WebSocket), new `lib/liveServer.ts` (shared WebSocket server: 5 s auth deadline, one-time tickets, Origin check), new `routes/liveTicket.ts` (`POST /api/live/ticket`), `lib/websocket.ts` (forwards events to the live service), `app.ts` (ticket route behind auth, consent and active-account checks), `index.ts` (local server uses the same WebSocket code), `render.yaml` (`futurely-live`), `.env.example`, dep `@vercel/functions@1.6.0`; web `lib/liveSocket.ts` (ticket flow) and its 5 call sites, `lib/api.ts`, `next.config.ts` (dev CSP); battle page (a finished battle shows Game Over); 4 new backend test files; QA `live/01-live-two-process.spec.ts`, `live/02-battle-ends.spec.ts`, `harness/start-live-stack.sh` | N5 |
| Repo hygiene | `.gitignore`, `backend/.gitignore`, `backend/scripts/debug-hac.ts` (placeholder ID), `tsconfig.json` (excludes `qa/`), `.claude/context/DESIGN_SYSTEM.md` (muted token) | 002, N3, N6 |

Checks on the final tree:
- `tsc` is clean for web, backend, mobile and `qa/`.
- Backend jest: 359/359 (with the live server). Mobile jest: 123/123.
- ESLint on the changed web files shows no new problems: the error counts match the committed versions (the marketplace page already had 12 errors).
