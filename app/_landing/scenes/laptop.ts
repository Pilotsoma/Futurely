/**
 * Where the laptop's display is in desk-night.webp, and the HTML browser window that sits on it.
 *
 * The photo is 16:9, cover-fitted to the hero, enlarged by `zoom` and shifted left by `shift` of its
 * width (photoFit), so a point at (x, y) in it (fractions of the photo) is at stage
 * (w/2 − shift·imgW + (x − 0.5)·imgW, h/2 + (y − 0.5)·imgH). The display was measured on the 3840×2160
 * file: x 2252–2824, y 774–1132 (16:10, edges vertical within 1px, so no perspective is needed).
 *
 * The window is laid out at a "design" size (large enough that, zoomed to full size, it covers the whole
 * viewport) and scaled down by `k` onto the display. Its PDF page is exactly Scene 2's transcript sheet
 * (same size, type and rules: 640×492 on wider screens, narrower and taller on phones), so the push-in can
 * land the page on the sheet pixel for pixel.
 */
export const PHOTO_RATIO = 16 / 9
/**
 * Landscape: the photo is drawn 1.3× larger than a plain cover-fit, so the laptop reads bigger, and moved
 * left by 6% of its width, which brings the laptop (65% across the photo) towards the middle.
 * Portrait (phones): a plain cover-fit already shows the laptop large, so no zoom; it moves left by 12%,
 * which puts the laptop just right of centre with the lamp at the left edge.
 * Either way the photo still covers the right edge (it needs imgW × (0.5 − shift) ≥ stageW / 2).
 * Must match --photo-zoom and --photo-shift in landing.css (orientation: portrait = height ≥ width).
 */
const PHOTO_FIT = {
  landscape: { zoom: 1.3, shift: 0.06 },
  portrait: { zoom: 1, shift: 0.12 },
} as const

export function photoFit(stageW: number, stageH: number): { zoom: number; shift: number } {
  return stageH >= stageW ? PHOTO_FIT.portrait : PHOTO_FIT.landscape
}

export const DISPLAY = { x0: 2252 / 3840, x1: 2824 / 3840, y0: 774 / 2160, y1: 1132 / 2160 }
const DISPLAY_RATIO = (2824 - 2252) / (1132 - 774)

/** Browser chrome (tab strip + toolbar), in design px. Must match landing.css (.scr). */
export const CHROME_H = 80
/** The PDF page: Scene 2's sheet (.tx), measured. This is its size on wider screens, before it's measured. */
export const PAGE = { w: 640, h: 492 }
const MIN_DESIGN_W = 1600
/** Headroom so the window still covers the viewport edges at full zoom. */
const COVER_X = 1.08
const COVER_Y_PX = 140

export interface PageSize {
  w: number
  h: number
}

export interface ScreenGeometry {
  imgW: number
  imgH: number
  /** The display's top-left corner and width on the stage, at rest (px). */
  left: number
  top: number
  width: number
  /** Window design size and the scale that fits it onto the display. */
  designW: number
  designH: number
  k: number
  /** The PDF page's top-left inside the window and its width, in design px (the viewer centres it). */
  pageX: number
  pageY: number
  pageW: number
}

export function screenGeometry(stageW: number, stageH: number, page: PageSize = PAGE): ScreenGeometry {
  const { zoom, shift } = photoFit(stageW, stageH)
  const imgW = Math.max(stageW, stageH * PHOTO_RATIO) * zoom
  const imgH = imgW / PHOTO_RATIO
  const left = stageW / 2 - shift * imgW + (DISPLAY.x0 - 0.5) * imgW
  const top = stageH / 2 + (DISPLAY.y0 - 0.5) * imgH
  const width = (DISPLAY.x1 - DISPLAY.x0) * imgW
  const designW = Math.max(MIN_DESIGN_W, stageW * COVER_X, (stageH + COVER_Y_PX) * DISPLAY_RATIO)
  const designH = designW / DISPLAY_RATIO
  return {
    imgW, imgH, left, top, width, designW, designH,
    k: width / designW,
    pageX: (designW - page.w) / 2,
    pageY: CHROME_H + (designH - CHROME_H - page.h) / 2,
    pageW: page.w,
  }
}

/** Writes the geometry as CSS variables on the photo's frame (landing.css reads them). */
export function applyScreenVars(frame: HTMLElement, page: PageSize): ScreenGeometry {
  const g = screenGeometry(frame.clientWidth, frame.clientHeight, page)
  const px = (n: number) => `${n.toFixed(3)}px`
  frame.style.setProperty('--photo-shift', String(photoFit(frame.clientWidth, frame.clientHeight).shift))
  frame.style.setProperty('--img-w', px(g.imgW))
  frame.style.setProperty('--img-h', px(g.imgH))
  frame.style.setProperty('--scr-x', px(g.left))
  frame.style.setProperty('--scr-y', px(g.top))
  frame.style.setProperty('--scr-w', px(g.designW))
  frame.style.setProperty('--scr-h', px(g.designH))
  frame.style.setProperty('--scr-k', g.k.toFixed(5))
  return g
}

/**
 * The push-in as one similarity transform: at the end, the page (at rest: display corner + k·page offset,
 * width k·640) lands exactly on the transcript sheet. Zooming about that map's fixed point, with the
 * scale growing exponentially (s^p), reads as a steady camera push rather than one that speeds up.
 */
export function pushIn(g: ScreenGeometry, sheet: { x: number; y: number; w: number }) {
  const restX = g.left + g.k * g.pageX
  const restY = g.top + g.k * g.pageY
  const scale = sheet.w / (g.k * g.pageW)
  const tx = sheet.x - scale * restX
  const ty = sheet.y - scale * restY
  const fixed = { x: tx / (1 - scale), y: ty / (1 - scale) }
  return {
    scale,
    at(p: number) {
      const s = Math.pow(scale, p)
      return { x: fixed.x * (1 - s), y: fixed.y * (1 - s), scale: s }
    },
  }
}
