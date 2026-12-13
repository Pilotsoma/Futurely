---
name: Futurely
description: AI academic planner for high schoolers — grades, roadmap, and what-if GPA scenarios.
colors:
  ink: "#12141A"
  ink-soft: "#4A4F5C"
  ink-faint: "#6B707A"
  accent: "#E9A867"
  cream: "#FBF6EE"
  canvas: "#FAF8F4"
  paper: "#EFE9DD"
  snow: "#F4F1EA"
  surface: "#FFFFFF"
  user-bubble: "#F1EEE8"
  line: "rgba(18, 20, 26, 0.12)"
  line-soft: "rgba(18, 20, 26, 0.08)"
  hover: "rgba(18, 20, 26, 0.05)"
  error: "#A3372B"
  error-alt: "#B4442F"
  warn: "#7A4E0E"
  night: "#0B0C10"
  # Signed-in app, including Futurely AI (light-blue theme, tokens in app/globals.css)
  app-bg: "#EEF3FF"
  app-surface: "#FFFFFF"
  app-surface-2: "#F5F7FC"
  app-border: "#DFE6F3"
  app-primary: "#1D5BDC"
  app-blue: "#2979FF"
  app-tint: "#E4EDFF"
  app-tint-soft: "#F2F6FF"
  app-heading: "#123692"
  app-nav: "#0D1829"
typography:
  display:
    fontFamily: "General Sans, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "40px"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "General Sans, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "32px"
    fontWeight: 600
    letterSpacing: "-0.02em"
  title:
    fontFamily: "General Sans, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    letterSpacing: "-0.01em"
  body:
    fontFamily: "General Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "General Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 500
  numeric:
    fontFamily: "Geist, General Sans, ui-sans-serif, sans-serif"
    fontWeight: 500
    fontFeature: "tabular-nums"
rounded:
  hairline: "2px"
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  composer: "24px"
  pill: "999px"
spacing:
  gutter-desktop: "40px"
  gutter-phone: "16px"
  nav-height-app: "64px"
  nav-height-marketing: "72px"
components:
  button-primary:  # marketing pages
    backgroundColor: "{colors.ink}"
    textColor: "{colors.snow}"
    rounded: "{rounded.pill}"
    height: "52px (forms, hero) / 44px (nav) / 32px (compact)"
    fontWeight: 500
  button-primary-app:  # signed-in app, including Futurely AI's New chat
    backgroundColor: "{colors.app-primary}"
    textColor: "#FFFFFF"
    rounded: "{rounded.pill}"
    fontWeight: 500
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    border: "1px solid {colors.line}"
    rounded: "{rounded.pill}"
  segmented:
    backgroundColor: "rgba(18, 20, 26, 0.06)"
    rounded: "{rounded.pill}"
  card:
    backgroundColor: "{colors.surface}"
    border: "1px solid {colors.line-soft}"
    rounded: "{rounded.xl}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    border: "1px solid {colors.line}"
    rounded: "{rounded.md}"
  input-focus:
    border: "1px solid rgba(18, 20, 26, 0.3)"
    ring: "0 0 0 3px rgba(233, 168, 103, 0.25)"
  input-focus-app:
    ring: "0 0 0 3px rgba(41, 121, 255, 0.25)"
  badge:
    rounded: "{rounded.pill}"
    padding: "2px 8px"
---

# Design System: Futurely

Futurely has two looks, one per audience moment:

- **Marketing pages** (the **landing page**, `app/_landing/`, and **login**, `app/login/`): "A desk lamp at night", warm cream, ink and one amber accent. Most of this document describes it.
- **The signed-in app** (every page behind login, **including Futurely AI**, `app/(app)/ai/`): the **light-blue app theme**. See "The signed-in app: light-blue theme" below. Where a rule elsewhere in this document conflicts with that section, that section wins inside the app.

The older neomorphic, sidebar system is **legacy**. It is listed under "Legacy, being migrated" at the end, and must not be used on new work.

## Overview

**Creative North Star: "A desk lamp at night"**

