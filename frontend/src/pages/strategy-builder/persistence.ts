// localStorage persistence for Saved Strategies & Draft Portfolios (README §2.3,
// §6.9). No backend table exists for these yet, so they live client-side keyed
// per instrument. Each record stores the leg set + a name/timestamp so it can be
// reloaded into the builder.

import type { Leg } from '../../lib/strategy'

export interface SavedStrategy {
  id: string
  name: string
  instrument: number
  legs: Leg[]
  savedAt: string
}

const SAVED_KEY = 'strikfin-sb-saved'
const DRAFT_KEY = 'strikfin-sb-drafts'

function read(key: string): SavedStrategy[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as SavedStrategy[]) : []
  } catch {
    return []
  }
}

function write(key: string, list: SavedStrategy[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // Storage unavailable — ignore (in-memory session only).
  }
}

const genId = () => `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

export const listSaved = (): SavedStrategy[] => read(SAVED_KEY)
export const listDrafts = (): SavedStrategy[] => read(DRAFT_KEY)

/** Upsert a named saved strategy (matches on name+instrument). */
export function saveStrategy(name: string, instrument: number, legs: Leg[]): SavedStrategy {
  const list = read(SAVED_KEY)
  const idx = list.findIndex((s) => s.name === name && s.instrument === instrument)
  const rec: SavedStrategy = {
    id: idx >= 0 ? list[idx].id : genId(),
    name,
    instrument,
    legs,
    savedAt: new Date().toISOString(),
  }
  if (idx >= 0) list[idx] = rec
  else list.unshift(rec)
  write(SAVED_KEY, list)
  return rec
}

/** Append a draft (always a new record). */
export function saveDraft(name: string, instrument: number, legs: Leg[]): SavedStrategy {
  const list = read(DRAFT_KEY)
  const rec: SavedStrategy = { id: genId(), name, instrument, legs, savedAt: new Date().toISOString() }
  list.unshift(rec)
  write(DRAFT_KEY, list)
  return rec
}

export function deleteSaved(id: string) {
  write(SAVED_KEY, read(SAVED_KEY).filter((s) => s.id !== id))
}

export function deleteDraft(id: string) {
  write(DRAFT_KEY, read(DRAFT_KEY).filter((s) => s.id !== id))
}
