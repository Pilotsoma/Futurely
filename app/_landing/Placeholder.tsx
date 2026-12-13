interface Props {
  /** Path under public/assets/, written on the block. */
  file: string
  /** What the final asset is, in a few words. */
  note?: string
  tone?: 'dark' | 'light'
  className?: string
}

/** Labelled stand-in for an asset that has not been delivered yet (spec section 0). */
export default function Placeholder({ file, note, tone = 'dark', className = '' }: Props) {
  return (
    <div className={`lp-ph lp-ph--${tone} ${className}`} aria-hidden="true">
      <span className="lp-ph__file">{file}</span>
      {note && <span className="lp-ph__note">{note}</span>}
    </div>
  )
}