Futurely is a calm, warm place to think about school: grades, a four-year roadmap, a planner and an AI advisor. The look is paper and ink under one warm lamp. Warm cream and paper backgrounds, near-black ink for text and actions, and a single amber accent. Surfaces are flat and quiet, separated by thin lines rather than shadows. The people using it (students, parents, counselors, teachers) are reading real numbers, so the interface stays out of the way and lets the content lead.

A separate, deliberately loud layer exists for gamification and prestige (rainbow/mythic/curse badge effects, gold/void/white avatar frames, box-opening reveals). That layer may be as expressive as a reward deserves. It is **not** part of the core UI's restraint, and it must never leak into navigation, buttons, forms or data display.

**Key Characteristics:**
- Warm and quiet: cream/paper grounds, ink text, one amber accent.
- On marketing pages, actions are ink pills and nothing is blue. Inside the app, actions are blue (see the app theme section).
- Flat surfaces with 1px hairlines and at most one soft shadow.
- One type family (General Sans) for words; Geist for numbers.
- No generic SaaS-template look (purple gradients, glow, gradient text) and no childish styling, even though the audience is teenagers.

## Colors

These are the **marketing page** colors (landing and login). The signed-in app has its own palette: see "The signed-in app: light-blue theme".

A warm neutral base with one ink color that means "act here" and one amber accent. Light mode is cream and paper; the marketing page also has a night scene (`#0B0C10`) with snow-colored text.

### Action
- **Ink** (`#12141A`): primary text and the fill of every primary button. The color that means "do this".

### Accent
- **Amber** (`#E9A867`): the only accent. Used for focus glow, small highlights, the lamp light on the landing page and, at low strength, soft warm washes. Never a button fill and never used for body text (it fails contrast on cream).

