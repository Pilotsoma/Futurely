/**
 * Where Scene 2's glowing ruled line comes to rest, and where Scene 3's path picks it up.
 * Both are fractions of the viewport: the line sits at 60% height and is drawn from the
 * left edge to 62% of the width, which is also where Scene 3's drawing tip starts.
 * On phones (viewport.ts) it rests higher and shorter, at 40% height and a third of the width: from there
 * Scene 3's path bends down into its first milestone, below it.
 */
export const PATH_TOP = 0.6
export const PATH_TIP = 0.62
export const PATH_TOP_NARROW = 0.4
export const PATH_TIP_NARROW = 0.34

export function pathStart(narrow: boolean): { top: number; tip: number } {
  return narrow ? { top: PATH_TOP_NARROW, tip: PATH_TIP_NARROW } : { top: PATH_TOP, tip: PATH_TIP }
}

/**
 * Scene 3 → 4. Scene 3 is pinned for PATH_PIN_VH viewports; from PATH_EXIT_FROM of its progress the
 * camera tilts up: the desk slides down and fades while the rise's clouds come down from above.
 * Scene 4 overlaps Scene 3's last viewport, so its pin starts exactly where Scene 3's ends.
 */
export const PATH_PIN_VH = 4
export const PATH_EXIT_FROM = 0.86
/** How far (in viewports) before Scene 4's top reaches the top of the screen its clouds start (RiseSea). */
export const CLOUDS_LEAD_VH = (1 - PATH_EXIT_FROM) * PATH_PIN_VH

/**
 * Phones: Scene 3 runs vertically and is pinned for 3 viewports (pathColumn.ts). Its exit is the same
 * length in viewports as on wider screens, so RiseSea's clouds start at the same moment of it.
 */
export const PATH_PIN_VH_NARROW = 3
export const PATH_EXIT_FROM_NARROW = 1 - CLOUDS_LEAD_VH / PATH_PIN_VH_NARROW

/**
 * Scene 4's pin, in viewports: SceneRise pins for it and RiseSea lays its clouds out along it.
 * About 40% shorter on phones (spec section 11).
 */
export function risePinVh(narrow: boolean): number {
  return narrow ? 1.2 : 2
}
