# Build Throughline v7 into the real web app

Source of truth for the look: `plan/design/web-directions.html`, version "Throughline v7" only (CSS classes `.app.v7`, `.med` = Light, `.navy` = Navy; v7 rules sit near the end of the `<style>` block, render code near the end of the `<script>`). Screens to match: `plan/design/shots/b1-*` to `b5-*` and `a9-*` (Light), `a8-*-navy` (Navy). Feature map: `plan/design/gaps.md`.

## Rules for every builder
- Match the mock exactly: spacing, sizes, radii, colours, copy. If the mock and real data disagree, real data wins; never ship seed numbers (Maya, 3.90, Lakeview).
- Use only endpoints already in `lib/api.ts`. No backend changes. Where data does not exist, follow "No data" below.
- Keep every existing behaviour of the page you rebuild (sync, reconnect, empty and error states, AI agent panels, COPPA gates). Restyle, do not drop features.
- Themes: `html[data-theme="light"]` is Light, `html[data-theme="dark"]` is Navy. Use CSS variables from `app/globals.css`; no hard-coded theme colours in components except where the token table says so.
- Styling approach: match the existing codebase (inline styles plus classes in `app/globals.css`). New shared classes go in one new file `app/v7.css` imported from `app/layout.tsx`. Prefix new classes `t7-`.
- Calendar surfaces (Plan week/month, Attendance month) are ALWAYS white in both themes.
- No em or en dashes in UI copy. No pills on every row, no all-caps tracked labels, no kickers above headings, no display font on numbers (numerals use Geist with tabular figures), no purple anywhere.
- Respect `prefers-reduced-motion` and the existing `reduce-motion` class.
- Do not commit. Do not push. Run `npx tsc --noEmit` before handing back.

## Tokens (set in `app/globals.css`, keep existing variable names so old pages re-skin)
| Token | Light | Navy |
|---|---|---|
| --bg | #EEF3FF | #0D1829 |
| --surface | #FFFFFF | #162235 |
| --surface-2 | #F5F7FC | #1A2942 |
| --border | #DFE6F3 | #2B3F61 |
| --text | #1C211C | #EAF1FF |
| --text-secondary | #566057 | #A9B8D4 |
| --primary (buttons) | #1D5BDC | #1D5BDC |
| --blue-deep (numbers, headings accent) | #143A9E | #B9D4FF |
| --nav-bg / --nav-text | #0D1829 / #FFFFFF | #DCE7FA / #0D1829 |
| KPI cards | white | white, dark text |
| streak card | #0D1829 | #FFFFFF card (Navy: all KPI cards white) |
| class colours eng, calc, hist, span, chem, pe | #9A6B00 #1F7A78 #2F6F9F #B5472F #4F7D2C #5D6B7A | #E9C34A #3FC8C2 #E08F45 #F0806A #8FCF62 #9FB0C6 |
Copy exact values from the v7 CSS when a token is missing here.

## No data (do this, do not invent)
- Now / Next strip: Now = first incomplete assignment due today, Next = the one after; "Nothing due today" when empty.
- Study sessions on the week grid: only AI study plan blocks from `api.studyPlan()`, drawn dashed until accepted; no other timed blocks.
- "Change since last report": omit the column.
- Timeline weeks: semester from today's date (Fall Aug 15 to Dec 20, Spring Jan 6 to May 30); grade year from profile graduation year. Mark with a `ponytail:` comment naming the approximation.
- Streak: keep the existing localStorage logic and milestones.
- Class rank and quartile: from `api.portalTranscript()`; hide the tile if absent.

## Tasks (one builder each, in this order; 2 to 6 can run in parallel after 1)
1. **Foundation and shell.** Tokens in globals.css, Geist via next/font (numerals), `app/v7.css` shared classes (panel, KPI card, floating nav, tabs, segmented switch, class marker, Throughline band, page header, side sheet, banner). Rewrite `components/layout/AppShell.tsx` as the v7 floating top nav: logo mark + wordmark, Today `/dashboard`, Classes `/grades`, Plan `/planner`, My Future `/colleges`, sliding active tile, "Updated h:mm" status, notifications bell (reuse NotificationBell logic, new look), gear to `/settings`, avatar menu (name, grade, school connection line, Profile, Settings, Sign out). Sync banner slot under the nav (failed load, portal down, not connected) driven by existing status calls. Floating Futurely AI button opening a side chat panel (reuse AiChatProvider/AiBar logic) with "Open full chat" to `/ai`. Keep all watchers, blocking screens, DEV hidden nav toggle, admin link, mobile drawer (simple). Update `app/manifest.ts` colours to Light (#EEF3FF background, #0D1829 theme). Also add a reusable `components/v7/Throughline.tsx` band (full and slim).
2. **Today** `app/(app)/dashboard/page.tsx`: greeting 48px, date, Now/Next strip, five floating KPI cards (GPA with eye hide and arrow to What-If, Due today, Due this week, Pending, Streak with milestone bar and safe/at-risk), Throughline band, Due this week list with "do this first" suggestion, Classes panel with quick links. Keep streak popups, resync, portal down, connect modals (restyled).
3. **Classes** `app/(app)/grades/**`: new `grades/layout.tsx` with slim Throughline, page header (title, subline, cumulative GPAs, Open what-if) and tabs Grades, What-If, Reports, Schedule, Attendance, Transcript, Teachers mapped to existing routes (`/grades` or `/grades/classwork` = Grades, `/grades/what-if`, `/grades/report-card` + `/grades/progress` = Reports with a sub-switch, `/grades/schedule`, `/grades/attendance`, `/grades/transcript`, `/grades/contact` = Teachers). Restyle each subpage to the mock. `/grades` shows the Grades tab. Canvas and ClassLink pages keep working, unlinked from tabs.
4. **Plan** `app/(app)/planner/page.tsx` and `components/planner/*`: header with Canvas status, Sort by priority, Week/Month/Agenda/Board, Add task side sheet; week grid (due lane + time grid, white), month view (white), agenda = grouped list, board = four columns with drag and Move to menu; right rail study plan and "deadlines have no session". Keep AI sort, AI agent panel, Canvas connect, complete, delete, reschedule.
5. **My Future** `app/(app)/colleges/page.tsx`: Roadmap (ring, GPAs, credits by category, Throughline hero with year goals from `api.roadmapInsights()`, this semester and next actions) and Colleges (stats cards, search, saved college cards with likelihood, expandable insights). Keep "Ask AI about my plan".
6. **AI Chat and Settings** `app/(app)/ai/page.tsx`, `app/(app)/settings/page.tsx`: restyle to the mock; Settings gets a left index and section cards; Appearance shows Light/Navy cards wired to the existing theme toggle.

## Done means
`npx tsc --noEmit` clean, `npx next build` passes, every screen captured in both themes with mocked API responses and looked at, independent review passed.
