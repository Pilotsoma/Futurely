# myFuturely: Feature Map (QA test plan)

Built from code discovery on 2026-12-02 at commit `cda4865` (branch `claude/blissful-franklin-aihswu`).
Every row below gets at least one test result in `qa/REPORT.md`. **Results: see REPORT.md §3 (coverage table, F01–F37 × API / Web desktop / Web mobile / Android).**

## Ground truth vs. the QA brief

| Brief assumed | What the code actually has |
|---|---|
| Admissions **FastAPI** service | **Does not exist.** No Python in the repo. Admissions scoring is in-process TypeScript (`backend/src/services/collegeScoring.ts`), surfaced via `/colleges` and `/colleges/:id/insights` |
| Anthropic API | **Not used.** AI goes through an OpenAI-compatible client to OpenRouter / NVIDIA NIM / Gemini (`backend/src/lib/aiClient.ts`) |
| SQLite AI cache | **No SQLite.** DB is PostgreSQL (Neon) via Prisma + `@prisma/adapter-neon`. AI caches are Postgres tables (`CollegeInsightsCache`, `AiChatSession`) |
| Reach / Target / Safety labels, probability 0–1 | Labels are **Likely / Possible / Reach / Far Reach**; score is an integer **percentage** clamped to a min/max (see `collegeScoring.ts`) |
| Windows + Git Bash + Android emulator | QA ran in a **Linux cloud container with no `/dev/kvm`, no Android SDK, no Maestro**, Chromium only (no WebKit) |

## Legend
- **Auth**: `none`, `JWT` (Bearer or `access_token` cookie + consent + active account), `JWT+role` (role gate inside the router), `secret` (cron)
- **HAC**: touches Katy ISD Home Access Center (live login or cached session)
- **AI**: calls an LLM provider

## Student-facing features (core scope)

| # | Feature | Web route | Mobile screen | API endpoint(s) | Auth required? | Touches HAC? | Touches AI? |
|---|---|---|---|---|---|---|---|
| F01 | Landing / marketing | `/` | n/a (app opens to Login) | none | none | no | no |
| F02 | Signup (email OTP + DOB + consent) | `/login` (sign-up mode) | `LoginScreen` | `POST /auth/send-otp`, `POST /auth/register`, `GET /schools/search` | none | no | no |
| F03 | Login / logout / session refresh | `/login` | `LoginScreen` | `POST /auth/login`, `POST /auth/logout`, `POST /auth/refresh`, `GET /auth/me` | none / JWT for `/me` | no | no |
| F04 | Password reset | `/login` (forgot) → `/reset-password` | `LoginScreen` (forgot) | `POST /auth/forgot-password`, `POST /auth/reset-password` | none | no | no |
| F05 | Email verification | (link) | n/a | `POST /auth/verify-email`, `POST /auth/resend-verification` | none / JWT | no | no |
| F06 | Consent + DOB / account restriction (COPPA) | `/account/fix-birthday`, `/account/access-restricted`, consent gate in `AppShell` | `ConsentScreen`, `AccountRestrictionScreen` | `POST /auth/consent`, `GET /auth/account-status`, `PATCH /auth/dob` | JWT | no | no |
| F07 | OAuth (Google / Microsoft) | `/login` buttons | `LoginScreen` | `GET /auth/oauth/{google,microsoft}[/callback]` | none | no | no |
| F08 | Account deletion | `/settings` | `SettingsScreen` | `DELETE /auth/account` | JWT | no | no |
| F09 | HAC connect / disconnect / status | `/grades` (connect), `/settings` | `ConnectSchoolScreen` | `POST /integrations/grades/hac/login`, `GET /integrations/grades/status`, `GET /integrations/grades/sync-status`, `DELETE /integrations/grades/session`, `POST /integrations/grades/sync-profile` | JWT | **yes (live login)** | no |
| F10 | Current grades | `/grades` | `GradesScreen` (Grades tab) | `GET /integrations/grades/current`, `GET /grades` | JWT | yes (cached session) | no |
| F11 | Grade sub-views | `/grades/{classwork,report-card,progress,transcript,schedule,attendance,contact}` | `Classwork`, `ReportCard`, `ProgressReport`, `Transcript`, `Schedule`, `Attendance`, `ContactTeachers` | `GET /integrations/grades/{classwork,report-card,progress-report,transcript,schedule,attendance,contact-teachers,info}` | JWT | yes (cached session) | no |
| F12 | GPA (weighted, Katy ISD) | `/grades`, `/dashboard` | `GradesScreen` GPA card, `DashboardScreen` | `GET /integrations/grades/gpa` | JWT | yes (cached) | no |
| F13 | What-if GPA simulator | `/grades/what-if` | `GpaSimulatorScreen` | client-side only (`lib/whatIf`) | JWT (page) | no | no |
| F14 | PowerSchool login | n/a | `ConnectSchoolScreen` | `POST /integrations/grades/powerschool/login` | JWT | no (PowerSchool) | no |
| F15 | Planner (assignments CRUD) + Canvas-in-Planner | `/planner` | `PlannerScreen` (Planner tab) | `GET/POST /assignments`, `PATCH /assignments/:id/{complete,reschedule}`, `DELETE /assignments/:id`, `POST /assignments/score-priorities`, `GET /integrations/canvas/status` (+ `connect`/`sync`/`disconnect` from the Planner sheet) | JWT | no | score-priorities: no (rule-based) |
| F16 | Dashboard / Today | `/dashboard` | `DashboardScreen` (Today tab) | `GET /students/me`, grades + assignments + notifications fan-out | JWT | cached | no |
| F17 | Colleges: search, save list, remove | `/colleges` | `CollegesScreen` (Future tab) | `GET /colleges/search`, `GET/POST /colleges`, `DELETE /colleges/:id` | JWT | no | no |
| F18 | Admissions score + college insights | `/colleges` | `CollegesScreen` | `GET /colleges` (score/label), `GET /colleges/:id/insights` | JWT | no | **yes** (insights) |
| F19 | Roadmap + AI roadmap insights | `/roadmap` | `RoadmapScreen` (Grades + Future stacks) | `GET /roadmap`, `GET /roadmap/insights` | JWT | no | **yes** (insights) |
| F20 | AI chat assistant | `/ai` | `AIChatScreen` | `POST /ai/chat`, `GET /ai/sessions`, `PUT /ai/sessions/:id`, `GET /ai/study-plan` | JWT | no | **yes** |
| F21 | AI agent activity + autonomous consent | `/ai/activity`, `/ai/activity/[sessionId]`, `/settings/ai-features` | `SettingsScreen` | `/ai/agent/*`, `PATCH /users/me/autonomous-consent` | JWT + premium gate | no | **yes** |
| F22 | Settings / profile | `/settings` | `SettingsScreen` | `GET /students/me`, `PATCH /students/me/profile`, `PATCH /students/me/avatar` | JWT | no | no |
| F23 | Notifications | header bell (AppShell) | `DashboardScreen` | `GET /notifications`, `POST /notifications/read-all`, `POST /notifications/:id/read` | JWT | no | no |
| F24 | Study feed (social posts) | `/feed` | `StudyFeedScreen` | `/feed/*` | JWT (+ role for ban/mute/role/delete user) | no | no |
| F25 | Study sets + flashcards | `/sets`, `/sets/[id]` | `StudyHome`, `SetDetail`, `SetEdit`, `Flashcards` (Study tab) | `/sets/*` | JWT | no | no |
| F26 | Live games / battle | `/play`, `/play/[code]`, `/battle/[code]` | `PlayHub`, `Game` | `/games/*` + WebSocket | JWT | no | no |
| F27 | Student classrooms | `/classroom`, `/classroom/[id]` | n/a | `/students/classrooms/*` | JWT | no | no |
| F28 | Counselor link + chat (student side) | `/my-counselor/[counselorId]` | `CounselorChatScreen` (Future tab) | `/students/counselor-*`, `/students/action-items` | JWT | no | no |
| F29 | Marketplace | `/marketplace` | n/a | `/marketplace/*` | JWT (+ admin for grant/stats) | no | no |

