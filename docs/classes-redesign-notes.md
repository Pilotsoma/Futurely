# Classes redesign: handoff notes (2026-12-15)

**Where:** branch `classes-redesign` (from main 2b4625b, not pushed), worktree `.claude/worktrees/classes-redesign`. Phases 1-2 committed as 114b172, plus 7e133c6 (.gitignore). The original Phase 1 patch is in the main folder at `docs/patches/classes-phase1.patch`.

**Running it:** dev server on 3002, started with `BACKEND_URL=http://localhost:3004 npx next dev -p 3002`. The backend on 3001 only allows origin localhost:3000, so a small relay on 3004 rewrites Origin/Referer to :3000 and forwards to 3001. The relay is a scratch script; recreate it if it's gone. `.env.local` was copied into the worktree (git-ignored, never commit it).

**Decisions so far**
- Grades keeps main's rail + detail layout, restyled. No drawer: rows expand inline, several can be open; height animates via grid-template-rows (Phase 4).
- Selects: one keyboard-accessible listbox on desktop; native `<select>` on touch or under 768px.
- Attendance counts come from the calendar days (same rules as the calendar and Details list), not the backend summary. Yearly totals come later.
- Schedule current-period highlight stays off until there's a bell schedule; no hard-coded times.
- Grade colors: ink for A/B, amber below B, unless the student picked colors in Settings.
- Pre-AP is detected separately from AP and shown as "Pre-AP English I", but it uses the same weight as AP (A = 5.0). Change the Pre-AP row in gpa-math.ts if the district weights it lower.
- Raw-name tooltip only when the portal name differs from the cleaned one; the shared tooltip replaces title= (Phase 3).

**Sky: one implementation**
- The sky lives only in this worktree (classes-redesign, served on 3002): app/(app)/sky/ (SkyHeader.tsx, photos.ts, sky.css). Don't build or change a sky anywhere else, including the main checkout's dashboard files. The main checkout's Today sky experiment was reverted on 2026-12-16.
- The sky photo is on Today only. Every other app page (Classes, Plan, My Future, Futurely AI, Settings) gets the plain atmosphere: a barely-there fixed gradient with 2.5% grain (sky/atmosphere.css, kept current by SkyAtmosphere.tsx). Its colors are per photo in photos.ts (atmo at the top, page at the bottom), and Today's page under its sky uses the same page color, so the pages read as one.

**Sky: text contrast (rule)**
- Never put a local scrim behind text over the sky photo: no patches, panels, ellipses or other shapes, in any theme. They show as a visible edge.
- To get contrast, use these in order:
  a. A uniform exposure change on the whole photo, set per photo in sky/photos.ts (`dim`).
  b. A full-width, top-to-bottom gradient with no visible edge.
  c. Moving the text block up into the smoother sky above the horizon.
  d. A very subtle text-shadow (at most `0 1px 3px`, low opacity) on one item.
- Text color per photo (`tone`, ink or cream) is whichever needs the least adjustment. Measure it on the photo's pixels behind the header and nav text, on desktop and phone, to 4.5:1.

**Gotchas**
- AppShell wraps each page in a motion.div keyed by pathname, so the Classes tab row remounts on every tab change. A sliding underline needs a change outside Classes: ask the user first. The fallback is a fixed underline plus a content crossfade.
- A CSS syntax error makes Turbopack keep serving the last good stylesheet, and the open tab stays stale (Safari especially) even after the fix. Parse-check classes.css with postcss before writing it; after any error, restart 3002 and open a new tab.
- Pre-existing lint errors in grades/canvas/page.tsx are unrelated; leave them.

**Left to do**
- Phase 3: built, not committed (awaiting review on 3002). Pieces live in grades/cl-motion.tsx; tokens are --td-ease-*/--td-dur-* in ink-tokens.css (td- prefix because globals.css has its own --ease-in-out). The tab underline survives AppShell's remount via handOff() on click, no change outside Classes.
- Phase 4: install @number-flow/react; number rolls, What-If delta, grade-bar growth, GPA blur reveal, copy-email check, attendance month slide, report-chip slide; inline-expand animation; drop the skeleton pulse; reduced-motion pass; layout-shift check.
- Stop after each phase for review. Commit only after the user has looked.
