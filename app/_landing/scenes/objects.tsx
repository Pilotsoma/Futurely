/**
 * Scene 3's milestone objects, built in HTML/CSS (spec section 9): paper things on a desk-dark
 * world, with real text on them. They can be swapped for photographs later without touching
 * the scene's motion, which only moves the .s-path__object wrapper and the envelope's letter.
 */

const TORN_POINTS = 26

/** A deterministic ragged top edge for the torn calendar page. */
function tornEdge(): string {
  const pts: string[] = []
  for (let i = 0; i <= TORN_POINTS; i++) {
    const x = (i / TORN_POINTS) * 100
    const y = ((i * 37) % 11) / 11 * 3.2 + (i % 2 ? 0.8 : 0)
    pts.push(`${x.toFixed(2)}% ${y.toFixed(2)}%`)
  }
  return `polygon(${pts.join(', ')}, 100% 100%, 0% 100%)`
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const MARCH_DAYS = 31
const MARCH_OFFSET = 1 // the 1st falls on a Monday, so the 13th is a Saturday
const TEST_DAY = 13

export function CalendarPage() {
  const cells: (number | null)[] = [
    ...Array.from({ length: MARCH_OFFSET }, () => null),
    ...Array.from({ length: MARCH_DAYS }, (_, i) => i + 1),
  ]
  return (
    <div className="obj obj-cal">
      <div className="obj-cal__sheet" style={{ clipPath: tornEdge() }}>
        <p className="obj-cal__month">March</p>
        <ol className="obj-cal__grid">
          {WEEKDAYS.map((d, i) => <li key={`h${i}`} className="obj-cal__head">{d}</li>)}
          {cells.map((day, i) => (
            <li key={i} className={day === TEST_DAY ? 'obj-cal__day obj-cal__day--test' : 'obj-cal__day'}>
              {day}
              {day === TEST_DAY && (
                <svg className="obj-ink obj-cal__circle" viewBox="0 0 60 44" aria-hidden="true">
                  <path d="M33 4C18 2 5 9 4 21c-1 12 13 19 28 18 15-1 25-8 24-19C55 9 44 3 30 5c-4 1-7 2-9 4" />
                </svg>
              )}
            </li>
          ))}
        </ol>
        <span className="obj-ink-text obj-cal__note">SAT, 8am</span>
      </div>
    </div>
  )
}

export function AcceptanceEmail() {
  return (
    <div className="obj obj-mail">
      <div className="obj-mail__sheet">
        <div className="obj-mail__print"><span>Mail</span><span>Apr 18, 7:02 PM</span></div>
        <dl className="obj-mail__meta">
          <div><dt>From</dt><dd>Summer Programs Office</dd></div>
          <div><dt>To</dt><dd>me</dd></div>
          <div><dt>Subject</dt><dd className="obj-mail__subject">Your application: accepted</dd></div>
        </dl>
        <div className="obj-mail__body">
          <p>Hi,</p>
          <p>We’re happy to tell you that you’ve been accepted to this summer’s Engineering Exploration program: six weeks, starting June 22.</p>
          <p>Please confirm your place by May 1.</p>
        </div>
        <div className="obj-mail__print obj-mail__foot"><span>1 of 1</span></div>
        <span className="obj-mail__crease" />
      </div>
    </div>
  )
}

export function EssayAndList() {
  return (
    <div className="obj obj-essay">
      <div className="obj-essay__sheet">
        <p className="obj-essay__title">Personal essay, draft 3</p>
        <p className="obj-essay__text">
          The first time I took apart our router, I didn’t know what I was looking for.{' '}
          <span className="obj-strike">I just wanted to see how it worked.</span>{' '}
          I wanted to know why one blinking light could make the whole house go quiet
          <span className="obj-caret"><span className="obj-ink-text obj-caret__ins">at dinner</span></span>.
          That summer I learned what a packet is, and that most problems are
          <span className="obj-strike"> really</span> just a message that never arrived.
        </p>
        <p className="obj-essay__text obj-essay__fade">
          By junior year I was the person teachers called when the projector wouldn’t connect…
        </p>
        <span className="obj-ink-text obj-essay__margin">show, don’t tell</span>
        <svg className="obj-ink obj-essay__bracket" viewBox="0 0 10 60" aria-hidden="true"><path d="M2 2c5 1 6 4 6 10v36c0 6-1 9-6 10" /></svg>
      </div>
      <div className="obj-card">
        <p className="obj-card__title">My list</p>
        <ol>
          <li>Reach: the dream one</li>
          <li>Target: in-state honors</li>
          <li>Target: small, by the coast</li>
          <li>Safety: close to home</li>
        </ol>
      </div>
    </div>
  )
}

export function Envelope() {
  return (
    <div className="obj obj-env">
      <div className="obj-env__flap" />
      <div className="obj-env__back" />
      <div className="obj-env__letter">
        <p className="obj-env__from">Office of Admission</p>
        <p className="obj-env__line">Dear student,</p>
        <p className="obj-env__line obj-env__big">Congratulations.</p>
        <p className="obj-env__line">It’s a pleasure to offer you a place in the incoming class…</p>
      </div>
      <svg className="obj-env__front" viewBox="0 0 300 120" preserveAspectRatio="none" aria-hidden="true">
        <path className="obj-env__pocket" d="M0 0 L150 70 L300 0 L300 120 L0 120 Z" />
        <path className="obj-env__fold" d="M0 120 L120 58 M300 120 L180 58" />
      </svg>
    </div>
  )
}