### Neutral
- **Cream** (`#FBF6EE`): login background.
- **Canvas** (`#FAF8F4`): a warm page background for marketing surfaces. (It was the chat's background until the chat moved to the app theme.)
- **Paper** (`#EFE9DD`) and **Snow** (`#F4F1EA`): paper tones on marketing pages; Snow is also the text color on ink buttons and night scenes.
- **Surface** (`#FFFFFF`): cards, inputs, menus and panels, one step up from the page.
- **Soft fill** (`#F1EEE8`): soft warm fills on marketing surfaces.
- **Ink Soft** (`#4A4F5C`): supporting text, labels, metadata.
- **Ink Faint** (`#6B707A`): placeholders, timestamps, the least important line. Still meets contrast on cream.
- **Lines**: ink at low opacity, `rgba(18,20,26,.12)` for controls and `rgba(18,20,26,.08)` for panels. Hover fill is ink at `.05`.

### Status
- **Error** (`#A3372B` on login, `#B4442F` in the app's chat): muted reds chosen to stay readable on cream (6:1 and above). Not the bright `#EF4444`.
- **Warning** (`#7A4E0E`): muted amber-brown for warning text.
- Grade and status colors in data views stay muted and are always paired with a text label, never color alone.

### Banned on marketing pages
- **Blue, cyan and purple** are not marketing-page colors. No blue buttons, links, focus rings, borders or highlights on the landing page or login; no cyan "info"; no purple status or decoration anywhere. (On marketing pages blue may appear only inside illustration, such as the night-to-dawn sky.) Inside the signed-in app, blue is the theme: see below.

### Dark mode
The signed-in app has a navy dark theme (the dark values of the same tokens in `globals.css`); Futurely AI follows it through its `--c-*` tokens. The marketing pages have no dark mode.

### Named Rules
**The One Signal Rule.** On marketing pages, ink marks the one thing to do on a view: the primary button is an ink pill, and there is one per view. Amber marks the one thing to notice: a focus glow, a highlight, a light source. If a screen has two ink pills or amber in three places, something else should have been neutral.

**The Reward-Layer Containment Rule.** Rainbow/mythic/curse/gold/void animated color effects belong exclusively to earned gamification cosmetics (avatar frames, prestige tags, box reveals). They never apply to navigation, buttons, inputs, tables or any element whose job is reading real data.

## The signed-in app: light-blue theme

Every page behind login uses this theme, **Futurely AI included**: Today, Classes, Plan, My Future, Settings and the AI chat all share it, so moving between them never changes the look. The tokens live in `app/globals.css` (`:root` for light, `html[data-theme="dark"]` for the navy dark theme); shared app components are in `app/v7.css` (`t7-` classes). The AI chat (`app/(app)/ai/chat.css`) maps its own `--c-*` tokens onto these, so it follows both themes automatically.

### Colors
- **Page** (`--bg` `#EEF3FF`): the light-blue background behind every app page.
- **Surface** (`--surface` `#FFFFFF`) and **Surface 2** (`--surface-2` `#F5F7FC`): cards, panels, menus, inputs; Surface 2 for quiet fills inside them.
- **Borders** (`--border` `#DFE6F3`, `--border-2` `#EAEFF8`): blue-tinted hairlines.
- **Primary** (`--primary` / `--link` `#1D5BDC`): primary buttons (`.t7-btn.pri`, the AI chat's "New chat"), links, the selected state. In dark mode, filled primary buttons turn cream (`#F4EAD5`) with navy text.
- **Blue** (`--blue` `#2979FF`): the accent: focus rings, small highlights, the AI chat's bullets and icons, chart lines.
- **Tints** (`--b50` `#F2F6FF`, `--b100` `#E4EDFF`, `--b200` `#C8DBFF`): hover fills, the student's own chat messages (`--b100`), selected rows, soft badges.
- **Headings** (`--h1c` `#123692`): page titles. **Text** uses `--text`, `--text-secondary`, `--text-muted`.
- **Nav** (`--nav-bg` `#0D1829`): the navy top bar in both themes.

### Rules
- Use the tokens, never raw hex, so light and dark both work.
- Focus: a soft blue ring (`0 0 0 3px rgba(41,121,255,.25)`) or the app's 2px outline. Not amber.
- Shadows: the app's blue-tinted card shadows (`--sh`, `--panel-shadow`) are part of this theme.
- Status colors stay muted and always come with a text label.
- The warm cream/amber palette above is for marketing pages only: don't bring it into app pages.

## Typography

**Text Font:** General Sans (self-hosted, `app/_landing/font.ts`; weights 400, 500 and 600 only), used for headings, body and every control. Token: `--font-sans`; headings use `--font-h`, which points at the same family.
**Numbers Font:** Geist (`--font-n`, always with `font-variant-numeric: tabular-nums`), used for numbers and data.

**Character:** One family for all words, so hierarchy comes from size, weight and tracking, not from switching fonts. The landing page, login, chat and app share it. Numbers use Geist because General Sans has no tabular figures, and grades, GPAs and credits must line up in columns and not shift as they change.

Clash Grotesk (old display font) and Inter (old body font) have been removed; their files and loaders are gone. Do not reintroduce them.

### Hierarchy
- **Display** (600, 40px, -0.02em): the one greeting or headline a screen opens with (`.t7-hello h1`).
- **Headline** (600, 32px, -0.02em): page titles (`.t7-ph h1`, `.pl-head h1`).
- **Section** (600, 22–30px, -0.02em): section and card headings, and the 22px wordmark.
- **Title** (600, 17–21px, -0.01em): panel and list headings (`.t7-sec-h h2`).
- **Small heading** (600, under 17px, no tracking): compact headings inside cards and menus.
- **Body** (400, 16px, 1.55 line-height): paragraphs and default UI text.
- **Label** (500, 12.5–15px, no tracking): nav items, tabs, chips, badges, table headers. Small text that still needs to be read quickly, not shrunk arbitrarily.
- **Numeric** (Geist, 500–600, tabular): GPAs, grades, percentages, credits, counts and table figures. The dashboard KPI number is 600 52px -0.02em. A unit or word next to a number (for example "credits") stays in General Sans.

### Named Rules
**The Tracking Rule.** Tighten only large text: -0.02em at 22px and above, -0.01em from 17 to 21px, and none below 17px. Body and labels are never tracked.

**The Numbers-Are-Geist Rule.** Any figure a student compares or scans (a GPA, grade, credit count, table cell) is set in Geist with tabular numerals. Words stay in General Sans.

**The Three-Weights Rule.** Use only 400, 500 and 600. General Sans ships no 700 or italic file, so `bold` renders as 600 and italics are synthesized; avoid relying on either.

## Layout

A **top navigation bar**, not a sidebar. The marketing page uses a fixed, transparent 72px bar whose text switches between snow (on night scenes) and ink (on paper). The signed-in app uses a sticky 64px bar with 16px corners above a fluid main column, which becomes a floating tab bar on phones. Content is centered in a readable column: chat messages and the composer sit in a 720px column. Desktop gutter is 40px, dropping to 16px on phones.

## Elevation & Depth

Depth comes from lines and paper tone, not from shadows. A surface is separated from the page by a **1px hairline** (ink at .08–.12 opacity) and, where it needs to float, **at most one soft shadow**. No double-direction neomorphic shadows, no coloured shadows, no glows (other than the amber focus ring).

These depth rules describe the marketing pages; app pages use the app theme's shadow tokens.

### Shadow Vocabulary
- **Soft float** (`0 4px 24px rgba(18,20,26,.06)`): panels that sit on the page (also the AI chat's composer).
- **Menu** (`0 12px 32px rgba(18,20,26,.08)`): dropdowns, popovers, tooltips.
- **Small lift** (`0 1px 2px rgba(18,20,26,.08)`): the selected option in a segmented control.
- **App card** (`--sh`: a 1px hairline shadow plus one wide whisper): cards in the signed-in app.

### Named Rules
**The One Shadow Rule.** A surface gets a hairline border, and may add one soft, neutral shadow. Flat is finished: a button or input with no shadow is correct, not incomplete.

## Shapes

Radii are what is built, from small to large:
- **2px**: hairline marks, landing-page photo strips.
- **6px**: small tags and code chips in chat.
- **8px**: rows inside menus and lists.
- **10–12px**: inputs, dropdown panels, small icon buttons.
- **16px**: the app navigation bar, images on the landing page.
- **18–20px**: chat bubbles (18px) and panels and cards (20px).
- **24px**: the chat composer.
- **999px**: every button, segmented control, badge and pill.

No sharp corners in the core UI; no radius outside this scale.

## Components

### Buttons
- **Primary (marketing pages):** fully rounded ink pill (`#12141A` fill, snow text, weight 500). 52px tall on forms and hero CTAs (login "Log in", landing), 44px for the landing nav CTA, 32px for compact row actions. Hover is a small opacity drop (.88) or a 1.02 scale with the arrow nudging right; disabled drops to .45 opacity. No shadow.
- **Primary (app):** the blue `--primary` fill with white text (`.t7-btn.pri`; the AI chat's 44px "New chat" pill and 32px row actions follow it). Cream with navy text in dark mode.
- **Secondary:** white or transparent pill with a 1px line border and ink text.
- **Quiet / icon:** no fill and no border at rest, ink-at-.05 fill on hover, 10px radius for square icon buttons.
- **Segmented control:** an ink-at-.06 pill track holding pill buttons; the selected one turns white with the small-lift shadow.

### Badges
- Pill radius, 2px/8px padding, muted color with a text label. Prestige cosmetics alone may use the animated rainbow/mythic/curse/legendary effects.

### Cards / Panels
- **Corner Style:** 20px (16px for compact cards).
- **Background:** Surface, 1px line border.
- **Shadow:** none, or one soft float. No hover lift-and-shadow.
- **Internal Padding:** at least 16px.

### Inputs / Fields
- **Style:** white surface, 1px line border, 12px radius (24px for the chat composer), body-size text.
- **Focus (marketing pages):** the border darkens to ink at .3 opacity and a soft amber glow appears: `0 0 0 3px rgba(233,168,103,.25)`, stacked with any existing soft shadow. Where a glow is not practical (login fields, buttons, links), use a 2px ink outline with an offset. No blue ring there.
- **Focus (app):** a soft blue ring, `0 0 0 3px rgba(41,121,255,.25)` (the AI chat's composer uses it).
- **Placeholder:** Ink Faint.

### Navigation
- Top bar with the wordmark at left, text links (15px, weight 500) and one ink pill CTA at right. Active item is marked by weight and an underline or fill, not by color. Icons are one outline family (2px stroke, round caps and joins).

## Gradients

- **Banned everywhere:** purple gradients, gradient text, and decorative "glow" gradients on UI.
- **Allowed on marketing pages only** (landing, and the login backdrop if it ever needs it): soft natural-light gradients that imitate real light, such as the night-to-dawn sky, the amber lamp glow, and masks that fade images into the page.
- **Allowed in the app only as function:** the shimmer on the chat status line and similar loading hints. No decorative gradients on app screens.

## Do's and Don'ts

### Do:
- **Do** use one ink pill per view for the primary action on marketing pages (The One Signal Rule), and keep amber to the one thing worth noticing there.
- **Do** build every signed-in page, including Futurely AI, on the light-blue app theme's tokens.
- **Do** separate surfaces with 1px hairlines and, at most, one soft shadow.
- **Do** set all words in General Sans (headings 600 with the Tracking Rule, body 400, labels 500) and all compared figures in Geist with tabular numerals.
- **Do** use the muted reds for errors and pair every status color with a text label.
- **Do** let gamification cosmetics (rainbow/mythic/curse/gold/void, box reveals) be as loud as they like, but only on avatar frames, prestige tags and reward boxes.
- **Do** theme scrollbars, selection, focus rings and tabular numerals from the token palette rather than leaving browser defaults.

### Don't:
- **Don't** use blue on marketing pages, or cream/amber on app pages. Don't use cyan or purple as a UI color anywhere.
- **Don't** add gradient text, purple gradients, kickers/eyebrows above headings, coloured or neobrutalist shadows, or neomorphic double shadows.
- **Don't** use any legacy token or class below on new work.
- **Don't** let a reward-layer animated effect apply to navigation, buttons, inputs, tables or any data-bearing element.
- **Don't** style the core UI (grades, planner, dashboard, settings) as childish or toy-like; credibility matters more than cuteness here.

## Legacy, being migrated

The previous design system ("The Study Command Center") is still used by older screens. It is kept only so those screens keep working until they are migrated.

**Rule: never use any of these on new work, and never copy them into a new screen. Existing screens will be migrated later (app screens to the light-blue app theme); until then, leave them as they are unless you are migrating them.**

| Legacy item | What it was | Use instead |
|---|---|---|
| **Old hard-coded blues** (`#1B4DB0`, `#F0F4FF`, `#E8EEFF`, `#C0CCE8`, `#3D4F72`, `#7B8DB0`) | Pre-token page backgrounds, borders and greys | The app theme's tokens (`--bg`, `--border`, `--primary`, `--text-*`) |
| **Accent Cyan / Info** (`#00BCD4`, `#00E5FF`) and **Purple** (`#7C3AED`) | Secondary data and status colors | Muted status colors with text labels |
| **`--neo-raised`, `--neo-inset`, `--neo-sidebar`** | Neomorphic raised/pressed shadows on every control ("The Pressable Surface Rule") | 1px hairline + at most one soft shadow |
| **`.ns-btn-primary`, `.ns-btn-ghost`** | Blue 12px-radius buttons with neomorphic press | Ink pill / secondary pill |
| **`.ns-chip`** | Option row with blue hover border | Quiet list row with ink-at-.05 hover |
| **`.ns-heading-xl`** | Old section heading style | General Sans 600 per the Typography hierarchy |
| **`.ns-scale-shell`** | Zoomed the app shell 1.08–1.25× on wide Windows displays | Fluid layout at native size |
| **The sidebar** (260px expanded / 68px collapsed, drawer below 1024px) | Main app navigation | Top navigation bar |
| **10/12/18px radius scale**, flat `--shadow-sm/md/lg/xl` hover lift | Old shape and hover rules | Radius scale and One Shadow Rule above |
| **The frozen ≥1024px layout rule** in `globals.css` | Old desktop layout could only be added to, never changed | Applies to legacy screens only, until they are migrated |
