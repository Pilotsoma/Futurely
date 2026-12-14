'use client'

import { useCallback, useEffect, useState } from 'react'

// Small values the school site (myfuturely.app) keeps in this browser: the
// grade calculators' inputs, the GPA a student typed in, the study timer.
// They are the student's own numbers, never sent to the server. Keys carry the
// signed-in account's id, so two students on one shared device keep their own.

const PREFIX = 'ns_saved_'
const CHANGE_EVENT = 'ns:saved-state'

/** The signed-in account's id from ns_user, or 'anon'. */
function accountId(): string {
  try {
    const user = JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { id?: unknown } | null
    return typeof user?.id === 'number' ? String(user.id) : 'anon'
  } catch {
    return 'anon'
  }
}

function storageKey(name: string): string {
  return `${PREFIX}${accountId()}_${name}`
}

/** The saved value, or null when there is none, storage is blocked, or `parse` rejects it. */
export function readSaved<T>(name: string, parse: (raw: unknown) => T | null): T | null {
  try {
    const raw = localStorage.getItem(storageKey(name))
    return raw === null ? null : parse(JSON.parse(raw))
  } catch {
    return null
  }
}

/** Saves the value (null removes it) and tells every useSavedState for `name` on the page. */
export function writeSaved<T>(name: string, value: T | null): void {
  try {
    if (value === null) localStorage.removeItem(storageKey(name))
    else localStorage.setItem(storageKey(name), JSON.stringify(value))
  } catch {
    // Storage blocked or full: the value lives on in memory for this visit.
  }
  window.dispatchEvent(new CustomEvent<string>(CHANGE_EVENT, { detail: name }))
}

/**
 * useState that is saved in this browser under `name`. Starts at `initial`
 * (also during server rendering), then loads the saved value after mount.
 * `parse` checks a stored value and must be a stable, module-level function.
 * Returns the value, a setter, and whether the saved value has been read yet.
 */
export function useSavedState<T>(
  name: string,
  initial: T,
  parse: (raw: unknown) => T | null,
): [T, (next: T) => void, boolean] {
  const [value, setValue] = useState<T>(initial)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    const load = (): void => {
      const saved = readSaved(name, parse)
      if (saved !== null) setValue(saved)
    }
    load()
    setLoaded(true)
    const onChange = (e: Event): void => {
      if ((e as CustomEvent<string>).detail === name) load()
    }
    const onStorage = (e: StorageEvent): void => {
      if (e.key === storageKey(name)) load()
    }
    window.addEventListener(CHANGE_EVENT, onChange)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [name, parse])

  const update = useCallback((next: T) => {
    setValue(next)
    writeSaved(name, next)
  }, [name])

  return [value, update, loaded]
}

// ── Parsers for stored values ────────────────────────────────────────────────

export function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
}

/** A string field, or '' when missing. Inputs are stored as typed, so a half-typed "3." survives a reload. */
export function strField(raw: Record<string, unknown>, key: string): string {
  const v = raw[key]
  return typeof v === 'string' ? v : ''
}
