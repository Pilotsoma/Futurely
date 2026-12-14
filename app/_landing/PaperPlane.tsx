/** How many faint dashes make the plane's fading trail (skyAmbient.ts places them on its recent path). */
export const TRAIL_DASHES = 14

/**
 * A paper airplane, in the cream paper of Scene 3's objects, on a fixed layer above the sky scenes.
 * skyAmbient.ts flies it across the upper sky now and then in Scenes 5–7 only; it is hidden otherwise,
 * and never shown with reduced motion. Points right; mirrored for flights to the left.
 */
export default function PaperPlane() {
  return (
    <div className="lp-ambient" aria-hidden="true">
      {Array.from({ length: TRAIL_DASHES }, (_, i) => <span key={i} className="lp-trail" />)}
      <div className="lp-plane">
        <svg className="lp-plane__art" viewBox="0 0 64 32" width="64" height="32">
          {/* Far wing, in the fold's shadow. */}
          <path d="M62 15 L24 17.5 L7 12.5 Z" fill="#E4DCCB" />
          {/* Keel, the folded underside. */}
          <path d="M62 15 L24 17.5 L15 27 Z" fill="#D6CAB4" />
          {/* Near wing, catching the light. */}
          <path d="M62 15 L2 3.5 L24 17.5 Z" fill="#F6F2EA" />
          {/* The centre crease. */}
          <path d="M62 15 L24 17.5" stroke="rgba(110, 92, 64, 0.35)" strokeWidth="0.7" fill="none" />
        </svg>
      </div>
    </div>
  )
}
