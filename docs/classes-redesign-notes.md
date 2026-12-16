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

**Gotchas**
- AppShell wraps each page in a motion.div keyed by pathname, so the Classes tab row remounts on every tab change. A sliding underline needs a change outside Classes: ask the user first. The fallback is a fixed underline plus a content crossfade.
- A CSS syntax error makes Turbopack keep serving the last good stylesheet, and the open tab stays stale (Safari especially) even after the fix. Parse-check classes.css with postcss before writing it; after any error, restart 3002 and open a new tab.
- Pre-existing lint errors in grades/canvas/page.tsx are unrelated; leave them.

**Left to do**
- Phase 3: built, not committed (awaiting review on 3002). Pieces live in grades/cl-motion.tsx; tokens are --td-ease-*/--td-dur-* in ink-tokens.css (td- prefix because globals.css has its own --ease-in-out). The tab underline survives AppShell's remount via handOff() on click, no change outside Classes.
- Phase 4: install @number-flow/react; number rolls, What-If delta, grade-bar growth, GPA blur reveal, copy-email check, attendance month slide, report-chip slide; inline-expand animation; drop the skeleton pulse; reduced-motion pass; layout-shift check.
- Stop after each phase for review. Commit only after the user has looked.
