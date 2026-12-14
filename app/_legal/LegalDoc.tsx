import Link from 'next/link'
import { LEGAL_EFFECTIVE_DATE, type LegalSection } from '@/lib/legalText'
import './legal.css'

// Public, linkable copies of the Terms of Service and Privacy Policy (the
// sign-in providers' consent screens need real URLs). The text itself lives in
// lib/legalText.ts, shared with the sign-up popup and the mobile app.
export default function LegalDoc({ title, intro, sections, other }: {
  title: string
  intro: string
  sections: ReadonlyArray<LegalSection>
  other: { href: string; label: string }
}) {
  return (
    <main className="lgd">
      <nav className="lgd-nav">
        <Link href="/">myFuturely</Link>
        <Link href={other.href}>{other.label}</Link>
      </nav>
      <h1>{title}</h1>
      <p className="lgd-meta">{LEGAL_EFFECTIVE_DATE}</p>
      <p>{intro}</p>
      {sections.map(s => (
        <section key={s.heading}>
          <h2>{s.heading}</h2>
          <p>{s.body}</p>
        </section>
      ))}
    </main>
  )
}
