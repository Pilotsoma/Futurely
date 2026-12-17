# myFuturely — Landing Page Redesign Spec

You are redesigning the **landing page only** of myFuturely, an app that helps high school students go from their grades and transcript to a clear plan for college and career. The goal is a **cinematic, scroll-driven storytelling site** that feels premium and expensive, like an Awwwards-level studio built it. It must NOT look AI-generated.

Read this entire file before writing any code. Follow it exactly. If something here conflicts with how the existing codebase works, tell me before deviating.

---

## 0. Ground rules

- **Do not touch app logic, auth, routes, APIs, or any page other than the landing page.** Nothing outside the landing page should break. The one approved exception is in section 14.
- Work on the git branch `landing-redesign`. Never push.
- Adapt to the existing stack. Detect the framework first (Next.js / React / Vite / plain HTML). If React or Next.js, use `@gsap/react` (`useGSAP`) and clean up every ScrollTrigger on unmount.
- Work in **phases** (section 12). Stop after each phase, show me screenshots, and wait for my go-ahead.
- If an asset in section 9 is missing, build a **labeled placeholder** (a dark block with the filename written on it) so the motion can be built and tuned now. Never substitute stock-looking filler or generic illustrations.
- Never invent testimonials, user counts, school logos, ratings, or statistics.
- **The Phase 0 decisions in section 14 are final** and override anything else in this file.

---

## 1. Concept: "From the desk to the sky"

The page is one continuous camera move. It starts **grounded at a student's desk late at night** (messy, uncertain) and every scroll **lifts the viewer higher**, until they break through the clouds into a **sunrise above the clouds**. That's the future, clear and calm.

The **transcript** is the thread: the story starts on it, and one of its ruled lines literally becomes the path the viewer travels along.

Emotional arc: overwhelmed → understood → guided → rising → clear.

---

## 2. Tech stack

- **GSAP + ScrollTrigger** for all scroll-tied animation (GSAP and all its plugins are free).
- **Lenis** (`npm i lenis`) for smooth, weighted scrolling. Wire it to ScrollTrigger:
  ```js
  const lenis = new Lenis({ duration: 1.2, easing: t => Math.min(1, 1.001 - Math.pow(2, -10 * t)) });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add(time => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
  ```
- **Scroll-scrubbed transforms** for the camera moves (section 8). There are no image sequences.
- No other animation libraries. No Framer Motion on this page, no AOS, no animate.css.

---

## 3. Typography

**Font: General Sans** (Fontshare, free for commercial use). Download the woff2 files into `public/fonts/` and load them with `next/font/local` on the landing page only, preloading the 600 weight. The rest of the app keeps its own fonts. (Fallback during dev only: `https://api.fontshare.com/v2/css?f[]=general-sans@400,500,600&display=swap`.)

One family for everything. Hierarchy comes only from size, weight and color.

| Token | Size | Weight | Line height | Letter spacing |
|---|---|---|---|---|
| `display` | `clamp(56px, 9vw, 148px)` | 600 | 0.95 | -0.035em |
| `h2` | `clamp(40px, 5.5vw, 88px)` | 600 | 1.0 | -0.03em |
| `h3` | `clamp(26px, 2.6vw, 40px)` | 500 | 1.1 | -0.02em |
| `body-lg` | `clamp(18px, 1.4vw, 22px)` | 400 | 1.5 | -0.005em |
| `body` | 17px | 400 | 1.55 | 0 |
| `label` | 14px | 500 | 1.3 | 0 |

Rules:
- Headlines in **sentence case**. Never ALL CAPS headlines.
- No uppercase "eyebrow" labels above headings. The only small labels allowed are in-world details like timestamps ("11:47 PM") and dates on milestones.
- Left-align most text. Center only the final CTA.
- Max line length for body text: 34ch.
- Use real typographic characters (’ “ ” …).

---

## 4. Color: the color IS the story

Define as CSS custom properties. The page background shifts through these as you scroll (tween the variables with GSAP, scrubbed).

```css
:root {
  /* Night (Scenes 1–3) */
  --night-0: #0B0C10;   /* deepest background */
  --night-1: #15171D;   /* raised surfaces */
  --lamp:    #E9A867;   /* warm lamp light, used sparingly */
  --paper:   #EFE9DD;   /* transcript paper */

  /* Dawn (Scene 4) */
  --dawn-0:  #1C2638;
  --dawn-1:  #4E6584;
  --dawn-2:  #A9BCD3;

  /* Sunrise (Scenes 5–7) */
  --sun-0:   #FBF6EE;   /* cream background */
  --sun-1:   #F6DDB4;   /* warm gold haze */
  --sun-2:   #EDB872;   /* gold accent */

  /* Ink */
  --ink:      #12141A;  /* text on light */
  --ink-soft: #4A4F5C;
  --snow:     #F4F1EA;  /* text on dark */
  --snow-soft:#A7A9B0;
}
```

Hard bans: **no purple, violet or indigo anywhere. No gradient text. No neon. No multi-color gradient backgrounds.** The only gradients allowed are natural sky gradients (night → dawn → sunrise) that look like real light.

---

## 5. Motion system

Motion should feel **weighted, physical and calm**, like a real camera on a slider.

