// Ready-made strategy templates — pure data + a builder that turns a template
// into concrete legs anchored to the live ATM strike and strike-step. No React
// imports so it can be unit-tested and reused by the mini-payoff sparkline.

import type { Leg, OptType, Side } from './strategy'
import { payoffAtExpiry } from './strategy'

export type Sentiment = 'Bullish' | 'Bearish' | 'Neutral' | 'Others'

/** One leg of a template, expressed relative to the ATM strike in step units. */
export interface TemplateLeg {
  side: Side
  optionType: OptType
  /** Strike offset from ATM in strike-steps (0 = ATM, +1 = one step OTM call side). */
  offset: number
  lots: number
  /** Expiry index: 0 = nearest, 1 = next (for calendars). */
  expiryIdx?: number
}

export interface StrategyTemplate {
  name: string
  sentiment: Sentiment
  legs: TemplateLeg[]
}

/**
 * The ready-made catalog. Offsets are in strike-steps from ATM; the builder
 * resolves them to real strikes and live prices. Chosen to cover the README's
 * example set across all four sentiment buckets.
 */
export const STRATEGY_TEMPLATES: StrategyTemplate[] = [
  // ── Bullish ──
  { name: 'Buy Call', sentiment: 'Bullish', legs: [{ side: 'B', optionType: 'CE', offset: 0, lots: 1 }] },
  {
    name: 'Bull Call Spread',
    sentiment: 'Bullish',
    legs: [
      { side: 'B', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'S', optionType: 'CE', offset: 2, lots: 1 },
    ],
  },
  {
    name: 'Bull Put Spread',
    sentiment: 'Bullish',
    legs: [
      { side: 'S', optionType: 'PE', offset: 0, lots: 1 },
      { side: 'B', optionType: 'PE', offset: -2, lots: 1 },
    ],
  },
  {
    name: 'Call Ratio Back Spread',
    sentiment: 'Bullish',
    legs: [
      { side: 'S', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'B', optionType: 'CE', offset: 2, lots: 2 },
    ],
  },
  {
    name: 'Bull Condor',
    sentiment: 'Bullish',
    legs: [
      { side: 'B', optionType: 'CE', offset: -1, lots: 1 },
      { side: 'S', optionType: 'CE', offset: 1, lots: 1 },
      { side: 'S', optionType: 'CE', offset: 3, lots: 1 },
      { side: 'B', optionType: 'CE', offset: 5, lots: 1 },
    ],
  },
  {
    name: 'Bull Butterfly',
    sentiment: 'Bullish',
    legs: [
      { side: 'B', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'S', optionType: 'CE', offset: 2, lots: 2 },
      { side: 'B', optionType: 'CE', offset: 4, lots: 1 },
    ],
  },
  { name: 'Buy Future', sentiment: 'Bullish', legs: [{ side: 'B', optionType: 'FUT', offset: 0, lots: 1 }] },
  {
    name: 'Long Synthetic Future',
    sentiment: 'Bullish',
    legs: [
      { side: 'B', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'S', optionType: 'PE', offset: 0, lots: 1 },
    ],
  },

  // ── Bearish ──
  { name: 'Buy Put', sentiment: 'Bearish', legs: [{ side: 'B', optionType: 'PE', offset: 0, lots: 1 }] },
  {
    name: 'Bear Put Spread',
    sentiment: 'Bearish',
    legs: [
      { side: 'B', optionType: 'PE', offset: 0, lots: 1 },
      { side: 'S', optionType: 'PE', offset: -2, lots: 1 },
    ],
  },
  {
    name: 'Bear Call Spread',
    sentiment: 'Bearish',
    legs: [
      { side: 'S', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'B', optionType: 'CE', offset: 2, lots: 1 },
    ],
  },
  {
    name: 'Put Ratio Back Spread',
    sentiment: 'Bearish',
    legs: [
      { side: 'S', optionType: 'PE', offset: 0, lots: 1 },
      { side: 'B', optionType: 'PE', offset: -2, lots: 2 },
    ],
  },
  { name: 'Sell Future', sentiment: 'Bearish', legs: [{ side: 'S', optionType: 'FUT', offset: 0, lots: 1 }] },
  {
    name: 'Short Synthetic Future',
    sentiment: 'Bearish',
    legs: [
      { side: 'S', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'B', optionType: 'PE', offset: 0, lots: 1 },
    ],
  },

  // ── Neutral ──
  {
    name: 'Short Straddle',
    sentiment: 'Neutral',
    legs: [
      { side: 'S', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'S', optionType: 'PE', offset: 0, lots: 1 },
    ],
  },
  {
    name: 'Short Strangle',
    sentiment: 'Neutral',
    legs: [
      { side: 'S', optionType: 'CE', offset: 2, lots: 1 },
      { side: 'S', optionType: 'PE', offset: -2, lots: 1 },
    ],
  },
  {
    name: 'Iron Condor',
    sentiment: 'Neutral',
    legs: [
      { side: 'B', optionType: 'PE', offset: -4, lots: 1 },
      { side: 'S', optionType: 'PE', offset: -2, lots: 1 },
      { side: 'S', optionType: 'CE', offset: 2, lots: 1 },
      { side: 'B', optionType: 'CE', offset: 4, lots: 1 },
    ],
  },
  {
    name: 'Iron Butterfly',
    sentiment: 'Neutral',
    legs: [
      { side: 'B', optionType: 'PE', offset: -2, lots: 1 },
      { side: 'S', optionType: 'PE', offset: 0, lots: 1 },
      { side: 'S', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'B', optionType: 'CE', offset: 2, lots: 1 },
    ],
  },

  // ── Others ──
  {
    name: 'Long Straddle',
    sentiment: 'Others',
    legs: [
      { side: 'B', optionType: 'CE', offset: 0, lots: 1 },
      { side: 'B', optionType: 'PE', offset: 0, lots: 1 },
    ],
  },
  {
    name: 'Long Strangle',
    sentiment: 'Others',
    legs: [
      { side: 'B', optionType: 'CE', offset: 2, lots: 1 },
      { side: 'B', optionType: 'PE', offset: -2, lots: 1 },
    ],
  },
  {
    name: 'Long Calendar with Calls',
    sentiment: 'Others',
    legs: [
      { side: 'S', optionType: 'CE', offset: 0, lots: 1, expiryIdx: 0 },
      { side: 'B', optionType: 'CE', offset: 0, lots: 1, expiryIdx: 1 },
    ],
  },
  {
    name: 'Range Forward',
    sentiment: 'Others',
    legs: [
      { side: 'B', optionType: 'CE', offset: 2, lots: 1 },
      { side: 'S', optionType: 'PE', offset: -2, lots: 1 },
    ],
  },
]

