/**
 * Where Scene 2's glowing ruled line comes to rest, and where Scene 3's path picks it up.
 * Both are fractions of the viewport: the line sits at 60% height and is drawn from the
 * left edge to 62% of the width, which is also where Scene 3's drawing tip starts.
 */
export const PATH_TOP = 0.6
export const PATH_TIP = 0.62

/**
 * Scene 3 → 4. Scene 3 is pinned for PATH_PIN_VH viewports; from PATH_EXIT_FROM of its progress the
 * camera tilts up: the desk slides down and fades while the rise's clouds come down from above.
 * Scene 4 overlaps Scene 3's last viewport, so its pin starts exactly where Scene 3's ends.
 */
export const PATH_PIN_VH = 4
export const PATH_EXIT_FROM = 0.86
/** How far (in viewports) before Scene 4's top reaches the top of the screen its clouds start (RiseSea). */
export const CLOUDS_LEAD_VH = (1 - PATH_EXIT_FROM) * PATH_PIN_VH
