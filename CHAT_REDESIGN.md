# Futurely AI chat: premium redesign spec

Goal: the Futurely AI page should feel like a premium AI chat (ChatGPT / Claude level). Calm, fast, honest about what the AI is doing. Follow this file exactly. If something here conflicts with how the code works, stop and tell me before deviating.

---

## 0. Ground rules

- **Front-end and presentation only** unless Phase 0 says backend work is needed and I approve it. Do NOT change the AI's system prompt, model, data access, safety/refusal behavior, rate limits or chat retention (7 days).
- Only the Futurely AI page (route + its components). Don't restyle the top app nav, the test-account banner, or any other page.
- Keep the app's existing body font (Inter) on this page for consistency with the rest of the app.
- Desktop only for now. Mobile is on hold.
- Work in the phases in section 9. Stop after each one. **Never commit.** Leave all unrelated uncommitted changes alone.
- Max 3 screenshots per stop, desktop 1440×900.

---

## 1. Colors (chat area only)

```
--c-bg:        #FAF8F4   /* page background behind the chat panels */
--c-surface:   #FFFFFF   /* chat panel + sidebar panel */
--c-ink:       #12141A   /* primary text, dark buttons */
--c-ink-soft:  #5A5F6B   /* secondary text */
--c-ink-faint: #6B707A   /* timestamps, hints (was #8A8F99, which failed 4.5:1) */
--c-line:      rgba(18,20,26,0.08)   /* borders, dividers */
--c-hover:     rgba(18,20,26,0.05)   /* hover backgrounds */
--c-user:      #F1EEE8   /* user message bubble */
--c-accent:    #E9A867   /* tiny accents only, e.g. focus ring glow, active dot */
--c-error:     #B4442F
```
No bright blue anywhere on this page. No gradients. No purple.

---

## 2. Layout

- Two panels inside the existing app shell: **sidebar 300px** + **chat panel (fills the rest)**, 24px gap, both `--c-surface`, 1px `--c-line` border, 20px radius.
- Inside the chat panel, all messages and the input sit in a **centered column, max-width 720px**, 32px side padding.
- **Header** (top of chat panel, 72px tall, bottom border `--c-line`):
  - Remove the big round icon.
  - "Futurely AI" 18px / 600 / `--c-ink`.
  - Under it, the existing honest disclaimer ("Reads your classes, deadlines and plan as of the 9:20 PM sync. It can be wrong…") at 13px `--c-ink-faint`. Keep the wording.
- **Input** pinned to the bottom of the chat panel, inside the 720px column, 24px from the bottom.
- Messages scroll between header and input. Bottom padding on the message list so the last message never hides behind the input.

---

## 3. Messages

**AI answers**
- No bubble, no avatar repeated on every message. Plain text on the panel.
- A small "Futurely AI" label (13px / 600 / `--c-ink-soft`) above an answer **only** for the first answer of each turn group. No icon.
- Text 16px, line-height 1.65, `--c-ink`. Paragraph gap 12px.
- Markdown rendered properly: **bold**, *italic*, bullet and numbered lists (20px indent, 6px item gap), `inline code`, and **tables** (for grades/GPAs: 14px, header row `--c-ink-soft` 600, 1px `--c-line` row dividers, 10px cell padding, no outer border, numbers right-aligned with tabular numerals).
- Links: `--c-ink`, underline, 2px underline offset.

**User messages**
- Right-aligned bubble, `--c-user` background, 18px radius, padding 10px 16px, max-width 75% of the column, 16px text, `--c-ink`.

**Spacing**
- 32px between turns (user message → AI answer → next user message).
- **Bug fix (required):** messages must never overlap. Every message is in normal document flow, stacked vertically. Currently a user message overlaps the previous AI answer.

---

## 4. While the AI is working (most important part)

### 4.1 Status line
Shown in place of the answer until the first words arrive.

- One line, 15px / 500, left-aligned in the answer position.
- **Shimmer effect** on the text:
  ```css
  .status-shimmer {
    background: linear-gradient(90deg, var(--c-ink-faint) 0%, var(--c-ink-faint) 40%,
                var(--c-ink) 50%, var(--c-ink-faint) 60%, var(--c-ink-faint) 100%);
    background-size: 200% 100%;
    -webkit-background-clip: text; background-clip: text; color: transparent;
    animation: shimmer 1.6s linear infinite;
  }
  @keyframes shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  ```
- When the status changes, crossfade old → new (old fades and moves up 4px, new fades in from 4px below), 180ms.
- Each status stays at least **600ms** before the next one replaces it (no flicker).
- **Honesty rule:** every status must correspond to a real step the backend is actually doing. No invented verbs ("Fathoming…", "Pondering…"). Allowed wording, used only when that step really happens:
  - "Reading your classes…"
  - "Checking your grades…"
  - "Looking at your deadlines…"
  - "Reviewing your plan…"
  - "Looking at your college list…"
  - "Writing…" (from first token until the answer is done)