export function templatesBySentiment(s: Sentiment): StrategyTemplate[] {
  return STRATEGY_TEMPLATES.filter((t) => t.sentiment === s)
}

/** Price/IV lookup for a resolved strike+type; returns live LTP & IV. */
export type PriceLookup = (strike: number, type: OptType) => { price: number; iv: number | null }

export interface BuildTemplateArgs {
  atmStrike: number
  strikeStep: number
  /** Expiry ISO dates by index; [0] nearest, [1] next. */
  expiries: string[]
  lookup: PriceLookup
  idGen?: () => string
}

let seq = 0
const defaultId = () => `leg-${Date.now().toString(36)}-${(seq++).toString(36)}`

/** Resolve a template into concrete, priced legs anchored to the live chain. */
export function buildTemplateLegs(t: StrategyTemplate, args: BuildTemplateArgs): Leg[] {
  const { atmStrike, strikeStep, expiries, lookup, idGen = defaultId } = args
  return t.legs.map((tl) => {
    const strike = atmStrike + tl.offset * strikeStep
    const expiry = expiries[tl.expiryIdx ?? 0] ?? expiries[0] ?? ''
    const { price, iv } = lookup(strike, tl.optionType)
    return {
      id: idGen(),
      active: true,
      side: tl.side,
      optionType: tl.optionType,
      strike,
      expiry,
      lots: tl.lots,
      price: Math.max(0, Number(price.toFixed(2))),
      iv,
    }
  })
}

/**
 * A tiny normalized payoff polyline (0..1 coords) for the template card
 * illustration. Uses unit prices from the offsets so the shape is representative
 * without needing live data — enough for a recognizable green/red silhouette.
 */
export interface MiniPayoff {
  /** Points in a 0..100 × 0..100 viewbox (y already flipped for SVG). */
  points: { x: number; y: number; pnl: number }[]
  zeroY: number
}

export function miniPayoff(t: StrategyTemplate): MiniPayoff {
  const step = 100 // arbitrary unit strike step
  const atm = 1000
  // Synthetic unit premiums: ~ATM 40, decaying by distance; futures 0.
  const priceFor = (strike: number, type: OptType): number => {
    if (type === 'FUT') return atm
    const dist = Math.abs(strike - atm) / step
    return Math.max(4, 40 - dist * 12)
  }
  const legs: Leg[] = t.legs.map((tl, i) => ({
    id: `m${i}`,
    active: true,
    side: tl.side,
    optionType: tl.optionType,
    strike: atm + tl.offset * step,
    expiry: '',
    lots: tl.lots,
    price: priceFor(atm + tl.offset * step, tl.optionType),
    iv: null,
  }))
  const lo = atm - step * 7
  const hi = atm + step * 7
  const N = 40
  const raw: number[] = []
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < N; i++) {
    const S = lo + ((hi - lo) * i) / (N - 1)
    const p = payoffAtExpiry(legs, S, 1)
    raw.push(p)
    if (p < min) min = p
    if (p > max) max = p
  }
  const range = max - min || 1
  const toY = (p: number) => 92 - ((p - min) / range) * 84 // 8..92 padded
  return {
    points: raw.map((p, i) => ({ x: (i / (N - 1)) * 100, y: toY(p), pnl: p })),
    zeroY: toY(0),
  }
}
