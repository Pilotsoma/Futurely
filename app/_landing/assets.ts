/**
 * Still images from spec section 9. page.tsx checks which exist on the server, so a missing file
 * shows its labelled placeholder instead of a broken request. Drop the file into public/ and it is used.
 */
export const LANDING_ASSETS = {
  /** Scenes 1–2: the night desk (2560×1440). The laptop is at 66% across, 45% down; the left side is dark for the headline. */
  deskNight: '/assets/desk-night.webp',
  cloudsBack: '/assets/clouds-above-back.webp',
  cloudsFront: '/assets/clouds-above-front.webp',
  /** Scene 4's drifting cut-out clouds, white all the way up to the light-blue sky.
   *  1: tall cumulus; 2: wide puffy cluster; 3: small scattered puffs (mostly the far, faint ones). */
  cloud: '/assets/clouds/cloud-1.webp',
  cloud2: '/assets/clouds/cloud-2.webp',
  cloud3: '/assets/clouds/cloud-3.webp',
  shotClasses: '/assets/ui/classes.png',
  shotColleges: '/assets/ui/colleges.png',
  shotRoadmap: '/assets/ui/roadmap.png',
} as const

export type AssetKey = keyof typeof LANDING_ASSETS
export type AssetFlags = Record<AssetKey, boolean>