- If the backend does one single call with all data preloaded and exposes no steps, use exactly two honest statuses: "Looking at your classes and plan…" (until the request returns its first token) then "Writing…".

### 4.2 Streaming
- If the backend supports streaming: render the answer as it arrives. Each new chunk fades in (opacity 0 → 1, 150ms). Re-render markdown as text arrives, batched to animation frames (`requestAnimationFrame`), so lists/tables form progressively without layout jumps.
- If it doesn't: say so in Phase 0 and estimate the change. Until then, show the status line, then the full answer with a single 250ms fade-in.

### 4.3 Stop button
- While answering, the send button turns into a **stop** button in the same spot: same size, `--c-ink` circle, a 10×10 white rounded square icon. Clicking it stops generation and keeps whatever text already arrived, with a small "Stopped" note (13px `--c-ink-faint`) under it.

### 4.4 Auto-scroll
- Auto-scroll to follow the answer **only** if the user is within 80px of the bottom. If they scrolled up, don't yank them down; show a "Jump to latest ↓" pill (13px, white, 1px `--c-line` border, soft shadow, pill radius) centered above the input. Clicking it smooth-scrolls to the bottom and hides it.

---

## 5. After the answer

### 5.1 Step summary
- Above each finished answer (below the "Futurely AI" label), a one-line collapsible summary, 13px `--c-ink-faint`, e.g. **"Read 6 classes and your plan · 3.2s"** with a small chevron.
- Click → expands (200ms height animation) to a short list of the real steps that ran, one per line, same 13px style, with a 4px `--c-accent` dot before each.
- Only show this if real step data exists. Never fake it.

### 5.2 Actions row
- Under each AI answer: **Copy**, **Regenerate**, **👍**, **👎** as small 32px icon buttons (16px line icons, `--c-ink-faint`, hover `--c-ink` + `--c-hover` background, 8px radius), 4px apart.
- Visible on hover of that answer; **always visible on the latest answer**.
- Copy: copies the answer as plain text/markdown; the icon swaps to a checkmark and a "Copied" tooltip for 1.5s.
- Regenerate: only on the latest answer; re-asks the same question, replacing that answer.
- Thumbs: toggle state (filled when chosen). If there's no feedback endpoint, tell me in Phase 0. Don't silently drop it.
- Each button has a tooltip and an `aria-label`.

### 5.3 Errors
- If a request fails: under the message, 14px `--c-error` text "Something went wrong." followed by a "Retry" text button (`--c-ink`, underline). No red boxes, no toasts.

---

## 6. Input

- Textarea in a container: `--c-surface`, 1px `--c-line` border, 24px radius, padding 14px 56px 14px 20px, soft shadow `0 4px 24px rgba(18,20,26,0.06)`.
- Auto-grows with content: min 56px, max 200px tall, then scrolls inside.
- Placeholder (keep): "Ask about a class, a deadline or your plan", `--c-ink-faint`.
- **Enter** sends. **Shift + Enter** adds a new line. Don't send while an IME composition is active (`isComposing`).
- Send button: 40px circle, bottom-right inside the input, `--c-ink` background, white up-arrow. Disabled (opacity 0.3, no pointer) when the input is empty or only spaces.
- Focus: border `--c-ink` at 30%, plus a 3px `--c-accent` at 25% glow ring.
- After sending, the input clears and keeps focus.

---

## 7. Empty state and sidebar

