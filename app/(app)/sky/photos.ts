import { EVENING_START_HOUR, MORNING_START_HOUR, NIGHT_START_HOUR } from '@/lib/theme'

/**
 * The sky photos behind Today's header (public/sky/), and everything the page
 * needs to place them and keep the header and nav text readable over them.
 * Read by SkyHeader (layers, crossfade) and by the boot script in app/layout.tsx (first paint).
 *
 * The light theme only uses the light photos and Navy only the dark ones, so the sky always
 * fades into a page of its own color (photoFor).
 *
 *   horizon  where the horizon is in the photo, as a fraction of its height. sky.css pins
 *            that line to the same height in the header (--hz), so all four line up.
 *   focusX   the part of the photo kept in view when the strip is narrower than the photo
 *            (phones): 0 left edge, 0.5 middle, 1 right edge.
 *   tone     the header and nav text over it: 'ink' (dark) or 'cream' (light).
 *   dim      an even exposure cut over the whole photo, [top, bottom] of the strip as black
 *            opacity: no shapes, at most a soft top-to-bottom ramp. The least that keeps the
 *            header and nav text at 4.5:1 (3:1 for the greeting), phone and desktop, measured on
 *            the photo's pixels behind the text (1st/99th percentile per row). This is the only
 *            contrast aid: no local scrims behind text (docs/classes-redesign-notes.md).
 *            tone is whichever of ink or cream needs the smaller dim: dawn and day pass with
 *            ink as they are; dusk and night need less for cream (0.44 and 0.42 on average)
 *            than for ink (a 0.41 and 0.55 white wash).
 *   page     the page's background under this photo (--sky-page on <html>, which becomes --td-bg
 *            on every app page), so the sky fades into a color of its own: day a cool
 *            off-white, dawn a warm cream, dusk and night a deep tone from their lower clouds,
 *            darkened to Navy's depth. Every text color on the page keeps 4.5:1 on it (within
 *            0.3 of its ratio on the old cream and navy); cards keep their own color.
 *   atmo     the top of the atmosphere on every page but Today (--sky-atmo; atmosphere.css),
 *            easing down into page: the photo's own sky above the horizon, so these pages carry
 *            Today's sky color. Light theme: the sample lightened just enough, dawn's peach-pink
 *            (#E3D2CF) and day's sky blue (#62A0D1); Navy: kept deep, dusk's mauve-violet
 *            (#A39AAE) and night's deep blue (#142C49). Each is as strong as the text allows: the
 *            grey on the grading-period control (--td-grey over the control's tint) at 4.5:1,
 *            and every other header, tab, GPA and nav text above that. The light theme's
 *            --text-muted (other pages) is at 4.2:1 on it, 4.35:1 on the old --bg.
 *
 * Files, in SKY_BASE, all made from <key>.jpg (the 3200px source, also the fallback). They are
 * cached for a year as immutable (vercel.json, /sky/v*), so after changing any of them, move
 * them to a new folder (v3, ...) and update SKY_BASE: returning visitors never re-check a file.
 *   <key>-<w>.{avif,webp}      the photo, for w in SKY_WIDTHS
 *   <key>-sea-<w>.{avif,webp}  the same photo from SKY_SEA_TOP above the horizon down, the sky
 *                              faded to transparent at the horizon: the drifting cloud sea,
 *                              with no CSS mask for the browser to recompute each frame.
 */
export type SkyKey = 'dawn' | 'day' | 'dusk' | 'night'
/** The time of day, as the ?daypart= preview names it. */
export type SkyDaypart = 'dawn' | 'day' | 'dusk' | 'night'

export type SkyPhoto = { horizon: number; focusX: number; tone: 'ink' | 'cream'; dim: [number, number]; page: string; atmo: string }

export const SKY_PHOTOS: Record<SkyKey, SkyPhoto> = {
  dawn: { horizon: 0.3388, focusX: 0.5, tone: 'ink', dim: [0, 0], page: '#FAF4EA', atmo: '#F4EDEC' },
  day: { horizon: 0.3396, focusX: 0.5, tone: 'ink', dim: [0, 0], page: '#EEF2F6', atmo: '#E7F1F8' },
  dusk: { horizon: 0.3386, focusX: 0.62, tone: 'cream', dim: [0.58, 0.3], page: '#121822', atmo: '#2A2536' },
  night: { horizon: 0.3391, focusX: 0.5, tone: 'cream', dim: [0.58, 0.26], page: '#0C1626', atmo: '#132A45' },
}

export const SKY_KEYS = Object.keys(SKY_PHOTOS) as SkyKey[]
export const SKY_WIDTHS = [1200, 1800, 2400, 3200] as const
/** The sea files start this far (fraction of the photo's height) above the horizon. */
export const SKY_SEA_TOP = 0.025
export const SKY_BASE = '/sky/v2'
/**
 * The photo's width in the strip: 1.4x the strip's (sky.css, --td-sky-zoom), at least 1100px; 2x screens get the full 3200px
 * file. Phones (SKY_PHONE) choose only between the 1200 and 1800px files, for a 900px-wide photo.
 */
export const SKY_SIZES = 'calc(max(100vw, 1100px) * 1.4)'
export const SKY_PHONE = '(max-width: 767.98px)'
export const SKY_PHONE_WIDTHS = [1200, 1800] as const
export const SKY_PHONE_SIZES = '900px'

