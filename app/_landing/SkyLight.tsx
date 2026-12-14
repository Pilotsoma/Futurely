/**
 * The sky's own light, inside every copy of the cloud photo (Scene 4's rising sea, Scene 5, Scene 7):
 * a horizon glow that breathes and a faint sunbeam that sweeps across now and then. skyAmbient.ts drives
 * all copies with one tween each, so the page's crossfades between copies never show a jump.
 * Both rest at opacity 0, so with reduced motion (no ambient motion at all) they simply aren't there.
 */
export default function SkyLight() {
  return (
    <div className="lp-skylight" aria-hidden="true">
      <div className="lp-skylight__breath" />
      <div className="lp-skylight__beam" />
    </div>
  )
}