### 7.1 Empty chat (new chat, no messages)
- Vertically centered in the chat panel: heading "What do you want to figure out?" 28px / 600 / `--c-ink`, then 16px gap, then **4 suggestion chips** in a 2×2 grid (max-width 560px):
  - "What's due this week?"
  - "Which class needs the most attention?"
  - "How can I raise my lowest grade?"
  - "What's my GPA right now?"
  (Replaced the original four on 2026-12-12: two of them asked for data the AI doesn't have.)
- Chips: white, 1px `--c-line` border, 14px radius, padding 14px 16px, 15px text `--c-ink`, hover `--c-hover`. Clicking one sends it immediately.
- The input stays at the bottom as usual.

### 7.2 Sidebar
- "New chat": dark pill button, full width, 44px tall, `--c-ink` background, white 15px / 500 text, "+" before the text. No blue.
- History grouped by "Today", "Yesterday", "Earlier" labels: 12px / 600 / `--c-ink-faint`, sentence case (no uppercase).
- Items: 14px `--c-ink-soft`, 36px tall, 10px horizontal padding, 10px radius, single line with ellipsis. Hover `--c-hover`. Active item: `--c-hover` background + `--c-ink` text + 600 weight. No blue fill.
- Keep the footer note "Chats delete themselves after 7 days." (12px `--c-ink-faint`).

---

## 8. Motion and accessibility

- New user message: slides up 8px + fades in, 200ms `power2.out` (or CSS equivalent).
- Nothing bounces. Nothing over 300ms except the shimmer loop.
- `prefers-reduced-motion`: no shimmer (static `--c-ink-soft` text), no slide/fade, instant expand/collapse; streaming text appears without fades.
- The status line lives in an `aria-live="polite"` region. Answers are announced once complete, not word by word.
- All buttons keyboard-reachable with visible focus (2px `--c-ink` outline, 2px offset). Contrast ≥ 4.5:1 for all text.

---

## 9. Phases (stop after each)

**Phase 0: Audit (no code changes).** Report:
1. How the chat request works today (API route, model call, one call or several).
2. Does it stream? Does it expose any step events (which data it loads)?
3. Is there a feedback endpoint for thumbs?
4. What causes the message overlap bug and the "1 Issue" Next.js error on this page.
5. Your plan for sections 4.1, 4.2 and 5.1 given the answers above, including any backend change needed (I approve backend changes separately).
Then wait.

**Phase 1: Fixes + look.** Overlap bug, the "1 Issue" error, colors, layout, header, message styling, markdown + tables, sidebar, empty state with suggestions, input (auto-grow, keys, send button).

**Phase 2: Working states.** Status line with shimmer and honest steps, streaming (or fallback), stop button, auto-scroll + "Jump to latest".

**Phase 3: After the answer.** Step summary, actions row (copy, regenerate, thumbs), error + retry, reduced motion, accessibility pass.

At every stop: 2–3 screenshots, then a short "Progress" section at the bottom of this file (done / next / open issues).

---

## 10. Definition of done

- [x] No overlapping messages; no Next.js issues on this page
- [x] Looks calm and matches the landing page palette; no bright blue, no gradients
- [x] Status line shows only real steps, with shimmer; never flickers
- [x] Answers stream (or the fallback is clean); stop works and keeps partial text
- [x] Doesn't yank the scroll; "Jump to latest" works
- [x] Copy / regenerate / thumbs work, with tooltips
- [x] Markdown and grade tables render cleanly
- [x] Enter / Shift+Enter behave; IME-safe
- [x] Empty state with 4 working suggestions
- [x] AI behavior, prompts, data access and safety unchanged

---

## Decisions (approved after Phase 0, 2026-12-12)

These override anything above that conflicts with them.

1. **Streaming endpoint approved:** build a new `POST /api/ai/chat/stream` (events: stage classifying / reading {counts} / token / done {ms} / error). Keep `/api/ai/chat` exactly as it is, because the mobile app uses it. Run the design past `architect`. Build it in **Phase 2**, not before.
2. **Classifier step status:** "Reading your question…" is allowed, shown while the intent classifier runs.
3. **Cut-off answers while streaming:** end at the last full sentence, with **no second call**.
4. **Thumbs:** add a small feedback table and endpoint storing **message ID, rating, user ID and timestamp only**. No message text.
5. **Markdown:** build the full renderer (bold, italic, lists, inline code, tables, links), even though the current prompt rarely produces lists or tables.
6. **Login for checks:** use the demo account from `backend/src/lib/demoAccount.ts`, logging in once.
7. **Disclaimer wording (replaces "keep the wording" in section 2):** "Reads your classes, grades and upcoming deadlines as of the [time] sync. It can be wrong, so check a number before you act on it." The old wording claimed it reads the plan, which it doesn't.
8. **Honest statuses** (refines 4.1): "Reviewing your plan…" and "Looking at your college list…" must **not** be used, because the backend reads neither. Personalized questions: "Reading your question…" → "Reading your classes…" → "Looking at your deadlines…" → "Writing…". Surface questions: "Reading your question…" → "Writing…". The step summary (5.1) shows only for personalized answers.
9. **Faint grey** is `#6B707A` (the original `#8A8F99` was 3.3:1 on white and failed section 8).
10. **Suggestions** are the four now listed in 7.1.
11. **Demo account data:** the chat reads only the demo account's sample (SEED) assignments. Real accounts keep reading everything except SEED and HAC, exactly as before (`backend/src/routes/ai.ts`, `handlePersonalizedChat`).
12. **AI provider:** Gemini answers first (`AI_PROVIDER=gemini`). An empty model answer (no text, no tool calls) counts as a failure, so the next provider runs. The retired NVIDIA model (`meta/llama-3.1-70b-instruct`) is gone from the code as both default and retry target; NVIDIA is used only if `NVIDIA_API_KEY` and `NVIDIA_MODEL` are both set. Prompts unchanged.
13. **Demo account:** its Canvas data was backed up and removed, and Canvas was disconnected (details in Progress).
14. **Demo grades:** the chat reads the demo account's sample courses and grades (Course/Grade tables) when it has no school-portal cache, in the same "Name: B+ (88%)" form. Real accounts still read only the portal cache. Chat route only; study plan, roadmap and college insights unchanged.
15. **Demo connections blocked:** the shared demo account can't connect Canvas or a school portal.
16. **`design-assets/` is git-ignored** (it holds the backup with real student data).
17. **Demo college list:** replaced with a generic sample of 4 well-known schools in 4 states (no Texas cluster): Purdue University (Reach, 34), University of Colorado Boulder (Possible, 56), University of Arizona (Likely, 81), University of Kentucky (Likely, 95; the app has no "Safety" label, so the safety school shows as a high Likely). Scores are the app's own `computeLikelihoodScore` on College Scorecard data, not hand-set.

---

## Progress

**Phase 0 (audit): done, 2026-12-12.** Findings and approved answers are in "Decisions" above.

**Phase 1 (fixes + look): done, 2026-12-12.** Not committed.
- Done: new palette (no blue, no gradients), 300px sidebar + chat panel with 20px radius, 72px header with no icon and the new honest disclaimer, 720px centered column, plain-text AI answers with the "Futurely AI" label on the first answer of each turn, user bubbles, full markdown and tables (`app/(app)/ai/markdown.ts`, page-only; `lib/chatMarkdown.ts` unchanged), sidebar (dark pill New chat, sentence-case groups, neutral active item), empty state with 4 suggestions, auto-growing input (Enter sends, Shift+Enter adds a line, IME-safe, keeps focus), the panel sized to the real viewport, the messages list in plain block flow, React keys made unique, and the dead "curtain" entry code removed.

**Phase 1 follow-ups: done, 2026-12-12.** Not committed.
- Faint grey changed to `#6B707A`; suggestions replaced; the demo account's chat reads its sample assignments (verified against the database: real accounts return the same rows as before; demo now gets this week's sample work; backend AI route tests pass).
- **Styles missing in Safari:** not a code problem. The dev server serves the current `chat.css`, and WebKit 26.5 (Safari's engine) renders the page fully styled on a fresh load. The broken tab was most likely holding a stale copy from a moment mid-edit when the page threw an error (the dev log shows Safari hitting "Can't find variable: shellRef" then). Fix on that machine: Safari → Develop → Empty Caches (⌥⌘E), then reload; if it persists, close the tab and open a new one.
- **"Sorry, I could not generate a response" and 500s:** cause was `openrouter/free` returning empty answers from a reasoning model (treated as success), plus a retired NVIDIA model (410) in the fallback chain.

**AI fix: done, 2026-12-12.** Not committed.
- `backend/src/lib/aiClient.ts`: empty answers count as failures; retired NVIDIA model removed (no built-in NVIDIA model; NVIDIA needs `NVIDIA_MODEL` set explicitly). `backend/src/lib/__tests__/aiClient.test.ts`: the two tests for the retired-model retry were replaced with tests for the empty-answer fallback, tool-call replies, and NVIDIA-without-model. Full backend suite: 236/236 pass.
- Local `backend/.env`: added `AI_PROVIDER=gemini`; commented out `NVIDIA_MODEL`. (Old copy kept outside the repo.)
- Checked through the real `/api/ai/chat` on the demo account: "hi", "What's due this week?" and a long comparison question all answered in ~1.5s.
- `shouldSkipPrimaryModel` / `markFallbackUsed` in `aiRequestContext.ts` are now never triggered (there's no same-provider fallback left). Harmless; can be removed later.
- **Production host env vars:**
  - Set `AI_PROVIDER=gemini`.
  - Make sure `GEMINI_API_KEY` is set (and `GEMINI_MODEL=gemini-2.5-flash`, or leave it unset for that default).
  - Make sure `AI_CHAT_DEBUG_TIER_TAG` is not `true`.
  - Until the new `aiClient.ts` is deployed: **unset `NVIDIA_API_KEY`**. With the old code, unsetting only `NVIDIA_MODEL` falls back to the retired llama model.
  - Once the new code is deployed: unset `NVIDIA_MODEL` (or set it to a live NIM model). `NVIDIA_API_KEY` can then stay.

**Demo account cleanup: done, 2026-12-12.** On the shared Neon database (likely the same one production uses).
- Backup: `design-assets/demo-account-canvas-backup-2026-12-12.json`: 1 Canvas connection (encrypted token deliberately left out), 75 Canvas assignments, 1 notification. **It contains a real student's name and courses: do not commit it.**
- Deleted from user 26 (`test@myfuturely.ai`) in one transaction: 75 CANVAS assignments, the "75 new Canvas assignments added" notification, and the Canvas connection (`katyisd.instructure.com`). Logged in `ComplianceAuditLog` as `CANVAS_DISCONNECT`. Sample courses, grades, assignments and profile kept.
- Verified: a scan of every table holding the demo user's rows finds no real course names, school, club or student name; Dashboard, Classes, Plan, My Future, Futurely AI, Settings, Feed and My Counselor pages show none either; Settings shows Canvas as not connected.
- Next: Phase 2 (status line, `POST /api/ai/chat/stream` via architect, stop button, auto-scroll + "Jump to latest").

**Demo hardening: done, 2026-12-12.** Not committed.
- `.gitignore`: `design-assets/` added; `git check-ignore` confirms the backup file is ignored. (The folder's other file, a cloud image, is now ignored too.)
- New `backend/src/middleware/blockDemoAccount.ts` (+ 3 tests) returns 403 `DEMO_ACCOUNT_READ_ONLY` for the demo account on Canvas `POST /connect` and `POST /refresh-token`, and ClassLink `POST /connect`. HAC and PowerSchool login were already refused for the demo by the existing interceptor in `gradesRouter.ts` (400 `DEMO_ACCOUNT`), so they weren't touched. Checked live: Canvas connect → 403, HAC login → 400.
- `backend/src/routes/ai.ts`: `demoCourseList()` supplies the demo's sample grades to the chat; they match the canned grades the Classes page shows the demo. Checked live: "Which class needs the most attention?" and "How can I raise my lowest grade?" both answer with Spanish III, 83% (B).
- Full backend suite: 239/239 pass.

**Demo college list: done, 2026-12-12.** Not committed.
- Old list (Stanford, UT Dallas, UT San Antonio, Texas A&M) backed up to `design-assets/demo-account-college-list-backup-2026-12-12.json` (git-ignored), then replaced in one transaction; its 4 cached AI insights were removed with it (new ones generate on demand).
- `public/assets/ui/colleges.png` recaptured at 2880×1800 (1440×900 @2×), same framing as before; banner, toasts, dev badge and the floating AI button hidden as in the original. The landing page's "Know where you're going" section checked in the browser. `roadmap.png` shows no colleges, so it wasn't changed.
- The dev server's image cache (`.next/dev/cache/images`) had to be cleared before the landing page showed the new image. Any host with an image-optimization cache may keep the old one until it expires or the next deploy.

**Phase 2 (working states): done, 2026-12-12.** Not committed.
- **Architect review:** approved with changes. It flagged that "Reading your classes…" then "Looking at your deadlines…" was dishonest while both loaded in one `Promise.all`. Its suggested fix ("Reading your classes and deadlines…") isn't in the approved wording, so its other option was used: the streaming route reads classes, then deadlines, one after the other (same queries, ~1 extra query of latency). `/api/ai/chat` keeps the parallel load. No compliance concerns; the fallback was ruled not to change AI behavior.
- **Backend:** new `POST /api/ai/chat/stream` (`backend/src/routes/ai.ts`), with server-sent events `stage` (classifying / classes / deadlines; data stages only for personalized questions), `token`, `done {text, ms, personalized, counts, truncated}` and `error`. Shared body parsing and prompt builders with `/chat`; `/chat`'s output is unchanged (its tests pass as before). Cut-off answers end at the last full sentence with no second call. A client disconnect (Stop) aborts generation. `streamTieredChatCompletion` in `aiClient.ts` streams from Gemini when the existing chain would try Gemini first; if Gemini fails or is empty before any text, the existing non-streaming chain answers in one piece. Session messages accept an optional `stopped` flag. 6 new route tests; full backend suite 245/245.
- **Frontend:** `api.chatStream` (SSE client, `lib/api.ts`); `AiChatProvider` streams every chat turn (the chat page, the dashboard hand-off and the floating AI panel), batching text to animation frames, and exposes `live` and `stop()`. New `app/(app)/ai/live.tsx`: status line with shimmer, 600ms minimum per status (skips straight to the latest), 180ms crossfade, and streaming markdown where each new chunk fades in over 150ms. Send turns into Stop (10×10 rounded square); a stopped answer keeps its text with a "Stopped" note, which survives reloads. Auto-scroll follows only within 80px of the bottom; otherwise a "Jump to latest ↓" pill. The log is `aria-busy` while streaming; the status is announced from a separate polite region. Reduced motion: static `--c-ink-soft` status, no fades.
- **Checked in Chromium, 1440×900, demo account:** personalized: Reading your question… (0.8s) → Reading your classes… (0.6s) → Looking at your deadlines… → answer (~2s). Surface: Reading your question… → Writing… → answer (~1.7s). Stop after the first words kept 84 characters + "Stopped"; it was still there after a reload. Scrolling up mid-answer kept the position (scrollTop 0) and showed the pill; the pill went to the bottom and hid. No overlap, focus stays in the input, no page errors.
- **Next:** Phase 3 (step summary from `done.counts`/`ms`, actions row, feedback table + endpoint, error + Retry, reduced-motion and accessibility pass).
- **Notes for Phase 3:** all three open items ("Writing…" skipped on fast answers, partial text dropped on failure, no fallback test) were fixed in Phase 3 below. Leaving a chat (New chat or opening another) stops its answer in flight and saves what arrived.

**Phase 3 (after the answer): done, 2026-12-12.** Not committed.
- **Step summary (5.1):** personalized answers only, from the counts and time in that answer's `done` event: "Read 6 classes and 5 deadlines · 2.5s", expanding (200ms) to the four steps that ran, each with a 4px accent dot. Surface answers and refusals get none. Saved with the message so it survives reloads (`app/(app)/ai/answer.tsx`).
- **Actions row (5.2):** Copy (copies the markdown; check icon + "Copied" tooltip for 1.5s, announced to screen readers), Regenerate (latest answer only, not Agent answers; re-asks and replaces), thumbs up/down (toggle, filled when chosen, `aria-pressed`). 32px buttons, 16px line icons, tooltips and `aria-label`s. Always visible on the latest answer; on others on hover or keyboard focus.
- **Feedback (Decision 4):** new `AiChatFeedback` table (`id`, `userId`, `messageId`, `rating`, `ratedAt`; unique per user + message; no message text) and `PUT /api/ai/feedback {messageId, rating: up|down|null}`; null removes the rating. The message ID sent is `sessionId:messageId`. Added to `schema.prisma` and as a `startup.ts` PATCHES entry + probe. **Applied to the shared Neon database** with that same SQL only. `prisma db push` was not used, because it would also have added an unrelated pending column (`GameSession.revealedQuestion`), which is still unapplied.
- **Errors (5.3):** "Something went wrong." in `--c-error` with a Retry text button (latest answer only); Retry re-asks and replaces. Text that arrived before a failure is kept above the error. Older chats that saved the old error text show the new style. Failed and empty answers are left out of the history sent to the AI.
- **Phase 2 items fixed:** "Writing…" now always shows for at least 600ms (the hold moved into `AiChatProvider`, which waits for it before finishing; Stop or leaving ends the wait). A failure partway keeps the partial text. 5 new tests for `streamTieredChatCompletion`: streams Gemini, falls back when Gemini fails or is empty before any text, throws without fallback after text started, and skips Gemini when it isn't first in line.
- **Reduced motion and accessibility:** with reduced motion: static `--c-ink-soft` status, no streaming fades, instant expand/collapse, no crossfade. The log stays `aria-busy` while streaming, so answers are announced once complete; the status line and "Copied" are announced from a separate polite region. The summary toggle has `aria-expanded`/`aria-controls`; the collapsed list is `inert`. Every new control is a button with the 2px focus outline. New text colors meet 4.5:1 on white.
- **Message ids:** new messages get a random suffix (`<timestamp>-<random>`) so a question and its answer can't share an id.
- **Floating AI panel** (other pages, same provider): shows "Something went wrong. Please try again." under any partial text of a failed answer. Otherwise unchanged.
- **Tests:** 3 new feedback route tests + 5 stream fallback tests; full backend suite 253/253.
- **Checked in Chromium, 1440×900, demo account:**
  - **Statuses:** surface: Reading your question… → Writing… (607ms). Personalized: Reading your question… (888ms) → Reading your classes… (627ms) → Looking at your deadlines… (590ms*) → Writing… (601ms).
  - **Step summary:** correct counts, and it expands.
  - **Actions:** latest answer's actions visible and older ones hidden until hover or Tab. Copy put the markdown on the clipboard. Thumbs saved (rows checked in the database: only id, user, message id, rating, time).
  - **Regenerate:** replaced the answer and cleared its rating.
  - **Failures:** a failure after a few words kept them, with the error + Retry; a network failure showed the error alone. Retry replaced the failed answer.
  - **After reload:** ratings and summaries are still there.
  - **Reduced motion:** everything static.
  - *The 590ms is the test's 20ms polling: the hold is 600ms.
- **Testing environment note:** the backend dev server stopped after `prisma generate` and the original watcher didn't restart it. A replacement was started on port 3001 with `ENABLE_DEV_INTEGRATION_AUTH_BYPASS=false`, because `backend/.env` sets it to `true`, and that bypass ignores the web login cookie and runs every request as user 1 (which has no consent, so the app bounces to the Terms screen).
- **Not done, outside this spec:** the AI still calls itself "NextStep AI" in answers (prompt wording, which this spec says not to change). Fixed in the follow-ups below, after approval.

**Follow-ups: done, 2026-12-12.** Not committed.
- **Dev auth bypass (security):** `ENABLE_DEV_INTEGRATION_AUTH_BYPASS` is read in one place, `backend/src/app.ts` (now through `backend/src/lib/devAuthBypass.ts`). Test setup forces it to `false`; the local `backend/.env` (git-ignored) sets it to `true`. Nothing else reads it.
  - **Before:** the server exited at startup if the flag was `true` and `NODE_ENV=production`. Gap: that only looked at `NODE_ENV`, and `app.ts` itself notes NODE_ENV may not be `production` on Vercel, where the app is hosted. There the bypass would have turned off authentication on every protected route.
  - **Now:** the flag is ignored, with a logged warning, on any deployed server: `NODE_ENV=production`, or Vercel `VERCEL_ENV=production` or `preview`. Authentication stays on, and the server no longer exits over it.
  - **Tests:** 7 new tests in `backend/src/lib/__tests__/devAuthBypass.test.ts`, including one that boots the real app as production with the flag on. A request with no login gets 401 and the warning is logged; against the old code that test fails with a 500.
- **AI name (approved prompt change, name only):** "NextStep AI" → "Futurely AI" in the 4 prompts that use it: both chat prompts (`routes/ai.ts`), the parent chat (`routes/parent.ts`) and Agent mode (`agent/prompts/chat.prompt.ts`, "the Futurely AI Assistant"). Nothing else in the prompts changed. Live check: "Who are you?" → "I am Futurely AI, …".
  - **Left unchanged, not covered by that approval:** "NextStep GPA Assistant" (`gpa.prompt.ts`), "NextStep Roadmap Assistant" (`roadmap.prompt.ts`), "NextStep Planner Assistant" (`planner.prompt.ts`), and "NextStep" as the app's name in the intent classifier (`intentRouter.ts`).
- **Test ratings removed:** the 3 thumbs ratings created in Phase 3 testing (rows 1, 3 and 5, demo account) are deleted, so `AiChatFeedback` is empty. The one rating also saved inside the demo's chat history was removed too. The other two were on answers already replaced by Regenerate.
- **Safari streaming:**
  - **Headers** (through the Next proxy and direct): `Content-Type: text/event-stream; charset=utf-8`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, chunked, no `Content-Encoding` even when the browser asks for gzip/br.
  - **WebKit (Playwright 26.5 engine):** the text grows on screen in steps, the same as Chromium. Short answer: 4 updates over 0.52s. Long answer: 8 updates over 0.46s.
  - **What the user sees:** it's chunk-by-chunk, not word-by-word. Gemini sends text in chunks of about 50–130 characters, and a whole answer (up to 300 tokens) arrives in about half a second, so it can look like it lands at once in any browser.
  - **Not ruled out:** real Safari uses a different network layer than Playwright's WebKit. If it still looks different there, the Network tab in Safari's Web Inspector shows whether `/api/ai/chat/stream` grows gradually.
  - **Option, not built:** pacing the reveal on the client (a steady word rate) would make it read word-by-word. That's a design change, so it waits for a decision.
- **Tests:** full backend suite 260/260.
- **Dev server:** your `npm run dev` backend stopped during Phase 3 (after `prisma generate`) and didn't restart. A replacement is running on port 3001 with `ENABLE_DEV_INTEGRATION_AUTH_BYPASS=false`, because the `.env` value runs every web request as user 1. Stop it and restart `npm run dev`, with that variable set to `false` in your shell or in `backend/.env`.

**Follow-ups 2: done, 2026-12-12.** Not committed.
- **Names (approved, name only):** "the NextStep GPA Assistant" / "Roadmap Assistant" / "Planner Assistant" → "the Futurely …" (`agent/prompts/gpa.prompt.ts`, `roadmap.prompt.ts`, `planner.prompt.ts`). In the question classifier (`services/ai/intentRouter.ts`), the 2 mentions of the app ("…gate for NextStep, …" and "NextStep's in-scope purpose") are now "myFuturely". No "NextStep" is left in any AI prompt. AI service tests 175/175.
- **Word-by-word reveal (approved):** new `lib/textPacer.ts`, driven once per animation frame by `AiChatProvider`, so it applies to the chat page and the floating AI panel alike.
  - **Pace:** 28 words/s, one word at a time. A word still being cut mid-stream ("Hamle" + "t") is held until it's whole.
  - **Hard rule:** all received text is on screen no later than 0.6s after the last chunk arrived. When the backlog is too big for 28 words/s to meet that, the reveal speeds up just enough. (An earlier draft sped up in proportion to the backlog, which drains too slowly to meet 0.6s; replaced before testing.)
  - **Finishing:** the finished answer, its actions and the step summary appear once the reveal is done. "Writing…" stays up until then.
  - **Reduced motion:** text shows instantly as it arrives.
  - **Stop:** keeps what was on screen when Stop was pressed. A failure keeps everything received.
  - **Floating panel:** now shows the answer as it's revealed (it used to show "Thinking" until the end), scrolls with it, and is `aria-busy` while answering, so screen readers hear the answer once.
  - **Simulated at 60fps:** 12-word answer: 1 word per frame, done 0.42s after its chunk. One 100-word burst: at most 3 words per frame, done 0.58s after. Five 20-word chunks over 0.4s: done 0.58s after the last. Slow stream: steady pace.
  - **Measured in WebKit and Chromium:**
    - **Chat page:** 1–3 words per screen update, last words 553–566ms after the network stream ended.
    - **Floating panel:** the same, last words 554–576ms after.
    - **Reduced motion (WebKit):** chunk-sized updates, 0ms after the stream ended.
    - **Earlier checks:** the Phase 2 and Phase 3 browser checks still pass.
- **Dev setup:** `backend/.env` now has `ENABLE_DEV_INTEGRATION_AUTH_BYPASS="false"`. The replacement backend started during Phase 3 is stopped. Your own `npm run dev` watcher had already restarted its backend at 22:50 (before the `.env` change), so it's still running with the bypass on. Restart it once: Ctrl+C in the terminal running `npm run dev`, then `cd /Users/prabhukandlur/Futurely/Futurely-2 && npm run dev`. That also clears the local auth rate limit, which heavy testing had hit (429 on login).

**Open issues**
- **The removed Canvas access token may still be valid in Canvas.** The student who owns it should revoke it in Canvas (Account → Settings → Approved Integrations / Access Tokens).
- **App-wide, not fixed:** the notification bell (`components/ui/NotificationBell.tsx`) builds its WebSocket URL from `NEXT_PUBLIC_API_URL`. When that is empty (as locally), it opens `new WebSocket('')`, which resolves to the current page URL and fails, then retries every 3 seconds forever. `ForcedLogoutWatcher.tsx` does the same but caps at 5 tries.
- The overlap bug and the "1 Issue" error have not reproduced in Chromium or WebKit. If "1 Issue" shows again, copy its text.
- The auth rate limit (60 requests / 15 min) is shared by everything on localhost, so heavy local testing can log out every local browser for up to 15 minutes.
- Dark theme: the page maps to the app's dark tokens. It works, but wasn't designed in the spec.

---

## Agent roadmap (agreed 2026-12-13)

Direction: one Futurely AI that answers questions and does things, always with the student's approval. The quick chat and Agent Mode merge into that one assistant over the steps below.

**Rollout rule:** anything that writes data stays behind an allowlist (the owner's account and the demo account) until the owner approves a wider rollout. Read-only lookups are already on for every account.

### Step 1 — Verify read-only lookups on a real account (in progress)
Run the lookup tools and `calculate_final_needed` on the owner's real HAC account; the owner checks the answers and the math before any new feature starts.

### Step 2 — Foundation
- **One multi-step approval card:** every proposed change in one list; approve all, or uncheck items first.
- **Undo:** a "Revert" action for anything the agent changed, stored per change so it can be reversed exactly.
- **Streaming:** agent answers stream like the quick chat (no 2.5 s polling).
- **Gemini-only:** the agent never falls back to OpenRouter or NVIDIA.
- **Built for the merge:** one tool registry (read tools from the lookup chat, write tools from Agent Mode), one loop, one SSE contract. Write tools are only offered to allowlisted accounts and always go through the approval card.

### Step 3 — Study plans into the planner
"Make me a plan for my calc final Friday and chem test Monday": reads assignments, grades and final-exam math, then proposes dated study tasks in one approval card.

### Step 4 — Grade rescue plans
"How do I get Chemistry to an A?": extends `calculate_final_needed` to category weights (Major/Minor/Daily) and upcoming scores from HAC. Math in code, never by the model; proposes planner tasks.

### Step 5 — Drafts
Drafts emails and messages to counselors or teachers from the student's real data. The student reviews and sends; the agent never sends anything itself.

### Later (not scheduled)
College list building, next-year course planning in one approval, practice sets from a unit, weekly opt-in check-ins.