export const skySrcSet = (k: SkyKey, part: '' | '-sea', ext: 'avif' | 'webp', widths: readonly number[] = SKY_WIDTHS) =>
  widths.map(w => `${SKY_BASE}/${k}${part}-${w}.${ext} ${w}w`).join(', ')

/** Dawn is early morning only: from this hour the light theme shows day (11 AM is day). */
export const DAY_START_HOUR = 10

/** The time of day: night and dusk on the greeting's hours (lib/theme.ts), dawn until DAY_START_HOUR. */
export function daypartOfHour(hour: number): SkyDaypart {
  if (hour >= NIGHT_START_HOUR || hour < MORNING_START_HOUR) return 'night'
  if (hour >= EVENING_START_HOUR) return 'dusk'
  return hour < DAY_START_HOUR ? 'dawn' : 'day'
}

/** Light theme: dawn, and day at midday. Navy: dusk in the evening, night otherwise. */
export function photoFor(dp: SkyDaypart, dark: boolean): SkyKey {
  if (dark) return dp === 'dusk' ? 'dusk' : 'night'
  return dp === 'day' ? 'day' : 'dawn'
}

/**
 * Dev only: ?daypart=dawn|day|dusk|night previews that time of day, as the current theme shows
 * it, for as long as the parameter is in the URL: a page without it (or ?daypart=auto) always
 * shows the real time of day. Nothing is stored, so a preview can't leak into the normal view;
 * SKY_OVERRIDE_KEY is only cleared, for tabs that still hold one from the older stored preview.
 */
export const SKY_OVERRIDE_KEY = 'ns_sky_preview'
export const SKY_DEV = process.env.NODE_ENV !== 'production'
const DAYPARTS: readonly string[] = ['dawn', 'day', 'dusk', 'night']

export function skyOverride(): SkyDaypart | null {
  if (!SKY_DEV) return null
  try {
    sessionStorage.removeItem(SKY_OVERRIDE_KEY)
    const q = new URLSearchParams(window.location.search).get('daypart')
    return q && DAYPARTS.includes(q) ? (q as SkyDaypart) : null
  } catch { return null }
}

export function currentSkyKey(): SkyKey {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark'
  return photoFor(skyOverride() ?? daypartOfHour(new Date().getHours()), dark)
}

/** Puts the photo's key and text tone on <html>; the header and nav styles read them. */
export function applySky(k: SkyKey): void {
  const h = document.documentElement
  h.setAttribute('data-sky', k)
  h.setAttribute('data-sky-tone', SKY_PHOTOS[k].tone)
  h.style.setProperty('--sky-page', SKY_PHOTOS[k].page)
  h.style.setProperty('--sky-atmo', SKY_PHOTOS[k].atmo)
}

/**
 * Inlined in app/layout.tsx after the theme script, so the header text has the right color on
 * the first paint, and the current photo (only that one: its photo and sea files) starts loading
 * before the page's JS, on Today. Same rules as currentSkyKey.
 */
export function skyBootScript(): string {
  const tones = JSON.stringify(Object.fromEntries(SKY_KEYS.map(k => [k, SKY_PHOTOS[k].tone])))
  const pages = JSON.stringify(Object.fromEntries(SKY_KEYS.map(k => [k, SKY_PHOTOS[k].page])))
  const atmos = JSON.stringify(Object.fromEntries(SKY_KEYS.map(k => [k, SKY_PHOTOS[k].atmo])))
  const dev = SKY_DEV
    ? `sessionStorage.removeItem('${SKY_OVERRIDE_KEY}');var q=new URLSearchParams(location.search).get('daypart');` +
      `if(${JSON.stringify(DAYPARTS)}.indexOf(q)>=0)p=q;`
    : ''
  return (
    `(function(){try{var t=${tones},g=${pages},a=${atmos},d=document.documentElement,h=new Date().getHours(),` +
    `dk=d.getAttribute('data-theme')==='dark',` +
    `p=(h>=${NIGHT_START_HOUR}||h<${MORNING_START_HOUR})?'night':h>=${EVENING_START_HOUR}?'dusk':h<${DAY_START_HOUR}?'dawn':'day';` +
    dev +
    `var k=dk?(p==='dusk'?'dusk':'night'):(p==='day'?'day':'dawn');` +
    `d.setAttribute('data-sky',k);d.setAttribute('data-sky-tone',t[k]);d.style.setProperty('--sky-page',g[k]);d.style.setProperty('--sky-atmo',a[k]);` +
    // One preload per file and screen class; the media query keeps only the matching pair.
    `if(d.getAttribute('data-ui')==='sky'&&/^\\/dashboard(\\/|$)/.test(location.pathname))[` +
    `[${JSON.stringify(SKY_PHONE)},[${SKY_PHONE_WIDTHS.join(',')}],${JSON.stringify(SKY_PHONE_SIZES)}],` +
    `['(min-width: 768px)',[${SKY_WIDTHS.join(',')}],${JSON.stringify(SKY_SIZES)}]` +
    `].forEach(function(m){['','-sea'].forEach(function(s){var l=document.createElement('link');` +
    `l.rel='preload';l.as='image';l.type='image/avif';l.fetchPriority='high';l.media=m[0];` +
    `l.setAttribute('imagesrcset',m[1].map(function(w){return'${SKY_BASE}/'+k+s+'-'+w+'.avif '+w+'w'}).join(', '));` +
    `l.setAttribute('imagesizes',m[2]);document.head.appendChild(l)})})` +
    `}catch(e){}})();`
  )
}
