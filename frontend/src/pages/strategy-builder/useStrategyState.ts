// Leg-set state manager for the Strategy Builder: holds the legs plus the global
// scaling (multiplier), display unit (lots/qty) and Manual-P/L flag, and exposes
// every mutation the left pane needs (add/update/remove/toggle, template load,
// spread Shift/Width/Hedge transforms, reset-prices). All strike-changing
// transforms re-price the affected legs from the live chain (`quoteAt`).

import { useCallback, useState } from 'react'
import type { Leg, OptType, Side } from '../../lib/strategy'

export type Unit = 'lots' | 'qty'
export type PriceLookup = (strike: number, type: OptType) => { price: number; iv: number | null }

let seq = 0
export const newLegId = () => `leg-${Date.now().toString(36)}-${(seq++).toString(36)}`

export interface StrategyState {
  legs: Leg[]
  setLegs: (legs: Leg[]) => void
  addLeg: (leg: Omit<Leg, 'id'>) => void
  addLegs: (legs: Leg[]) => void
  updateLeg: (id: string, patch: Partial<Leg>) => void
  removeLeg: (id: string) => void
  toggleActive: (id: string) => void
  toggleSide: (id: string) => void
  reset: () => void
  resetPrices: (quoteAt: PriceLookup) => void
  applyShift: (steps: number, step: number, quoteAt: PriceLookup) => void
  applyWidth: (steps: number, step: number, quoteAt: PriceLookup) => void
  applyHedge: (steps: number, step: number, quoteAt: PriceLookup) => void

  multiplier: number
  setMultiplier: (m: number) => void
  unit: Unit
  setUnit: (u: Unit) => void
  showManualPl: boolean
  setShowManualPl: (v: boolean) => void
}

function reprice(leg: Leg, strike: number, quoteAt: PriceLookup): Leg {
  const { price, iv } = quoteAt(strike, leg.optionType)
  return { ...leg, strike, price: Math.max(0, Number(price.toFixed(2))), iv: iv ?? leg.iv }
}

export function useStrategyState(): StrategyState {
  const [legs, setLegs] = useState<Leg[]>([])
  const [multiplier, setMultiplier] = useState(1)
  const [unit, setUnit] = useState<Unit>('lots')
  const [showManualPl, setShowManualPl] = useState(false)

  const addLeg = useCallback((leg: Omit<Leg, 'id'>) => {
    setLegs((prev) => [...prev, { ...leg, id: newLegId() }])
  }, [])

  const addLegs = useCallback((next: Leg[]) => {
    setLegs((prev) => [...prev, ...next])
  }, [])

  const updateLeg = useCallback((id: string, patch: Partial<Leg>) => {
    setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  }, [])

  const removeLeg = useCallback((id: string) => {
    setLegs((prev) => prev.filter((l) => l.id !== id))
  }, [])

  const toggleActive = useCallback((id: string) => {
    setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, active: !l.active } : l)))
  }, [])

  const toggleSide = useCallback((id: string) => {
    setLegs((prev) =>
      prev.map((l) => (l.id === id ? { ...l, side: (l.side === 'B' ? 'S' : 'B') as Side } : l)),
    )
  }, [])

  const reset = useCallback(() => {
    setLegs([])
    setMultiplier(1)
  }, [])

  const resetPrices = useCallback((quoteAt: PriceLookup) => {
    setLegs((prev) =>
      prev.map((l) => {
        const { price, iv } = quoteAt(l.strike, l.optionType)
        return { ...l, price: Math.max(0, Number(price.toFixed(2))), iv: iv ?? l.iv }
      }),
    )
  }, [])

  // Shift: move every option leg by the same number of steps (spread rides along).
  const applyShift = useCallback((steps: number, step: number, quoteAt: PriceLookup) => {
    if (steps === 0) return
    setLegs((prev) =>
      prev.map((l) => (l.optionType === 'FUT' ? l : reprice(l, l.strike + steps * step, quoteAt))),
    )
  }, [])

  // Width: push legs away from (or toward) the spread's center symmetrically.
  const applyWidth = useCallback((steps: number, step: number, quoteAt: PriceLookup) => {
    if (steps === 0) return
    setLegs((prev) => {
      const opts = prev.filter((l) => l.optionType !== 'FUT')
      if (opts.length < 2) return prev
      const center = opts.reduce((s, l) => s + l.strike, 0) / opts.length
      return prev.map((l) => {
        if (l.optionType === 'FUT' || Math.abs(l.strike - center) < 1e-6) return l
        const outward = l.strike > center ? 1 : -1
        return reprice(l, l.strike + outward * steps * step, quoteAt)
      })
    })
  }, [])

  // Hedge: move only the outermost (protective) leg on each side.
  const applyHedge = useCallback((steps: number, step: number, quoteAt: PriceLookup) => {
    if (steps === 0) return
    setLegs((prev) => {
      const opts = prev.filter((l) => l.optionType !== 'FUT')
      if (opts.length < 2) return prev
      const center = opts.reduce((s, l) => s + l.strike, 0) / opts.length
      const upper = opts.reduce((a, b) => (b.strike > a.strike ? b : a))
      const lower = opts.reduce((a, b) => (b.strike < a.strike ? b : a))
      return prev.map((l) => {
        if (l.id === upper.id && upper.strike > center) return reprice(l, l.strike + steps * step, quoteAt)
        if (l.id === lower.id && lower.strike < center) return reprice(l, l.strike - steps * step, quoteAt)
        return l
      })
    })
  }, [])

  return {
    legs,
    setLegs,
    addLeg,
    addLegs,
    updateLeg,
    removeLeg,
    toggleActive,
    toggleSide,
    reset,
    resetPrices,
    applyShift,
    applyWidth,
    applyHedge,
    multiplier,
    setMultiplier,
    unit,
    setUnit,
    showManualPl,
    setShowManualPl,
  }
}

/** Legs scaled by the global multiplier (used for all calculations). */
export function scaledLegs(legs: Leg[], multiplier: number): Leg[] {
  if (multiplier === 1) return legs
  return legs.map((l) => ({ ...l, lots: l.lots * multiplier }))
}
