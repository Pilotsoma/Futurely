'use client'

import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon7 } from '../v7/icons'

interface SheetProps {
  title: string
  onClose: () => void
  children: React.ReactNode
  footer?: React.ReactNode
  /** Focus the first field on open. Turn off when focusing it would pop open a menu. */
  focusFirstField?: boolean
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

/** Right-hand side sheet with a scrim. Escape and the scrim close it, focus stays inside while open. */
export default function Sheet({ title, onClose, children, footer, focusFirstField = true }: SheetProps) {
  const asideRef = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  const [mounted, setMounted] = useState(false)

  useEffect(() => { closeRef.current = onClose })
  useEffect(() => { setMounted(true) }, [])

  useEffect(() => {
    if (!mounted) return
    const opener = document.activeElement as HTMLElement | null
    const first = focusFirstField ? asideRef.current?.querySelector<HTMLElement>('input,select,textarea') : null
    ;(first ?? asideRef.current)?.focus()
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return }
      if (e.key !== 'Tab' || !asideRef.current) return
      const nodes = Array.from(asideRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (nodes.length === 0) return
      const firstNode = nodes[0]
      const lastNode = nodes[nodes.length - 1]
      if (e.shiftKey && document.activeElement === firstNode) { e.preventDefault(); lastNode.focus() }
      else if (!e.shiftKey && document.activeElement === lastNode) { e.preventDefault(); firstNode.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
    // Runs once when the portal mounts; the props it reads are fixed for the life of the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted])

  if (!mounted) return null

  return createPortal(
    <>
      <div className="t7-scrim" onClick={onClose} aria-hidden="true" />
      <aside ref={asideRef} className="t7-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="t7-sheet-h">
          <h2>{title}</h2>
          <button type="button" className="t7-x" onClick={onClose} aria-label="Close">
            <CloseIcon7 />
          </button>
        </div>
        {children}
        {footer ? <div className="t7-sheet-f">{footer}</div> : null}
      </aside>
    </>,
    document.body,
  )
}
