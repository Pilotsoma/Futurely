import React from 'react'

/** Plan-only icons in the v7 set (stroke 1.6, currentColor). */

type P = { className?: string }

export const FlagIcon = ({ className }: P) => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M5 17V3.5M5 4h9l-1.8 3 1.8 3H5" />
  </svg>
)

export const DownIcon = ({ className }: P) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="m4 6 4 4 4-4" />
  </svg>
)

export const TrashIcon7 = ({ className }: P) => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M4 6h12M8 6V4h4v2M5.8 6l.7 10h7l.7-10M8.5 9v4.5M11.5 9v4.5" />
  </svg>
)
