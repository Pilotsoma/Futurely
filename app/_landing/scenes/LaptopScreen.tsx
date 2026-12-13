import { COURSES } from './transcript'

/** Twelve tabs, generic titles only (no brands or logos). The last one is open. */
const TABS = [
  'SAT practice test 3', 'College list', 'Essay draft 3', 'GPA calculator', 'Scholarships due Fri',
  'AP Calc problem set', 'Common app checklist', 'Rec letter email', 'Campus visits', 'FAFSA questions',
  'Summer programs', 'Transcript.pdf',
]

/**
 * The laptop screen in the hero photo, built in HTML so it can show something real: a browser with
 * twelve tabs open on Transcript.pdf, the same transcript as Scene 2. Positioned and scaled onto the
 * photo's display by laptop.ts (CSS variables); dimmed and warmed to match the lamp-lit photo.
 */
export default function LaptopScreen() {
  return (
    <>
      <div className="scr-glow" />
      <div className="scr">
        <div className="scr__tabs">
          {TABS.map((title, i) => (
            <span key={title} className={`scr__tab${i === TABS.length - 1 ? ' is-on' : ''}`}>
              <i className="scr__fav" />
              <span className="scr__title">{title}</span>
            </span>
          ))}
          <span className="scr__new">+</span>
        </div>
        <div className="scr__bar">
          <span className="scr__nav">←</span>
          <span className="scr__nav">→</span>
          <span className="scr__nav">↻</span>
          <span className="scr__url">Transcript.pdf</span>
          <span className="scr__pages">1 / 1</span>
        </div>
        <div className="scr__view">
          {/* Same layout and type as Scene 2's sheet (.tx), so the push-in can land on it exactly. */}
          <div className="scr__page">
            <div className="scr__head"><span>Academic transcript</span><span>Grade 11</span></div>
            <div className="scr__cols"><span>Course</span><span>Grade</span></div>
            <div className="scr__lines" />
            <ol className="scr__rows">
              {COURSES.map(c => (
                <li key={c.id}><span>{c.name}</span><span>{c.grade}</span></li>
              ))}
            </ol>
          </div>
        </div>
        <div className="scr__dim" />
      </div>
      <div className="scr-note">SAT reg??</div>
    </>
  )
}
