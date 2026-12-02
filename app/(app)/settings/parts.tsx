import React from 'react'

/** Settings building blocks shared by /settings and /settings/ai-features. Styles live in settings.css (st- classes). */

export function Section({ id, title, desc, children }: { id: string; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="t7-panel st-sec" id={id} aria-labelledby={`st-h-${id}`}>
      <h2 id={`st-h-${id}`}>{title}</h2>
      {desc && <p className="st-sd">{desc}</p>}
      {children}
    </section>
  )
}

/** One row: label and detail on the left, controls on the right. */
export function Row({ title, desc, htmlFor, descBad, children }: { title: string; desc?: React.ReactNode; htmlFor?: string; descBad?: boolean; children?: React.ReactNode }) {
  return (
    <div className="st-row">
      <div className="st-rl">
        {htmlFor ? <label htmlFor={htmlFor}>{title}</label> : <b>{title}</b>}
        {desc && <span className={`d${descBad ? ' bad' : ''}`}>{desc}</span>}
      </div>
      {children != null && <div className="st-acts">{children}</div>}
    </div>
  )
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="t7-sw" disabled={disabled} onClick={() => onChange(!checked)}><i /></button>
  )
}