## Other portals / platform

| # | Feature | Web route | Mobile screen | API endpoint(s) | Auth required? | Touches HAC? | Touches AI? |
|---|---|---|---|---|---|---|---|
| F30 | Parent portal | `/parent/{dashboard,students/[id],ai,settings}` | n/a | `/parent/*` | JWT + PARENT role | parent HAC link | **yes** (`/parent/students/:id/chat`) |
| F31 | Teacher portal | `/teacher/{dashboard,classroom/[id],settings}` | n/a | `/educator/*` | JWT + educator role | no | no |
| F32 | Counselor portal | `/counselor/{dashboard,students/[id],settings}` | n/a | `/counselor/*` | JWT + COUNSELOR role | no | no |
| F33 | Admin | `/admin/educator-requests` | n/a | `/admin/*` | JWT + admin | no | no |
| F34 | Cron jobs | n/a | n/a | `GET /cron/assignment-reminders`, `GET /cron/gpa-checkins` | secret | no | no |
| F35 | Health / version | `/api/version` (Next) | n/a | `GET /health`, `GET /version`, `GET /health/connectivity` | none | connectivity: yes (GET only) | no |
| F36 | ClassLink (dormant, **protected**) | `/grades/classlink` | n/a | `/integrations/classlink/*` | JWT | no | no |
| F37 | Canvas outside Planner (**out of scope**) | `/grades/canvas` | n/a | `/integrations/canvas/courses/*`, `/grades`, `/dashboard`, `refresh-token` | JWT | no | no |

Notes:
- `backend/src/routes/calls.ts` (`POST /token`, LiveKit) is **not mounted** in `app.ts`, so it's dead code.
- The mobile app has five bottom tabs, **Today · Grades · Planner · Study · Future**, plus hidden `AIChat` and `Settings` routes.
- F36 (ClassLink) and F37 (Canvas outside Planner) are protected or out of scope. They only get an unauthenticated → 401 check and are never exercised functionally.