- **Scroll-scrubbed camera moves:** `scrub: 1` (smoothed), `ease: "none"` inside the scrubbed timeline.
- **Text reveals:** split headlines into **lines** (use GSAP SplitText, which is now free), wrap each line in an `overflow: hidden` mask, animate `yPercent: 110 → 0`, `duration: 1.2`, `ease: "expo.out"`, `stagger: 0.08`.
- **Element entrances:** `y: 40 → 0` plus `opacity: 0 → 1`, `duration: 1.1`, `ease: "power3.out"`. Use sparingly. Not every element animates.
- **Section crossfades:** `power2.inOut`.
- **Banned:** bounce, elastic, back easing; spinning; scale-pop entrances; fade-up on every single element; anything faster than 0.4s except hover states.
- **Hover:** buttons scale 1.0 → 1.02, arrow glyph shifts 4px right, `0.3s power2.out`.
- **Speed and pacing (no scroll-jacking):**
  - **Speed cap:** scrolling never runs faster than about 1.3 viewports per second (`app/_landing/scrollGovernor.ts`). Wheel input goes through Lenis's `virtualScroll` callback; arrow keys, Space/Shift+Space and Page Up/Down are smoothed and fed in under the same cap. A single wheel notch or a slow trackpad swipe is unchanged. Home/End still jump.
  - **First run only (your request):** once the reader has scrolled all the way to the end (within ¼ viewport of the bottom), the cap, the key smoothing and the snapping switch off for good on that device. The flag is `lp-seen-all` in localStorage. From then on, the page scrolls like plain Lenis: wheel and trackpad at full speed, keys native. Jumping to the bottom with End doesn't count unless the reader then goes back to the top and scrolls through. The fixed-speed entrances stay either way.
  - **What stays scrubbed:** only the camera moves (the hero push-in, the desk slide, the rise, and Scene 2's paper rearrange and chart).
  - **What plays at its own speed:** text reveals, the Scene 3 object drops and the Scene 5 screenshot rises play once their scene is entered and reverse when you scroll back up, so they always finish, even if you scroll past fast.
  - **Snapping:** a gentle snap to rest points inside the pinned scenes: transcript landed, Scene 2's insight complete, each Scene 3 object centred, each Scene 5 feature fully in view. It happens only after scrolling has stopped for 0.35s (and no pointer is down). It only glides forward, to a point at most 0.2 viewport ahead, over 0.7s with a sine ease. Any new input takes over at once.

---

## 6. Global elements

### Navigation
- Fixed, top, 72px tall, full-width, transparent background (no glass blur bar).
- Left: "myFuturely" wordmark (text only, no icon) in General Sans 600, 20px.
- Right: two text links, "How it works" (smooth-scrolls to Scene 3 via `lenis.scrollTo`) and "Log in" (`/login`), then a pill CTA button "Start your plan" (`/login?mode=signup`).
- Text color adapts to the scene: `--snow` over night/dawn, `--ink` over sunrise. Toggle with ScrollTrigger `onToggle` per section.
- Hides on scroll down (`yPercent: -100`), returns on scroll up.

### Buttons
- Pill, 52px tall, padding `0 28px`, `label` type at 16px/500.
- Primary on dark: `--snow` background, `--ink` text. Primary on light: `--ink` background, `--snow` text.
- Text plus a `→` that nudges on hover. No icon libraries.

### Grain
- A very subtle film-grain overlay over the whole page (SVG noise or tiny tiled PNG, `opacity: 0.04`, `pointer-events: none`). It keeps the night scenes from looking digital.

---

## 7. Scene-by-scene

Section heights below are scroll distances for pinned sections (`end: "+=X"`). Tune them by feel, but keep the proportions.

### Scene 1: The desk (hero)
- **Layout:** full viewport. Background is the still photo `/assets/desk-night.webp` (2560×1440), full-bleed with `object-fit: cover`. The desk and lamp are on the right (the laptop is about 66% across and 45% down); the left is dark, for the headline. It's the preloaded hero image. If the headline ever stops being readable over it, add a soft dark gradient on the left only.
- **Content (bottom-left, 8vw from left, 12vh from bottom):**
  - Label: `11:47 PM` (in `--lamp`, label style)
  - Display headline, on three lines:
    > A transcript,
    > twelve tabs,
    > and no idea what comes next.
- **Load animation (not scroll):** the photo fades in from black over 1.6s; then the label, then headline lines reveal with the masked line reveal (start at 0.4s).
- **Ambient:** a radial warm-light overlay on the lamp-lit wall that flickers almost imperceptibly (opacity 0.94–1, random, slow). Very subtle.
- **Scroll cue:** bottom-center, the word "Scroll" (label, `--snow-soft`) above a 1px × 48px line with a highlight that travels down it on loop. Fades out after 40px of scroll.
- **No CTA button in the hero.** The nav already has one. Let the scene breathe.

### Scene 2: Into the transcript (pinned, `+=294%`; was `+=250%`)
- **Pacing (your request):** the percentages below are written against the original 250% pin. The insight stretch (45–80%: rows splitting into chips, the headline, the GPA line) now plays 1.5× slower, so it takes 50% more scrolling. The push-in before it and the handoff to Scene 3 after it keep their pace. Implemented as a time warp in `deskTimeline.ts` (`SLOW`, `warp`, `stretchInsight`), so the written positions stay readable.
- **0–45% of scroll:** the **push-in**: a slow scroll-scrubbed zoom into the photo toward the laptop (`scale` 1 → 1.6, `transform-origin` on the laptop). Hero text fades and drifts up (`y: -60`, `opacity: 0`) in the first 15%.
- **40–45%:** while the zoom finishes, crossfade from the photo to a **real HTML transcript**: cream `--paper` sheet, slight 0.5° rotation, a soft realistic shadow, faint ruled lines, a typewriter/monospace-ish feel built with General Sans at 500 plus `font-variant-numeric: tabular-nums`. Rows:
  | Course | Grade |
  |---|---|
  | English III | B+ |
  | AP Calculus AB | A |
  | Chemistry | B |
  | AP Macroeconomics | A− |
  | Spanish III | A |
  | U.S. History | A− |
  | Computer Networking | A |
- **45–80%:** the rows **lift off the paper**. Each course name and grade detaches (slight z-lift: shadow grows, `scale 1 → 1.03`), then travels to a new position, rearranging into a clean "insight view" on the dark background:
  - A GPA trend line (SVG path) that **draws itself** (`stroke-dashoffset`) across 4 semesters.
  - Two groups of the same course chips: **"Strengths"** (Calculus, Networking, Spanish) and **"Room to grow"** (Chemistry, English).
  - Use precomputed start/end positions, or GSAP Flip, for the rearrange. Stagger the rows 0.05.
- **Text (left side, appears at ~50%, line reveal):**
  > Everything you’ve done
  > already says something.
- **Then at ~75%, below it, `body-lg` in `--snow-soft`:**
  > myFuturely reads your transcript and shows you where you actually stand.
- **80–100%:** hold, then everything fades slightly as one ruled line from the paper remains glowing (`--lamp`, 2px). That line hands off to Scene 3.

### Scene 3: The line becomes a path (pinned horizontal scroll, `+=400%`)
- A horizontal track (width ≈ 4.5 × viewport) translates left as the user scrolls down. Use `containerAnimation` for per-milestone triggers.
- **The path:** an SVG line running the full track width at ~60% viewport height with a gentle upward drift (it rises slightly from left to right, foreshadowing the climb). It **draws itself** in sync with scroll. Color goes from `--lamp` to `--dawn-2` along its length.
- **Milestones:** four stops. Each is a **real-looking object** (built in HTML/CSS with texture, or an image asset) sitting on the path. Each gets a date label and one line of copy. They enter as the path reaches them (`y: 30 → 0`, slight rotation settle, `power3.out`).

  1. **Spring, junior year**, object: a torn calendar page with a test date circled.
     > Know which tests to take, and when.
  2. **Summer**, object: an acceptance email for a summer program (printed-paper style).
     > Find the programs that fit your path.
  3. **Fall, senior year**, object: an essay draft with handwritten-style margin edits, next to a short college list on an index card.
     > Build your list. Write the essay that sounds like you.
  4. **Spring, senior year**, object: an envelope sliding open to reveal a letter.
     > Open the one you’ve been waiting for.

- **Background:** stays night, but begins easing from `--night-0` toward `--dawn-0` across this scene.
- **Banned here:** boxes with icons, numbered circles, "Step 1/2/3" labels, connecting dots. These are objects in a world, not a feature diagram.

### Scene 4: Rising (pinned, `+=200%`)
- The camera tilts up off the path and climbs. There is no image sequence for this scene. It's built from layers (`RiseSea.tsx`):
  - **Cut-out clouds** (`clouds/cloud-1.webp`, one image reused at different sizes, positions and opacities, some mirrored) start coming down from above during Scene 3's exit and drift down past the camera at different speeds: big near ones fast and lightly blurred, small far ones slow. Each fades out as it goes. They stay white all the way up (the cream `-warm` versions were dropped on 2026-12-13, when the sky stopped ending on peach), each with a soft oval fade and a faint halo so it sits in the sky.
  - **The cloud sea** (`clouds-above-back.webp`) rises from below the screen through the second half of the climb and lands exactly in its Scene 5 position.
- **Sky color:** scrub from the desk's dark tone through deep dawn blues to the time-of-day light blue (`--dawn-0` → `--rise-1` … `--rise-4` → `--day-top`, see `daypart.css`). No grey or slate tones. (Until 2026-12-13 it ended on the photo's peach, `--sky-peach`.)
- **One line of text, mid-climb, centered-left, `h2`, `--snow`:**
  > It gets clearer from up here.
  It reveals at 30% and fades out from 63% to 69% (was 35% and 57–65%; lengthened at your request, so it's fully shown for about 0.6 of a screen more scrolling). It's gone before the nav switches to ink at 69.5%. The clouds thin out around it while it's on screen (now 25–70%).
- End state: the camera breaks through the top of the clouds into bright, calm, warm light; the last frame is Scene 5's first.

### Scene 5: Above the clouds (features, each pinned `+=85%`; was `+=120%`, shortened at your request)
- **Background, built in layers for real depth** (the technique premium "floating on clouds" sites use):
  1. The time-of-day light-blue sky (`--day-top`), with a horizon glow (CSS, oklab): pale blue-white, a faint blush at the horizon, then the cloud sea's own tone. (Was `--sun-0` cream with a `--sun-1` gold glow until 2026-12-13.)
  2. `/assets/clouds-above-back.webp`: distant sea of clouds, moves slowly (`yPercent` about -10 across the scene).
  3. **The feature screenshot**, sitting *between* the cloud layers.
  4. `/assets/clouds-above-front.webp`: transparent cloud wisps in front, moving faster (`yPercent` about -35), that **overlap the bottom 15–25% of the screenshot**, so it looks like it's rising out of the clouds rather than sitting on a photo.
- Each feature rises with the front clouds parting around it, then drifts up and away while the front clouds close over the next one. These moves play at a fixed speed: the rise takes 0.9s and starts as the feature's stretch begins; the leave takes 0.6s and starts at 72% of it. Both reverse when you scroll back up. Only the cloud layers' drift is scrubbed.
- **Three features, shown one at a time.** Each rises up out of the clouds, holds center-stage, then drifts up and away while the next rises. Never shown side by side.
- **Each feature:** `h2` headline (left), one `body-lg` sentence (left, `--ink-soft`), and a **real screenshot of the actual My Futurely app UI** (right), floating with a soft, large, low-opacity shadow and a 16px radius. No device frames or fake phone mockups.
  - **Get the real screenshots yourself:** run the app, use Playwright to capture the relevant screens at 2× resolution, and save them to `/assets/ui/`. If a screen doesn't exist, tell me instead of faking it.

  1. > **Know where you stand.**
     > Your grades, your trends, your strengths, in one honest view.
  2. > **Know where you’re going.**
     > A college list scored against your own record, with the reaches marked.
  3. > **Never miss a step.**
     > Every deadline and next move, in order, before it sneaks up on you.

- **Screenshots to capture:** Classes page (feature 1), My Future → Colleges (feature 2), Plan (feature 3), using the demo account. Log in only once.
- **Ambient sky motion (Scenes 5 and 7, added 2026-12-13, `skyAmbient.ts`):** slow and subtle, so the sky feels alive while the reader rests. Only while the sky scenes are on screen, paused while the tab is hidden, transform and opacity only, and off entirely with reduced motion.
  - **Clouds:** the cloud sea sways sideways ±28px over 56s (about 1px/s); the front wisps sway the other way, ±40px over 40s (2px/s), for depth. Sine back-and-forth, so the loop never jumps. The photo is drawn 72px wider than the screen (`--sea-slack`) so no edge shows.
  - **Floating:** the screenshot bobs ±4px over 6s (sine), as if resting on air.
  - **Light:** the horizon glow breathes, a near-white band at the horizon between opacity 0.02 and 0.14 (±6% around 0.08) over 12s. A very faint, wide, skewed sunbeam (peak opacity 0.10) sweeps across once every 25s.
  - **Paper airplane** (`PaperPlane.tsx`): an SVG plane in the cream paper of Scene 3's objects (light near wing, shaded far wing and keel, a centre crease, a soft drop shadow). It glides across the upper sky every 30–40s at random, in either direction, at about 130px/s, on a gentle sine rise and dip with a slight overall climb or descent. It pitches with the path and banks where the path turns, and fades in and out at the screen's edges. A faint trail of 14 short dashes on its recent path fades behind it. Only ever one plane.
  - **Click the plane** (easter egg, your request): it does one loop-the-loop (34px radius, 1.1s) up and over from where it is, then speeds off the way it was heading with a small climb (0.9s), and the next flight keeps its usual 30–40s schedule. It has a slightly larger invisible hit area, since it's small and moving. The layer around it lets every other click through, and the plane is hidden when it isn't flying. It isn't keyboard-focusable: it's decorative (`aria-hidden`), and nothing depends on it.
  - **The plane never crosses text or the screenshot.** At launch it picks a height in the clear band between the nav and the highest visible headline, body, screenshot or footer (22px clear of each). If there's no such band, it waits 6s and tries again. During the flight it checks for overlap every 8 frames, so if a scroll or a leaving feature moves something into its way, it fades out over 0.5s and the next flight is scheduled. The first flight comes 7–11s after entering the sky.
  - **One clock for every copy.** The cloud photo exists three times (Scene 4's rising sea, Scene 5, Scene 7), and the page crossfades between them. Each motion drives all three copies with the same tween, so the handoffs stay seamless whenever the motion is paused.

### Scene 6: Proof
- **Skipped.** No real testimonials or numbers exist. Do not build this section.

### Scene 7: The ending (CTA)
- **Background:** the sunrise clouds, `/assets/clouds-above-back.webp`, so the page ends where the climb arrived: from the dark desk to the sunrise. (There is no morning desk photo.) It's the same photo as Scene 5, in the place Scene 5 leaves it, so the handoff is seamless.
- **Centered content:**
  > Same student.
  > Different view.
  `display` size, `--ink`, line reveal.
- **Below:** primary pill button "Start your plan →" linking to `/login?mode=signup`.
- **Under the button:** nothing. (The privacy line, "We never sell your data. Delete your account anytime.", was removed on 2026-12-13 at your request.) No privacy section.
- **Footer:** one minimal row, `label` size, `--ink-soft`: wordmark left; one "Contact" link right (`mailto:support@myfuturely.ai`). There are no Privacy or Terms pages, so leave them out. No four-column footer, no newsletter box, no social icon row.

---

## 8. Camera moves (no image sequences)

- There are no image sequences or canvas scrubbing. There will be no desk video, and Scene 4 is built from layers (see Scene 4).
- The desk push-in (Scenes 1 → 2) is a scroll-scrubbed `scale` on the still `desk-night.webp` (plus its lamp-light overlay), with the origin on the laptop, inside the Scene 2 pin (`scrub: 1`, `ease: "none"`).
- Animate only `transform` and `opacity`.

---

## 9. Assets (I will provide these; use placeholders until then)

All visuals share one look: **cinematic, photographic, natural light, shallow depth of field, slightly film-graded, no people's faces.**

| File | What it is |
|---|---|
| `desk-night.webp` | **Delivered.** The desk at night: lamp and laptop on the right (laptop about 66% across, 45% down), dark space on the left for the headline. 2560×1440. Scenes 1–2. |
| `clouds/cloud-1.webp` (and `-2`, `-3`) | Transparent cut-out clouds, reused for all of Scene 4's drifting clouds. The cream `-warm` versions are no longer used (since 2026-12-13); the files are still in `public/`. |
| `clouds-above-back.webp` | Wide sea of clouds at sunrise, seen from above, with no foreground wisps. 2560px wide. Scenes 4, 5 and 7, and the login page. |
| `clouds-above-front.webp` | Transparent PNG/WebP of soft cloud wisps only (alpha background), to sit in front of the screenshots. 2560px wide. |
| `ui/*.png` | Real app screenshots (you capture these, section 7, Scene 5). |
| Scene 3 objects | Build in HTML/CSS first (paper textures, realistic shadows). I may swap in photos later. |
| Scene 3 desk surface | Drawn in code (wood-fibre texture and lamp spill). Final, no photo coming. |

---

## 10. Anti-AI-slop rules (strict)

Do NOT use any of these:
- Purple / indigo / violet anything; gradient text; neon glows; glassmorphism / frosted-blur cards
- Rows of 3 or 4 identical cards with icons; bento grids; feature checklists with checkmarks
- Emoji; Lucide/Heroicons used as decoration; abstract blob shapes; floating 3D spheres
- Uppercase eyebrow labels above every heading; "badge" pills saying "New" or "AI-powered"
- Generic copy: *unlock, empower, revolutionize, seamless, supercharge, elevate, journey, game-changer, cutting-edge, all-in-one, your future awaits, take control*
- One-sentence-then-period-then-another-one-word-sentence rhythm. Drama by punctuation.
- Centering everything; huge `rounded-3xl` on every element; heavy drop shadows
- Fade-up on every element; bouncy or elastic easing
- Fake testimonials, fake logos, fake stats, "Trusted by 10,000+ students"
- Default Tailwind look (e.g. `bg-indigo-500`, `shadow-lg`, `rounded-xl` cards on gray-50)

If you're unsure whether something is slop, it probably is. Choose the quieter option.

---

## 11. Mobile, accessibility, performance

**Mobile: built 2026-12-16** (see Progress). The column layout covers any portrait screen and windows under 768px wide that aren't short; phones on their side keep the wide layout, compacted.
- Keep Scenes 1, 2 and 4 pinned but shorten pin distances by ~40%.
- Scene 3 becomes **vertical**: the path runs downward and the milestones stack, each revealing as it enters.
- Scene 5: screenshot above text, one feature per screen.
- Display type min 48px. Hit targets ≥ 44px.
- Lenis: keep native touch scrolling (don't enable `syncTouch`).

**Reduced motion (`prefers-reduced-motion: reduce`):**
- Disable Lenis, all pinning and all scrubbing. Show each scene as a static full-bleed image with its text, plus simple 0.4s opacity fades. The page must still tell the whole story.

**Accessibility:**
- Real semantic HTML: one `h1` (the hero headline), `h2` per scene. Decorative photos are `aria-hidden="true"` with empty `alt`, with the story told by the text.
- Contrast ≥ 4.5:1 for body text on every background, including mid-transition.
- Visible focus states (2px outline, offset 3px). Everything is keyboard-reachable. Tabbing to the nav shows it, even mid-page, so "Start your plan" is always one Tab away. The scroll keys are left alone when focus is in a form field, a button or a widget.

**Performance:**
- Lighthouse performance ≥ 85 on desktop. No layout shift from fonts or images (set dimensions).
- Preload the hero photo (`desk-night.webp`) and the 600-weight font. Lazy-load everything below Scene 2.
- Animate only `transform` and `opacity`. No animating `top/left/width/height/filter: blur` on large elements.
- 60fps scrubbing on a mid-range laptop. If a scene drops frames, simplify it and tell me.

---

## 12. Build phases (stop after each)

0. **Audit & plan.** Detect the stack, find the current landing page, sign-up route, existing footer routes, real features and any real testimonials. Write a short plan. **Wait for my approval.**
1. **Foundation.** Fonts, color tokens, type scale, Lenis + GSAP setup, grain, nav, buttons, all seven scene shells with placeholders.
2. **Scenes 1–2.** Hero, desk push-in, transcript rearrange.
3. **Scenes 3–4.** Horizontal path with milestones, the rise.
4. **Scenes 5–7.** Features with real screenshots, proof (if real), ending + footer.
5. **Polish.** Mobile, reduced motion, accessibility, performance, timing passes.

Phase 0 is done. Run Phases 1 and 2 back to back, then stop. After that, stop after each phase.

**At every stop:** use Playwright to take **at most 3 desktop screenshots (1440×900)** of the most important moments from that phase. No mobile screenshots. Review them against this spec and the anti-slop list, fix what's off, *then* show me.

---

## 13. Definition of done

- [ ] Scrolling top to bottom reads as one continuous camera move from a night desk to a sunrise above the clouds
- [ ] Background color shifts night → dawn → sunrise smoothly, tied to scroll
- [ ] Transcript rows visibly lift off the paper and rearrange into the insight view
- [ ] The glowing transcript line becomes the Scene 3 path
- [ ] Features show real app screenshots, one at a time
- [ ] "Start your plan" opens sign-up directly; "Log in" goes to /login
- [ ] Zero items from the anti-slop list
- [ ] General Sans only; headlines big, tight, sentence case
- [ ] Smooth on desktop and mobile; complete static story with reduced motion
- [ ] No other page or app functionality changed

---

## 14. Phase 0 decisions (final)

1. **Name:** myFuturely, everywhere.
2. **Sign-up:** add support for `/login?mode=signup` so the login page opens directly in sign-up mode. This tiny change to the login page is the **only** approved change outside the landing page.
3. **Feature 2 copy:** "A college list scored against your own record, with the reaches marked." The app has no careers feature, so never mention careers.
4. **Privacy:** one quiet line under the final CTA (Scene 7). No section.
5. **FAQ and "Open app":** removed. The nav gets a plain "Log in" text link instead.
6. **Font:** General Sans from Fontshare in `public/fonts/`, via `next/font/local`, landing page only.
7. **Scene 6 (proof):** skipped.
8. **Old landing components:** replace them. `Particles.tsx` stays untouched (the login screen and `InactivityWatcher` use it). Don't use Framer Motion or three.js on the new page.
9. **Git:** all work on the `landing-redesign` branch. Never push.
10. **Mobile is on hold.** Desktop only. Don't write mobile-specific code or take mobile screenshots until I explicitly ask.
11. **Screenshots:** at most 3 desktop screenshots per stop. I review the rest myself in the browser.
12. **Logo:** text-only "myFuturely" wordmark on the landing page. No icon. (The icon stays as the favicon and inside the app.)
13. **Display size:** the hero headline stays at `clamp(56px, 6.2vw, 112px)` so it fits in exactly 3 lines. "Same student. Different view." in Scene 7 gets its own larger size, up to 148px, since its lines are short.
14. **Font loading:** preloading all three General Sans weights (~72 KB) is fine.
15. **No commits** until I've seen the finished page and explicitly say to commit. Never push.
16. **Leave unrelated changes alone:** the existing uncommitted edits (`today.css`, `globals.css`, `v7.css`, `nextstep-mobile/`) are mine. Never modify, stage, commit or discard them.

---

## 15. Login / sign-up page redesign (approved exception to the landing-only rule)

The `/login` page (log in and sign up modes) must match the new landing page. It's the last frame of the story: you've climbed above the clouds, now you sign in.

**Must not change:** any auth logic, routes, Google sign-in, Student/Parent selection, email/password flow, forgot password, sign-up mode, `?mode=signup`, the terms/privacy pop-up during sign-up, validation, error handling, redirects. This is a visual redesign only. `Particles.tsx` stays in the codebase (InactivityWatcher uses it), just not on this page.

**Layout (desktop; mobile still on hold):**
- Split screen. **Left ~55%:** `public/assets/clouds-above-back.webp` full height, `object-fit: cover`, horizon around 50%. One line on it, bottom-left, `h3`, `--ink`: "Same student. Different view." (or for sign-up mode: "Let's map out what's next."). Nothing else on the image.
- **Right ~45%:** `--sun-0` cream panel, form vertically centred, max-width 400px.

**Form styling:**
- General Sans only (same `next/font/local` setup as the landing page). Text-only "myFuturely" wordmark at the top of the panel, links to `/`. No icon, no gradient.
- Heading `h3`, `--ink`: "Welcome back." (log in) / "Start your plan." (sign up). One `body` line under it in `--ink-soft`.
- Student/Parent: a quiet segmented control. Track `--ink` at 6% opacity, selected segment `--ink` with `--snow` text, pill-shaped.
- Inputs: 52px tall, `--paper`-tinted background or white, 1px `--ink` at 12% border, 12px radius, `label` style labels in sentence case above them. Focus: 2px `--ink` outline.
- Primary button: the landing page's dark pill (`--ink` bg, `--snow` text, arrow nudge on hover), full width.
- Google button: white pill with a 1px border, Google's own logo (required by their brand rules), "Continue with Google".
- Divider: a thin line with "or" in sentence case. No uppercase, no letter-spaced labels.
- "Forgot password?" and the log-in/sign-up switch: plain `--ink-soft` text links, underline on hover.
- Errors: plain text in a muted red under the field. No red boxes or toasts.

**Banned here too:** the galaxy/space illustration, purple/indigo/blue brand gradients, glassmorphism, glowing buttons, uppercase letter-spaced labels, "Your academic companion" style taglines.

**Motion:** minimal. The form fades up once on load (0.6s, `power3.out`); the image does a very slow scale from 1.04 to 1. Nothing else. Respect reduced motion.

**Accessibility:** labels tied to inputs, visible focus states, contrast ≥ 4.5:1 for all text.

## Progress

_Updated at every stop. Last update: 2026-12-16, after the mobile and tablet layouts. Phases 4 and 5 are done for desktop, and the page now works on phones and tablets._

All work is on `landing-redesign` as uncommitted changes. Nothing is committed or pushed. The unrelated uncommitted changes already in the repo (`today.css`, `globals.css`, `v7.css`, `nextstep-mobile/`) are untouched.

### Done
- **Phase 1, foundation:**
  - General Sans in `public/fonts/` via `next/font/local`, on the landing page only.
  - Tokens, type scale, Lenis + GSAP (`useGSAP`, everything cleaned up on unmount).
  - Grain, nav (hides on scroll down; tone follows the scene), pill buttons.
  - Text-only wordmark.
  - Old landing components deleted (`Particles.tsx` kept).
  - `/login?mode=signup` opens sign-up.
- **Phase 2, Scenes 1–2:**
  - Hero: 3 no-wrap headline lines, lamp flicker, scroll cue. (Built on a canvas sequence with placeholder frames; now the real photo, see "Real hero photo" below.)
  - Push-in, then crossfade to the HTML transcript.
  - Rows lift, and each row's paper strip carries its course and grade sideways and then down into a torn-paper chip, tilted ±1°. Nothing ever crosses: checked at 24 positions.
  - Tight GPA chart.
  - Two vertically centred columns, with the headline inside the left one.
  - The glowing ruled line hands off to Scene 3.
- **Phase 3, Scenes 3–4:**
  - Scene 3:
    - The camera slides across a dark desk (placeholder texture) with parallax: the desk moves at 0.85× the objects.
    - A hand-drawn pencil path (two wobbling passes) picks up exactly where Scene 2's line rests, then draws itself.
    - Four HTML/CSS objects at 52–62% of the viewport height, each with its own angle and offset. Each drops in when the path's tip reaches it, with a soft desk shadow underneath.
    - Captions use body-lg, at most 2 lines, set right next to their object.
    - At least one object is fully in view at every scroll position, apart from the instant the scene starts.
    - Exit: the travel ends with the envelope centred, holds, then the camera tilts up. From 86% of the pin, the desk, path, objects and captions slide down and fade out together.
  - Scene 3 → 4 handoff:
    - Scene 4 overlaps Scene 3's last screen, so its pin starts on the exact pixel where Scene 3's ends. The old 900px dead scroll is gone, along with the pieces scrolling up under the nav.
    - Scene 4's clouds start during Scene 3's exit (see the Scene 4 rework below).
  - Scene 4: sky dawn → sunrise, the one line shown only while the sky is dark enough, nav switches to ink once the sky lightens. (It started as a rise-sequence scrub with a placeholder; the sequence is gone, see below.)
- **Scene 4 rework (rise clouds):**
  - **No rise image sequence** (your decision: there will be no `seq/rise/` clip). The rise canvas, its placeholder and `RISE_SEQUENCE` are removed. The sequence scrubber now only serves the desk, so its per-scene placeholder option is gone too. Spec sections 7, 8 and 9 updated to match.
  - The CSS blob clouds are gone (`RiseClouds.tsx` and its CSS deleted). Scene 4's clouds are now `app/_landing/scenes/RiseSea.tsx`: real cut-out clouds plus the real photo `clouds-above-back.webp`.
  - **Sky:** one smooth blend from the desk's dark tone through deep dawn blues to the pale peach of the photo's top: `--dawn-0` → `--rise-1` `#19365F` → `--rise-2` `#24508A` → `--rise-3` `#5C93D0` → `--rise-4` `#B9D7EE` → `--rise-5` `#F1ECE0` → `--sky-peach` `#EDE1CB`. The rise leg now ends on peach, so Scene 5 no longer has a sky leg of its own. Checked frame by frame: no grey or slate mid-tones.
  - **Cloud sea:** the same photo element as Scene 5's background (same classes, so the same geometry). It rises from below the screen over the second half of the climb and lands exactly in its Scene 5 position. At the handoff, the last rise frame and Scene 5's first frame differ by at most 2/255 per pixel.
  - **Dawn-blue glow:** travels on the sea's top edge, so the photo's peach sky never fades straight into deep blue (that mix read as mid-grey). It fades out before the handoff.
  - **Drifting clouds** (the original version's motion, with real clouds): 17 clouds made from three cut-outs in `public/assets/clouds/`, at different sizes (26–130% of the screen width), positions, opacities and slight vertical squash, about half of them mirrored, several hanging off a screen edge. They start coming down from above during Scene 3's exit and drift down past the camera as it climbs, with a little sideways drift. Big near ones move about twice as fast as small far ones, and only the four biggest get a light blur (4–7px). Each fades in as it enters and fades out as it goes, and all are gone before the handoff to Scene 5.
  - **Idle drift:** the clouds keep moving slowly when the reader stops scrolling. Each sways sideways by 4% of its own width, easing back and forth over 24–37 seconds, staggered so no two move in step. Near clouds drift about 4–8px a second, far ones under 2px. It only runs while Scene 4's clouds are on screen, and it's off with reduced motion, including when the setting changes while the page is open. Checked: clouds move while parked mid-climb, nothing moves in Scene 5 or after reduced motion is turned on, and the handoff and title contrast are unchanged.
  - **Three shapes:** `cloud-1.webp` (tall cumulus), `cloud-2.webp` (wide puffy cluster) and `cloud-3.webp` (small scattered puffs), mixed so no two clouds in a row share a shape. In entry order: 1-2-3-1-3-2-3-1-3-1-2-1-2-3-2-1-3 (6 × cloud-1, 5 × cloud-2, 6 × cloud-3). cloud-3 takes six of the eight small, far, faint clouds, and every near or mid cloud is cloud-1 or cloud-2. If a shape's file is missing, that cloud falls back to cloud-1.
    - Per-shape edges: cloud-1 keeps its elliptical mask that rounds off its flat base. cloud-2's dense right side ends in a feathered oval that runs into the image edge (up to 20% alpha in the last pixel column), which read as a cut. A long horizontal fade from 55% of its width now dissolves it into haze. cloud-3 needs nothing.
    - Resolution: cloud-2 (736px wide) and cloud-3 (403px) are much smaller files than cloud-1 (1674px). At 2× screens, the closest cloud-2s (up to 72% of the width) are upscaled about 2–3×. They're blurred or soft anyway, so it doesn't show at 1440, but larger source files would help if you have them.
  - **White → cream:** each cloud cross-fades from its white version to its `-warm` version (all three shapes) between 74% and 90% of the climb, as the sky turns peach. A shape without a warm file would simply stay white.
  - **One continuous climb:** the cloud windows overlap so about 4–5 clouds are on screen through the whole rise. They no longer clear out for the line and come back after it. "It gets clearer from up here." appears mid-stream while clouds are still passing.
  - **Routing around the line:** while it's on screen, clouds pass on the right (from 58% of the width) or drift slowly through the open sky above it (it starts 42% down; the nav band fades the top 21%).
  - **Fading only behind the letters:** the whole-sky dip is gone. While the line is on screen, a second mask on the cloud layer fades clouds to about 28% of their opacity, only inside a soft ellipse around the line. Its size and position are measured from the title on every refresh. Everywhere else, clouds keep full strength.
  - **Shadow behind the line:** a very soft, wide radial shadow in the sky's own deep blue (at most 34% opacity at its centre, fading to nothing about 70% beyond the text). It fades in with the line reveal and out with the line.
  - **Cut-out base:** the image's base is a straight soft band, so a cloud entering from the top read as a strip. An elliptical mask now rounds off the ends of the base. The upper silhouette is untouched.
  - **Desk edge:** with clouds behind it, Scene 3's desk drew a hard horizontal line across them as it slid away. The desk's top edge now softens during its exit only (`--exit-fade`, `pathTimeline.ts`). Scene 3 itself looks the same until the exit.
  - **Removed:** the two blurred near-camera bands from the previous round, their images (`rise-near-a.webp`, `rise-near-b.webp`) and their generator (`scripts/landing-near-clouds.py`). Nothing else used them.
  - **Seam line removed:** the rise placeholder that drew it no longer exists.
  - **"It gets clearer from up here."** stays readable: at least 3.7:1 against everything behind it while it's fully shown (3:1 needed for large text), measured without the shadow. As a worst case, a full-opacity cloud parked directly behind the letters (shadow included) still measures 4.6:1. The page sweep now also flags the title at scroll y=6300 (2.5:1). That's 25% into the climb, before the line reveals, so its lines are hidden under their reveal masks and the sweep is measuring an empty box with a cloud behind it (checked on the frame). Not a real failure. The nav's worst moment at its crossover is 3.95:1, essentially unchanged (left as is, your decision).
  - **Placeholder labels** (file names and asset notes) only show with `?debug` in the URL.
  - **Checked:** handoff (rise's last frame against Scene 5's first: at most 2/255 apart), contrast sweep and axe (no new findings), title contrast (above), `?debug` labels, typecheck and lint. Frame rate on the dev server: every scene, the hero included, has the same 30fps median there, so Scene 4 is no slower than the rest. Production frame rate not re-measured this round.
  - Static (reduced-motion) version: same colour stops as a fixed gradient behind the line.
  - Nav switch to ink moved to 69.5% of the pin, where the new sky is equally far from snow and ink.
- **Phase 4, Scenes 5 and 7:**
  - Screenshots: captured with Playwright from the demo account at 1440×900, 2×, into `public/assets/ui/`: `classes.png` (Classes), `colleges.png` (My Future → Colleges, recaptured after the card fix below), and `roadmap.png` (My Future → Roadmap, feature 3; see the open issue on why it's cropped). Only for the capture, CSS hid the demo banner, the toasts, the What's New dialog, the chat button and Next's dev badge. The screens themselves are unedited.
  - Scene 5:
    - Overlaps Scene 4's last screen, so its pin starts where Scene 4's ends. Its cloud sea fades in at the height where the rise's sea is fading out.
    - One pinned stage, `+=360%` (120% per feature). Layers: cream sky with a gold horizon glow, the distant cloud sea (drifts −3vh), the screenshot, then front wisps (drift −7vh) over the screenshot's lower fifth.
    - Background: `clouds-above-back.webp` (2576×1718), a whole frame with its own peach sky, a dusty-rose horizon band (natural sunrise, not purple) and the cloud sea. It's full-bleed, placed so its horizon (33.8% down the image) sits at 52% of the screen, where the rise's cloud sea ends in Scene 4. Its pale top fades into the cream sky. The screenshots' upper halves sit against the horizon, and their lower halves are in the clouds. Checked at 1440×900, 1920×1080 and in the static version, where it sits behind the first feature and fades out below. Contrast sweeps of the full page (motion and static) find no Scene 5 failures.
    - Each feature rises out of the clouds while the wisps part (two pieces, soft-masked), holds, then drifts up and away as the wisps close. The headline uses the line reveal; the sentence enters (y 40 → 0).
    - The clouds thin out as the last feature leaves.
  - Scene 7:
    - (Superseded: the ending now uses the sunrise clouds, see "Real hero photo and sunrise ending" below.) The morning desk was a fixed layer behind the page. It cross-fades in (scrubbed) during the last feature's exit, so no edge scrolls up the screen. The photo's `src` is set only as the scene approaches.
    - "Same student. Different view." has its own size, `clamp(64px, 10vw, 148px)`.
    - Below it: the "Start your plan" pill (`/login?mode=signup`), the privacy line, and a one-row footer (wordmark, Contact).
    - A soft cream pool of light behind the centred text kept it readable on any photo (removed with the sunrise ending; the text no longer needs it).
  - Assets are checked on the server (`app/_landing/assets.ts`, `page.tsx`). Dropping in `clouds-above-front.webp` or a missing screenshot replaces its placeholder with no code change. Each screenshot has its own size, so a cropped one keeps its proportions.
- **Phase 5, polish (desktop):**
  - Reduced motion:
    - Rebuilt around one class, `html.lp-static`, set before paint (inline script in `page.tsx`, kept in step on client navigation by `Landing.tsx`). It's on when the OS asks for reduced motion or the app's own setting is on (`rm=1`). The two duplicated rule sets are now one.
    - Static story: the hero shows the desk photo, still. Then the transcript, the two insight columns, the four Scene 3 objects two by two, the rise on a dawn gradient, the three features stacked above a cloud sea, and the ending on the sunrise clouds.
    - Each scene's text fades in once (opacity, 0.4s). No Lenis, pins or scrubbing.
    - The nav sits at the top of the hero and scrolls away. It can't hide on scroll without motion, and fixed it would sit over the scenes.
  - Accessibility:
    - One h1, an h2 per scene, and labelled sections.
    - axe-core finds no violations, with or without motion. The fix that got there: SplitText now uses `aria: 'none'`, because its default put `aria-label` on `<p>`, which ARIA forbids.
    - Spaces between the h1's line spans and the ending's, so screen readers don't read "tabs,and".
    - The Scene 3 objects are `aria-hidden`: they're props, and their captions carry the story. The pencil grey on them is darker.
    - Each pill's focus ring takes the pill's own fill. Before, the nav pill's ring was ink on the night sky and the ending's was snow on cream, so both were invisible.
  - Contrast (rendered pixels behind every visible text box, 10th percentile):
    - Swept the whole page at 1440×900 (every 0.25 screen) and 1280×800 (every 0.3), with the nav forced visible, and in the static version. Everything passes, apart from the nav for a moment in Scene 4 (see below).
    - The nav's switch to ink in Scene 4 follows the smoothed timeline, so it stays in step with the sky (now at 69.5%, see the Scene 4 rework).
  - Performance (production build, run from a copy so the dev server's `.next` was untouched; Lighthouse-desktop network, 1350×940):
    - First paint about 0.31s, largest paint about 0.58s (the hero headline), blocking time about 10ms, layout shift 0. Three runs.
    - Transfer: JS about 250 KB, fonts about 190 KB (General Sans, plus the fonts the root layout preloads on every route), images about 40 KB.
    - Scrolling top to bottom with the GPU: 60fps median in every scene, p95 18.6ms, at most 3 frames over 33ms per scene.
- **Real hero photo and sunrise ending:**
  - **Hero:** the canvas image sequence is gone. Scene 1 is now the still `public/assets/desk-night.webp`, full-bleed (`object-fit: cover`), in an `<img>` with `fetchpriority="high"`, plus `<link rel="preload" as="image" fetchpriority="high">` in `app/page.tsx`. It's requested first, before every other asset. The 1.6s fade from black, the masked headline reveal and the scroll cue are unchanged.
  - **Lamp light:** the flickering warm overlay now sits on the lamp-lit wall behind the laptop, in photo coordinates, and is weaker (14% at its centre), because the photo already has its own lamp light.
  - **Push-in:** a scroll-scrubbed zoom, `scale` 1 → 1.6, over 0–45% of the Scene 2 pin. It continues through the crossfade to the HTML transcript (40–45%), so the camera doesn't stop and then cut. The origin is the laptop (66% across, 45% down the photo). It's computed in CSS from the photo's cover-fit size, so it stays on the laptop at any window shape. Measured at 1440×900: origin (976px, 405px), the laptop's centre. The lamp light zooms with the photo.
  - **Headline over the photo:** no gradient needed. Measured behind each line with the text hidden: the time label and lines 1–2 are on near-black (18:1). Line 3 ("and no idea what comes next.") runs across the desk's front edge: 13:1 at the 90th percentile and 4.1:1 at the single brightest pixel. Large text needs 3:1, and no 10px column of it falls below 4.5:1.
  - **Removed:** `app/_landing/sequence.ts` (the canvas scrubber and its placeholder frames) and `app/_landing/sequences.ts` (`DESK_SEQUENCE`, `HERO_FRAME`). No requests go to `seq/` any more.
  - **Ending (Scene 7):** the morning desk placeholder and the `desk-morning.webp` slot are gone. "Same student. Different view." now sits on the sunrise clouds: a copy of Scene 5's `clouds-above-back.webp`, with the same geometry and mask, lifted by Scene 5's full −3vh drift, on the fixed layer behind the page. It fades in underneath while Scene 5's own photo still covers it (from 230% to 170% of the viewport, before Scene 5 starts fading at about 134%). When Scene 5's layers fade and scroll away, the same sunrise just stays. Checked with all text hidden: from the end of Scene 5's pin to the bottom of the page, the background frames are pixel-identical (difference 0). The only change across the handoff is Scene 5's own drift finishing (mean 1.5/255, on the horizon line).
  - **Ending contrast** on the clouds (worst pixel): title 9.2:1, footer wordmark 12:1, privacy line 4.6:1, Contact 6.0:1. The cream pool of light behind the text is removed: it isn't needed, and it would have washed out the horizon.
  - **Scene 3:** the code-drawn desk texture is now final. Its `?debug` label ("desk-surface.webp · placeholder texture") and the label's styles are removed.
  - **Reduced motion:** the hero shows the photo, still (no zoom), and the ending has the sunrise clouds inside the scene. No sideways overflow.
  - **Checked:** typecheck and lint clean, no console errors, the LCP is the hero headline. 2 screenshots at 1440×900 (hero, ending).
- **Bugs found and fixed in Phase 5:**
  - **Layout shift of 1.0 and a wrong first paint.** Before JavaScript ran, Scene 3 overlapped the hero, so the first paint showed the desk and its props. They then jumped far down when the pins were built. Scenes 3–5 are now hidden until their scene is set up. CLS went from 1.0 to 0, and the largest paint is the hero headline instead of a line on the index card.
  - **Nav in the wrong tone at load** (ink on the night hero). The per-scene toggles were created before the scenes pinned, while they still stacked at the top, so Scene 5's "light" won and was never switched back. The nav now reads which scene is under it on every update and refresh.
  - The static page was 58px too wide (Scene 5's cloud sea).
  - A dark slate ellipse floated mid-screen at the end of the rise. (Gone for good with the Scene 4 rework.)
- **Login / sign-up page (section 15, approved exception), desktop:**
  - Files: `app/login/LoginForm.tsx` (markup and copy only) and a new `app/login/login.css`, scoped under `.lg` like the landing page's `.lp`. General Sans comes from the same `app/_landing/font.ts`.
  - Split screen: `clouds-above-back.webp` on the left 55% (sticky, full height). It's scaled to 142% of the panel's height so the horizon sits at 48%. One `h3` line, bottom-left: "Same student. Different view." (log in) or "Let’s map out what’s next." (sign up). The cream panel is on the right, with the form centred and at most 400px wide.
  - Form: text-only wordmark (links to `/`), `h3` heading ("Welcome back." / "Start your plan."), one `--ink-soft` line under it, a pill segmented control for Student/Parent, a white Google pill with Google's own logo, an "or" divider, 52px inputs with sentence-case labels tied to them, the dark pill with the arrow nudge, and plain `--ink-soft` links. Errors are plain muted-red text, with no boxes.
  - Sign up puts password/confirm and the two school-portal fields side by side, so the form is shorter. The school-portal box became a divider ("Your school portal (required)").
  - The forgot-password and terms pop-ups use the same type, colours and pill. Their content, checkboxes and behaviour are unchanged. The decorative inbox, mailbox, warning and back-arrow icons are gone (text instead); the close × stays.
  - Motion: the form fades up once (0.6s, power3.out), and the photo settles from 1.04 to 1 over 9s. Both are off with reduced motion (the OS setting or the app's `reduce-motion`).
  - Removed from this page: the galaxy background (`CosmicScene`, plus the `isDesktop` check that only chose it), the logo icon, the gradient wordmark and "Your academic companion". `CosmicScene.tsx` stays, because `/reset-password` still uses it.
  - **Logic unchanged:** every handler, state, API call, redirect, validation message, `?mode=signup`, Google link and the terms flow are the same code. Checked by diffing the file before and after: above the render, the only changes are the imports, the removed `isDesktop` check and the copy. In the render, every event handler, link and form attribute is the same; only `style=` became `className=`.
  - Checked at 1440×900 in the browser: Student/Parent switches, forgot password opens and closes with Escape, Sign up and Log in switch modes, the district picker opens, the focus ring shows, General Sans loads, no console errors. Typecheck and lint clean. Contrast: every text colour on its background is ≥ 5:1 (lowest: the placeholders, 5.0:1).
- **Earlier fixes:**
  - Display size now fits line 3 at 1280 and 1440.
  - Stray dot in the hero.
  - No scene text under the nav (checked across Scenes 2–4).
  - The sky is driven by one timeline, so it's correct after fast jumps.
- **Checks at the Scene 3 → 4 handoff:**
  - Scrolled one wheel notch (100px) at a time through the last 20% of Scene 3 and the first 20% of Scene 4, at 1440×900 and 1280×800. No objects or captions overlap each other or reach the nav band at any notch.
  - The emptiest frame now has 20% of the screen showing content, against 0.3% before.
  - A sweep of all of Scene 3 (every 4%) and Scene 4 (every 5%) finds no overlaps and no pieces under the nav.
  - Title contrast against the clouds behind it is at least 3.7:1, against at least 3:1 needed for large text.
  - Scrolling back up and fast jumps restore the same state. The sky is still correct at every checkpoint.

- **Scroll speed cap, fixed-speed entrances and snapping** (not committed yet):
  - **New `app/_landing/scrollGovernor.ts`, wired up in `Landing.tsx`:**
    - Lenis eases toward its target (expo-out, 1.2s). Because that ease restarts on every input, its speed is about 5.8/s × how far the target is ahead. So capping that lead at 0.22 viewport caps the speed at 1.3 viewports per second (first set to 1, raised at your request).
    - Wheel input beyond the cap is queued, up to half a viewport. Anything past that is dropped, so a hard flick travels less, never faster.
    - Keys are queued and fed in on GSAP's ticker under the same cap. A held arrow queues at most ¼ viewport ahead, Page Down/Space at most one page, so letting go stops the page promptly.
  - **Snap points:** registered by each scene in `motion.ts` (`registerSnaps`, `scrollAt`):
    - Scene 2: transcript landed (t=46), insight complete (t=78).
    - Scene 3: each object centred.
    - Scene 5: each feature at 42% of its stretch.
  - **Scene 5:** the scrubbed rise and leave are replaced by a small state machine (below / in / above, with 2% hysteresis). Each state plays fixed-speed tweens: the shot rises 0.9s, the text follows 0.15s later (its sentence over 0.8s), the leave takes 0.6s, and the wisps part and close as tweens. The back and front cloud drift and the final fade stay scrubbed. Scene 1–2 and Scene 4 text reveals and the Scene 3 drops were already fixed-speed.
  - **Unchanged:** reduced motion. There's no Lenis there, so the governor never starts; Page Down, Space and Tab behave natively.
  - **Checked at 1440×900, holding ↓ from top to bottom:**
    - It took 12.2s, with a top speed of 1.31 viewports/s (over 0.5s windows).
    - Time spent per scene: desk 3.0s, path 4.6s, rise 2.5s, features 4.7s.
    - **Cap only on the first run-through (your request):**
      - First visit: holding ↓ tops out at 1.3 viewports/s, and a 4,000px flick moves about 1,100–1,500px.
      - After an End jump: still capped (the flag isn't set).
      - After holding ↓ to the bottom: the flag is set. In the same visit, the same flick then moves the full 4,000px.
      - Return visit (reload): starts uncapped.
      - Holding ↓ once free runs at about 1.4–1.5 viewports/s. That's simply the key-repeat rate (40px per repeat), the same as before the cap existed.
    - **Scene 4's line lasts longer (your request):** it reveals at 30% (was 35%) and fades from 63% to 69% (was 57–65%); the cloud thinning around it moves with it. Checked with screenshots across 31–66%: no cloud crosses it and it reads clearly on the sky until it fades.
    - **Scene 2's insight made slower (your request):** the transcript → headline → chips stretch (written 45–80) is 1.5× longer in scroll. The push-in and the dim/handoff are unchanged; the pin grows from 250% to 294%. Checked: the sequence plays in the same order, the snap points follow the warp, and resizing mid-scene from 1280×800 to 1440×900 matches a fresh load (mean pixel difference 0.007/255).
    - **Features made faster (your request):** pin 120% → 85% per feature, rise 1.2 → 0.9s, leave 0.8 → 0.6s, text delay 0.25 → 0.15s. Holding ↓ now spends 3.8s in Scene 5 (was 4.7s), every screenshot still rises fully, and the handoff into the ending is unchanged.
    - Every screenshot rose fully (opacity ≥ 0.97), and screenshots along the way show each reveal and drop playing out.
  - **Other checks:**
    - A flick of 20 × 400px moved about 1,750px, at most 0.87 viewport/s (measured at the first cap of 1).
    - One 100px notch moves 100px; one 300px notch moves 300px.
    - Stepping down in 300px notches never gets pulled back (an earlier version, which snapped both ways within 0.3 viewport, trapped it at one point). Snaps only ever glide forward, 80–200px.
    - Tab reaches "Start your plan" mid-page.
    - No console errors. Typecheck and lint clean.

- **2026-12-13, light blue and the sky:**
  - **Time-of-day blues** (`daypart.ts`, `daypart.css`): the light sections (Scenes 5–7) and the login page use the app's light blues, set by the hour on the same boundaries as the dashboard greeting (morning, afternoon, evening from 5 PM, night from 9 PM). Dark text keeps at least 4.5:1 on each.
  - **Accent blue** `#A8C8FF` on the dark scenes: the logo, the Start your plan pill, one word per hero line, the latest GPA dot, and the transcript thread that becomes Scene 3's path. On the light sections the pill is the app's `#1D5BDC` with white text.
  - **Seamless sky:** the photo's own warm sky and its hard horizon line are no longer used. Only its cloud sea shows, feathered in over 16% of its height (`--sea-mask`), over one oklab horizon gradient that rides with it. The earlier colour-blend tint and Scene 4's dawn-blue "bridge" are gone (they made the seam and the grey band). Checked at 1440, 1920, 2560×1080 and 390 wide, and in the static layout.
  - **Hero:** "11:47 PM" removed; the desk photo is drawn at 1.3× and shifted left by 6% of its width (`PHOTO_ZOOM`, `PHOTO_SHIFT` in `laptop.ts`, matching `--photo-zoom`, `--photo-shift`), so the laptop sits nearer the middle. The laptop screen and the push-in follow it.
  - **Ambient sky motion** (spec, Scene 5): checked at 1440×900. Measured over 16s: sea about 1.4px/s at mid-swing, wisps about 3px/s the other way, bob ±4px over 6s, breath 0.02–0.14 over 12s, one beam sweep. The plane flew at y 160–200 over the first feature and y 122–189 over the ending ("Same student." starts at 220). Everything froze with the tab hidden and when scrolled back into Scene 4 (the plane is removed there). With reduced motion the layers aren't displayed and nothing is transformed. No console errors. With the GPU on (Apple M1), frame times in the sky were the same running as paused (median 16.7ms, 95th percentile 18.7ms), and 30s in the sky with plane flights had no long tasks.

- **2026-12-16, phones and tablets** (section 11):
  - **Two layouts** (`viewport.ts`). The column layout is for any portrait screen (phones, tablets) and windows under 768px wide that aren't short. Short landscape screens (a phone on its side, 520px tall or less) keep the wide layout with compact measurements. The story is rebuilt when a resize or rotation crosses between them (`Landing.tsx`).
  - **Scenes 1, 2 and 4:** still pinned, 40% shorter in the column layout (`deskTimeline.ts`, `risePinVh` in `handoff.ts`). On portrait screens the desk photo is drawn without the 1.3× zoom (`PHOTO_FIT` in `laptop.ts`).
  - **Scene 2:** the sheet's measurements are now CSS variables on `.s-desk__stage`, shared by the sheet and the laptop's PDF page, so the push-in still lands pixel for pixel at every size. Phones use a smaller sheet (40px rows, 14px text). The copy sits under the nav and the insight view at the bottom, with both chip groups side by side. Chip text is the row's own size, so a strip never changes size as it lands.
  - **Scene 3 runs down the screen** (`pathColumn.ts`): the pencil path draws downward and swings between the four objects, each centred in turn, with its caption under it. It has the same entrances, desk shadows, snapping and exit as the row version, and Scene 4's clouds still start with the exit. Short landscape screens draw the objects at 75% (`pathTimeline.ts`).
  - **Scene 4:** the cut-out clouds are drawn 1.45× larger on tall screens, about the same centres.
  - **Scene 5:** the screenshot sits above its text, its lower edge on the horizon, one feature per screen. The text is drawn over the wisps.
  - **Nav:** on phones, the wordmark, Log in and the button. "How it works" is hidden. Every target is at least 44px.
  - **Touch:** finger scrolling is never speed-capped or snapped (`scrollGovernor.ts`); Lenis still leaves touch native.
  - **Desktop unchanged:** at 1440×900, 31 frames across the page match the earlier capture apart from mid-animation moments (plane, letter), with the same scroll length. The one desktop change: the hero's size floor is now 48px (was 56px), so its longest line fits between 768px and 903px wide.
  - **Checked:** 320×568, 375×667, 390×844, 430×932, 667×375, 844×390, 932×430, 768×1024, 1024×768 and 1024×1366, plus reduced motion at 390×844 and 844×390. No sideways overflow, no console errors, no text under the nav or off screen. A rotation mid-page rebuilds the right layout with no errors. Typecheck and lint clean. Not checked on a real device.

### Next
- **Your review** of the whole page in the browser, with and without reduced motion.
- **A check on real phones** (iOS Safari and Android Chrome): the toolbar showing and hiding, notches in landscape, and touch scrolling feel.
- **The demo account’s real-looking Canvas data** (see open issues), if you want it gone from the app as well as from the landing page.
- **`clouds-above-front.webp`** when it arrives, then a timing pass for Scene 5's wisps.

### Open issues and deviations
- **Ambient plane on short or narrow screens:** it only flies when there's a clear band of sky above the text, so on screens where the headline sits high (some mobile sizes), flights are often skipped. Not tuned in the mobile pass.
- **Hero below the 48px display minimum on phones.** At 48px, "and no idea what" doesn't fit a phone's width, so "next." would sit on a line of its own. The hero is sized so that line fits: 47px at 390 wide, 38px at 320. "Same student. Different view." is sized the same way: 52px at 390, 50px at 375, 43px at 320. Phones on their side use 6.2vw for the hero (41px at 667 wide, 58px at 932), so its longest line fits under the nav.
- **Login page on phones:** not part of this pass (landing page only). It still has only the one rule (under 768px the photo hides).
- **Ambient motion inside Scene 4:** the rising sea's copy of the glow and beam is driven by the same tweens but frozen outside Scenes 5–7, so during the climb it shows whatever state the light was last in. Both are faint, so it doesn't show.
- **Scrollbar dragging isn't speed-capped.** It's native, and capping it would mean fighting the pointer. The entrances that play at their own speed still complete when it's used, and snapping waits until the pointer is released.
- **Home/End jump** straight to the top or bottom instead of travelling there at the capped speed.
- **A very hard flick is partly dropped.** Anything beyond half a viewport over the cap is dropped rather than played back later, which would have kept the page moving after the reader stopped.
- **Snapping only goes forward** (as GSAP's directional snap does), so stopping just past a rest point doesn't pull you back. There's one more rest point than asked for: Scene 2's insight complete.
- **Scene 2's paper rearrange and GPA chart stay scrubbed.** They weren't on the list of things to make fixed-speed, and and the insight part of it is now 1.5× slower in scroll (see Scene 2).
- **Login, sign up is taller than the screen:** at 1440×900, the student sign-up form runs to about 1280px, so the panel scrolls while the photo stays put. Its screenshot shows the top of the form, down to "School district".
- **Login, errors sit above the button, not under each field.** The page has one shared error message, not one per field. Putting each error under its own field would mean changing the validation code, which section 15 rules out.
- **Login, narrow screens:** mobile is on hold, so the only mobile rule is one media query: under 768px the photo hides and the form takes the full width. No mobile design or testing yet.
- **Login, copy written for this page:** the line under each heading ("Pick up where you left off.", "It takes a few minutes. Have your school portal login ready.", and one each for parent and teacher sign-up) and the button's case ("Log in", was "Log In").
- **Login, `globals.css` still has the old `.ns-login-card` rules.** They no longer match anything. I left them, because `globals.css` holds your unrelated uncommitted changes.
- **Feature 3 uses the Roadmap screen, not Plan (your decision).** The demo account's Plan page is full of synced Canvas items with what look like real course codes and school clubs (for example "4b - MCTC-NETWORKING II A FALL 2026 (8686VA-1)", "JHS FBLA 2026-2027"), so it stayed off the page. The copy ("Never miss a step. Every deadline and next move, in order…") is unchanged.
- **The Roadmap shot is cropped.** Its "12th grade, fall: this semester" panel lists the same Canvas items, naming a real district and school ("Katy ISD CTE CTSO Guidelines Signature Page", "Jordan High School FBLA Photo Consent Form"). The shot stops just above that panel (1440×678 at 2×, wider than 16:10). It shows the header, progress, credits by category and the four-years timeline, so the page's "Next actions" aren't in it.
- **That Canvas data is still in the demo account.** Anyone using the public demo login sees it on Plan and Roadmap. `demoAccount.ts` says the account must never hold real student data. Not changed here: clearing it means deleting rows in the shared database and disconnecting the account's Canvas link.
- **Colleges card fixed in the app (approved exception).** On My Future → Colleges, the "Colleges added" bars overflowed their card. The mix caption ("1 far reach, 1 possible, 1 likely, 1 reach") couldn't wrap, so it widened the grid column, and the bars stretched with it. It now wraps inside the 150px box: `app/(app)/colleges/future.css`, `.mf-pd`. Checked at 1280, 1440 and 1536 wide: the box ends 23–25px inside the card. Together with `/login?mode=signup`, that's the second change outside the landing page.
- **Logins:** the spec says to log in once. I logged in six times in all: five while working out the first capture (the app's auth doesn't survive a saved session), then one for the Colleges and Roadmap recapture. I stayed under the login limit (10 per 15 minutes) so the shared demo account wouldn't lock.
- **Lighthouse itself didn't run.** Downloading it was blocked in this session, so the figures above are the same metrics measured directly. At those values Lighthouse's desktop performance score would be well above 85, but that's an estimate, not a score.
- **Nav crossover in Scene 4:** for a moment while the sky passes mid-blue, the nav text measures 4.2–4.4:1 (4.0:1 at worst). That's the most any single text colour can get on that sky. The nav is also hidden while scrolling down. Left as is (your decision).
- **Without JavaScript** the page shows all its content (the `<noscript>` CSS reveals every hidden starting state), but in the animated layout, so scenes overlap. Not in the spec; noted only.
- **Missing assets (placeholders until they arrive):** only `clouds-above-front.webp`. `desk-night.webp` is in; there will be no desk clip, no morning desk photo and no desk-surface photo (Scene 3's code-drawn texture is final).
- **Display size:** lowered from `clamp(56px, 9vw, 148px)` to `clamp(56px, 6.2vw, 112px)` so the hero's longest line fits. This also shrinks "Same student. Different view."
- **Scene 3 track:** about 2.3 screens wide, not the spec's ≈4.5, so every scroll position has an object in view. The pin is still `+=400%`; travel takes 80% of it, then a hold and the exit.
- **Scene 2 → 3 instant:** the first frame of Scene 3 is still Scene 2's ending (dimmed, one glowing line), so that single frame is mostly dark by design. The next notch has the desk and the first object.
- **Chip order:** follows paper order (Strengths: Calculus, Spanish, Networking. Room to grow: English, Chemistry), so pieces never cross on the way.
- **Font preload:** all three General Sans weights preload (about 72 KB). `next/font` can't preload only the 600 weight.
- **`clouds-above-back-original.webp`** (the same photo with a strong blue cast, unused) moved out of `public/` to `design-assets/` at the project root, so it isn't deployed or served.
- **Scene 5 cloud motion:** the spec's −10% / −35% drifts are applied as −3vh / −7vh, so the wisps keep covering a fifth of each screenshot across all three features. When the real cloud images arrive, they may want retuning.
- **Scene 5 → 7:** the last feature drifts away too (the spec only describes features handing over to each other), leaving the sunrise clouds behind the ending's text.
- **Hero photo resolution at full zoom:** at 1.6× on a 2× (Retina) screen, the 2560px photo is upscaled about 2× by the end of the push-in. That's while it's crossfading into the transcript, and the photo is soft and grainy anyway, so it doesn't show at 1440. A 3840px version would keep it sharp.
- **Illustrative content:** the transcript, the GPA trend (3.21 → 3.67, consistent with the grades) and the text on the Scene 3 objects are invented and generic. No real schools, programs or people.
- **Stray marks on the right in Scene 3:** I couldn't reproduce them after the rebuild. A pixel and element scan of the right side found only caption punctuation, wood fibres in the placeholder texture, and the small placeholder label (now behind the objects).
