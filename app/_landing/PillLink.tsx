import Link from 'next/link'

interface Props {
  href: string
  children: React.ReactNode
  /** "auto" follows the nav's scene tone. */
  tone?: 'dark' | 'light' | 'auto'
  className?: string
}

/** Pill button: text plus an arrow that nudges right on hover (spec section 6). */
export default function PillLink({ href, children, tone = 'auto', className = '' }: Props) {
  return (
    <Link href={href} className={`lp-pill lp-pill--${tone} ${className}`}>
      <span>{children}</span>
      <span className="lp-pill__arrow" aria-hidden="true">→</span>
    </Link>
  )
}
