// Pure Option-Strategy math — no React/API imports so it stays unit-testable.
//
// Everything the Strategy Builder needs to price a multi-leg position and
// derive its risk profile lives here: Black-Scholes value/greeks, the expiry
// and target-date payoff curves, position metrics (max P/L, breakevens,
// reward/risk, probability-of-profit), standard-deviation bands, a rough
// margin/charges estimate, and a heuristic strategy classifier.
//
// Conventions:
//   - `price` on a leg is the PER-UNIT premium (option) or contract price (fut).
//   - Payoff / premium are quoted in ₹ AFTER the lot multiplier (lots × lotSize).
//   - IV is in percent (e.g. 12.5). A null IV means greeks/target value for that
//     leg are skipped (contributes 0) rather than assuming zero-vol.

export type OptType = 'CE' | 'PE' | 'FUT'
export type Side = 'B' | 'S'

export interface Leg {
  id: string
  /** Include/exclude in calculations without deleting the row. */
  active: boolean
  side: Side
  optionType: OptType
  strike: number
  /** ISO date (yyyy-mm-dd); futures legs ignore the strike. */
  expiry: string
  lots: number
  /** Per-unit entry price (LTP or what-if override). */
  price: number
  /** Implied volatility in percent; null = unrecoverable. */
  iv: number | null
}

export interface StrategyContext {
  spot: number
  lotSize: number
  /** Calendar years to expiry (for target-date / greeks / POP). */
  tYears: number
  riskFree: number
  /** ATM IV in percent — drives POP and the SD bands. */
  atmIv: number
}

export const DEFAULT_RISK_FREE = 0.065
const HOURS_PER_YEAR = 8766

// ── Normal distribution ────────────────────────────────────────────

export function normPdf(x: number): number {
  return Math.exp(-(x * x) / 2) / Math.sqrt(2 * Math.PI)
}

/** Abramowitz-Stegun standard-normal CDF (max error ~7.5e-8). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989423 * Math.exp(-(x * x) / 2)
  let p =
    d *
    t *
    (0.3193815 +
      t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  if (x > 0) p = 1 - p
  return p
}

/** Calendar years between two ISO instants (hours / 8766), clamped ≥ 0. */
export function yearsBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(fromIso)
  const b = Date.parse(toIso)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.max(0, (b - a) / 3_600_000 / HOURS_PER_YEAR)
}

// ── Black-Scholes ──────────────────────────────────────────────────

function d1d2(S: number, K: number, sigma: number, T: number, r: number) {
  const sqrtT = Math.sqrt(T)
  const d1 = (Math.log(S / K) + (r + (sigma * sigma) / 2) * T) / (sigma * sqrtT)
  return { d1, d2: d1 - sigma * sqrtT, sqrtT }
}

/**
 * Theoretical option value. Falls back to intrinsic value when time/vol/inputs
 * make Black-Scholes undefined (expired, zero IV) — so a leg always has a price.
 */
export function bsPrice(
  type: 'CE' | 'PE',
  S: number,
  K: number,
  ivPct: number | null,
  T: number,
  r: number = DEFAULT_RISK_FREE,
): number {
  const intrinsic = type === 'CE' ? Math.max(0, S - K) : Math.max(0, K - S)
  if (ivPct == null || ivPct <= 0 || T <= 0 || S <= 0 || K <= 0) return intrinsic
  const sigma = ivPct / 100
  const { d1, d2 } = d1d2(S, K, sigma, T, r)
  const disc = Math.exp(-r * T)
  if (type === 'CE') return S * normCdf(d1) - K * disc * normCdf(d2)
  return K * disc * normCdf(-d2) - S * normCdf(-d1)
}

export interface Greeks {
  delta: number
  gamma: number
  /** Theta per calendar day (₹ decay/day, already lot-scaled by caller helpers). */
  theta: number
  vega: number
}

/** Per-unit BS greeks (delta/gamma per 1pt, theta per day, vega per 1 vol pt). */
export function bsGreeks(
  type: 'CE' | 'PE',
  S: number,
  K: number,
  ivPct: number | null,
  T: number,
  r: number = DEFAULT_RISK_FREE,
): Greeks {
  if (ivPct == null || ivPct <= 0 || T <= 0 || S <= 0 || K <= 0) {
    // Deep ITM/OTM at expiry → delta is a step; everything else vanishes.
    const itm = type === 'CE' ? S > K : S < K
    return { delta: itm ? (type === 'CE' ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0 }
  }
  const sigma = ivPct / 100
  const { d1, d2, sqrtT } = d1d2(S, K, sigma, T, r)
  const pdf = normPdf(d1)
  const disc = Math.exp(-r * T)
  const gamma = pdf / (S * sigma * sqrtT)
  const vega = (S * pdf * sqrtT) / 100 // per 1 vol point
  const delta = type === 'CE' ? normCdf(d1) : normCdf(d1) - 1
  // Theta per year → per day.
  const term1 = -(S * pdf * sigma) / (2 * sqrtT)
  const theta =
    type === 'CE'
      ? (term1 - r * K * disc * normCdf(d2)) / 365
      : (term1 + r * K * disc * normCdf(-d2)) / 365
  return { delta, gamma, theta, vega }
}

// ── Per-leg payoff / value ─────────────────────────────────────────

/** Signed direction: Buy +1, Sell −1. */
export function dir(side: Side): 1 | -1 {
  return side === 'B' ? 1 : -1
}

/** Per-UNIT intrinsic payoff of a leg at underlying `S` (P&L vs entry price). */
export function legPayoffAtExpiry(leg: Leg, S: number): number {
  let intrinsic: number
  if (leg.optionType === 'FUT') intrinsic = S
  else if (leg.optionType === 'CE') intrinsic = Math.max(0, S - leg.strike)
  else intrinsic = Math.max(0, leg.strike - S)
  const entryRef = leg.optionType === 'FUT' ? leg.price : leg.price
  return dir(leg.side) * (intrinsic - entryRef)
}

/** Per-UNIT theoretical value P&L of a leg at (`S`, time `T` remaining). */
export function legValueAt(
  leg: Leg,
  S: number,
  T: number,
  r: number,
): number {
  if (leg.optionType === 'FUT') return dir(leg.side) * (S - leg.price)
  const val = bsPrice(leg.optionType, S, leg.strike, leg.iv, T, r)
  return dir(leg.side) * (val - leg.price)
}

const active = (legs: Leg[]) => legs.filter((l) => l.active && l.lots > 0)

/**
 * Net premium in ₹ (lot-scaled). Positive = net CREDIT received (you get paid),
 * negative = net DEBIT paid. Futures legs carry no premium.
 */
export function netPremium(legs: Leg[], lotSize: number): number {
  let net = 0
  for (const l of active(legs)) {
    if (l.optionType === 'FUT') continue
    // Buy pays premium (−), Sell receives (+).
    net += -dir(l.side) * l.price * l.lots * lotSize
  }
  return net
}

/** Total position payoff at expiry for underlying `S`, in ₹ (lot-scaled). */
export function payoffAtExpiry(legs: Leg[], S: number, lotSize: number): number {
  let pnl = 0
  for (const l of active(legs)) pnl += legPayoffAtExpiry(l, S) * l.lots * lotSize
  return pnl
}

/** Total position value P&L at (`S`, time `T` remaining), in ₹ (lot-scaled). */
export function payoffAtTarget(
  legs: Leg[],
  S: number,
  T: number,
  ctx: StrategyContext,
): number {
  let pnl = 0
  for (const l of active(legs)) pnl += legValueAt(l, S, T, ctx.riskFree) * l.lots * ctx.lotSize
  return pnl
}

// ── Payoff curve ───────────────────────────────────────────────────

export interface PayoffCurve {
  prices: number[]
  expiry: number[]
  /** P&L at the target date (theoretical). Empty if no target requested. */
  target: number[]
}

export interface CurveOptions {
  /** Fractional half-width of the price domain around spot (default 0.14). */
  spread?: number
  points?: number
  /** Remaining time at the target date (years); omit to skip the target line. */
  targetT?: number
  /** Underlying price at the target date (defaults to sweeping the same domain). */
}

/** Price domain [lo, hi] spanning spot and all strikes with padding. */
export function priceDomain(legs: Leg[], ctx: StrategyContext, spread = 0.14): [number, number] {
  const strikes = active(legs)
    .filter((l) => l.optionType !== 'FUT')
    .map((l) => l.strike)
  const lo = Math.min(ctx.spot * (1 - spread), ...(strikes.length ? strikes : [ctx.spot]))
  const hi = Math.max(ctx.spot * (1 + spread), ...(strikes.length ? strikes : [ctx.spot]))
  const pad = (hi - lo) * 0.06
  return [Math.max(0, lo - pad), hi + pad]
}

export function buildPayoffCurve(
  legs: Leg[],
  ctx: StrategyContext,
  opts: CurveOptions = {},
): PayoffCurve {
  const { spread = 0.14, points = 161, targetT } = opts
  const [lo, hi] = priceDomain(legs, ctx, spread)
  const prices: number[] = []
  const expiry: number[] = []
  const target: number[] = []
  for (let i = 0; i < points; i++) {
    const S = lo + ((hi - lo) * i) / (points - 1)
    prices.push(S)
    expiry.push(payoffAtExpiry(legs, S, ctx.lotSize))
    if (targetT !== undefined) target.push(payoffAtTarget(legs, S, targetT, ctx))
  }
  return { prices, expiry, target }
}

// ── Position metrics ───────────────────────────────────────────────

export interface StrategyMetrics {
  /** ₹; POSITIVE_INFINITY = unlimited. */
  maxProfit: number
  /** ₹; NEGATIVE_INFINITY = unlimited (a loss). */
  maxLoss: number
  maxProfitPct: number | null
  maxLossPct: number | null
  /** Reward/risk ratio (maxProfit / |maxLoss|); null when either is unbounded. */
  rewardRisk: number | null
  /** Underlying breakeven prices at expiry (interpolated), ascending. */
  breakevens: number[]
  /** Probability of profit, 0–100. */
  pop: number
  /** Net premium ₹ (credit +, debit −). */
  netPremium: number
  /** Intrinsic value of the position now, ₹. */
  intrinsicValue: number
  /** Time value = current option value − intrinsic, ₹. */
  timeValue: number
  /** Slope of the expiry payoff as S→∞ / S→0 (₹ per point) — drives unbounded. */
  slopeUp: number
  slopeDown: number
}

/** Slope of the expiry payoff for S→+∞ (up) and S→0 (down), ₹ per point. */
function edgeSlopes(legs: Leg[], lotSize: number): { up: number; down: number } {
  let up = 0
  let down = 0
  for (const l of active(legs)) {
    const q = dir(l.side) * l.lots * lotSize
    if (l.optionType === 'CE') up += q // long call gains as S↑
    else if (l.optionType === 'PE') down += -q // long put gains as S↓ (slope wrt S is −1)
    else {
      up += q
      down += q
    }
  }
  return { up, down }
}

/**
 * Risk defined by the payoff at "risk boundaries": the ₹ investment (debit) or
 * the reference notional used for the percentage figures. We anchor the % to the
 * larger of |net debit| and the worst finite loss so credit spreads still show a
 * sensible denominator.
 */
export function computeMetrics(legs: Leg[], ctx: StrategyContext): StrategyMetrics {
  const ls = active(legs)
  const { up, down } = edgeSlopes(legs, ctx.lotSize)
  const EPS = 1e-6

  // The expiry payoff is piecewise-linear, so its extrema sit only at the
  // critical points {S=0, each strike} and in the asymptotic tails. The
  // underlying can't go below 0, so the DOWNSIDE is always bounded (captured at
  // S=0); only the UPSIDE (S→+∞) can be truly unbounded — its sign is `up`.
  const strikes = ls.filter((l) => l.optionType !== 'FUT').map((l) => l.strike)
  const criticalPts = [0, ...strikes, ...strikes.map((k) => k + 1)]
  let maxFinite = -Infinity
  let minFinite = Infinity
  for (const S of criticalPts) {
    const p = payoffAtExpiry(legs, S, ctx.lotSize)
    if (p > maxFinite) maxFinite = p
    if (p < minFinite) minFinite = p
  }
  if (!Number.isFinite(maxFinite)) maxFinite = 0
  if (!Number.isFinite(minFinite)) minFinite = 0

  const maxProfit = up > EPS ? Infinity : maxFinite
  const maxLoss = up < -EPS ? -Infinity : minFinite

  // Breakevens = zero crossings of the expiry curve (linear interpolation) over
  // a wide domain so far-out crossings (e.g. naked options) are still captured.
  const beCurve = buildPayoffCurve(legs, ctx, { points: 401, spread: 0.35 })
  const breakevens: number[] = []
  for (let i = 1; i < beCurve.prices.length; i++) {
    const a = beCurve.expiry[i - 1]
    const b = beCurve.expiry[i]
    if ((a < 0 && b >= 0) || (a > 0 && b <= 0)) {
      const x0 = beCurve.prices[i - 1]
      const x1 = beCurve.prices[i]
      breakevens.push(x0 + ((x1 - x0) * (0 - a)) / (b - a || 1))
    }
  }

  const premium = netPremium(legs, ctx.lotSize)
  const riskRef =
    Math.max(Number.isFinite(maxLoss) ? Math.abs(maxLoss) : 0, Math.abs(premium)) || 1
  const rewardRisk =
    Number.isFinite(maxProfit) && Number.isFinite(maxLoss) && Math.abs(maxLoss) > EPS
      ? maxProfit / Math.abs(maxLoss)
      : null
  const maxProfitPct = Number.isFinite(maxProfit) ? (maxProfit / riskRef) * 100 : null
  const maxLossPct = Number.isFinite(maxLoss) ? (maxLoss / riskRef) * 100 : null

  // Intrinsic / time value at the current spot.
  let intrinsicValue = 0
  let currentValue = 0
  for (const l of active(legs)) {
    if (l.optionType === 'FUT') continue
    const intr =
      l.optionType === 'CE'
        ? Math.max(0, ctx.spot - l.strike)
        : Math.max(0, l.strike - ctx.spot)
    const q = dir(l.side) * l.lots * ctx.lotSize
    intrinsicValue += q * intr
    currentValue += q * l.price
  }
  const timeValue = currentValue - intrinsicValue

  return {
    maxProfit,
    maxLoss,
    maxProfitPct,
    maxLossPct,
    rewardRisk,
    breakevens,
    pop: probabilityOfProfit(legs, ctx),
    netPremium: premium,
    intrinsicValue,
    timeValue,
    slopeUp: up,
    slopeDown: down,
  }
}

/**
 * Probability of profit under a lognormal terminal distribution (drift r,
 * vol = ATM IV, horizon = tYears). Integrates the density over the price grid,
 * counting the mass where the expiry payoff is > 0. Robust for unbounded tails
 * because the grid extends to ±6 SD.
 */
export function probabilityOfProfit(legs: Leg[], ctx: StrategyContext): number {
  const { spot, atmIv, tYears, riskFree } = ctx
  if (!active(legs).length) return 0
  const sigma = atmIv > 0 ? atmIv / 100 : 0.15
  if (tYears <= 0 || sigma <= 0 || spot <= 0) {
    // At expiry: profit iff current payoff > 0.
    return payoffAtExpiry(legs, spot, ctx.lotSize) > 0 ? 100 : 0
  }
  const sd = sigma * Math.sqrt(tYears)
  const mu = Math.log(spot) + (riskFree - (sigma * sigma) / 2) * tYears
  const N = 400
  const loZ = -6
  const hiZ = 6
  let probMass = 0
  let winMass = 0
  for (let i = 0; i < N; i++) {
    const z = loZ + ((hiZ - loZ) * (i + 0.5)) / N
    const S = Math.exp(mu + sd * z)
    const w = normPdf(z) // relative weight (dz constant → cancels)
    probMass += w
    if (payoffAtExpiry(legs, S, ctx.lotSize) > 0) winMass += w
  }
  return probMass > 0 ? (winMass / probMass) * 100 : 0
}

// ── Standard-deviation bands ───────────────────────────────────────

export interface SDBand {
  sd: number
  points: number
  lower: number
  upper: number
}

export function standardDeviations(spot: number, atmIvPct: number, tYears: number): SDBand[] {
  const sigma = atmIvPct > 0 ? atmIvPct / 100 : 0
  const one = spot * sigma * Math.sqrt(Math.max(0, tYears))
  return [1, 2].map((n) => ({
    sd: n,
    points: one * n,
    lower: spot - one * n,
    upper: spot + one * n,
  }))
}

// ── Charges & margin (estimates) ───────────────────────────────────

export interface ChargesBreakdown {
  brokerage: number
  stt: number
  exchange: number
  gst: number
  sebi: number
  stamp: number
  total: number
}

/**
 * Rough all-in charges estimate (discount-broker style) for opening the
 * position. Options premium turnover drives STT/exchange/GST; futures use
 * notional. Purely indicative — real charges depend on the broker.
 */
export function estimateCharges(legs: Leg[], lotSize: number): ChargesBreakdown {
  let optTurnover = 0
  let futTurnover = 0
  let legCount = 0
  for (const l of active(legs)) {
    const qty = l.lots * lotSize
    if (l.optionType === 'FUT') futTurnover += l.price * qty
    else optTurnover += l.price * qty
    legCount++
  }
  const brokerage = Math.min(20, 0) + legCount * 20 // ₹20/order flat
  const stt = optTurnover * 0.000625 + futTurnover * 0.0000125 // sell-side approx
  const exchange = optTurnover * 0.0003503 + futTurnover * 0.0000173
  const sebi = (optTurnover + futTurnover) * 0.000001
  const gst = (brokerage + exchange + sebi) * 0.18
  const stamp = (optTurnover + futTurnover) * 0.00003
  const total = brokerage + stt + exchange + gst + sebi + stamp
  return { brokerage, stt, exchange, gst, sebi, stamp, total }
}

/**
 * Rough margin/funds estimate. When the position has a naked short leg, pass
 * `maxLoss = -Infinity` (from computeMetrics) and we fall back to a SPAN-like
 * notional×factor charge. When risk is DEFINED (a hedged spread, finite
 * maxLoss), the true margin blocked ≈ the worst-case loss — far more accurate
 * than a per-leg notional charge, which grossly over-counts hedged spreads.
 * Indicative only — the real number comes from the broker's SPAN+Exposure calc.
 */
export function estimateMargin(
  legs: Leg[],
  ctx: StrategyContext,
  maxLoss?: number,
): { funds: number; margin: number } {
  const legs_ = active(legs)
  const debit = Math.max(0, -netPremium(legs_, ctx.lotSize)) // premium paid
  const hasShort = legs_.some((l) => l.side === 'S')

  // Long-only (no short leg): capital needed is just the premium paid.
  if (!hasShort) return { funds: debit, margin: debit }

  // Defined risk (finite worst-case loss): margin ≈ that loss.
  if (maxLoss !== undefined && Number.isFinite(maxLoss)) {
    const m = Math.max(debit, Math.abs(maxLoss))
    return { funds: m, margin: m }
  }

  // Undefined risk (naked short): SPAN-like notional charge, netted by hedges.
  let shortRisk = 0
  let longHedge = 0
  for (const l of legs_) {
    const notional = ctx.spot * l.lots * ctx.lotSize
    if (l.side === 'S') shortRisk += notional * 0.12 + (l.optionType !== 'FUT' ? l.price * l.lots * ctx.lotSize : 0)
    else if (l.optionType !== 'FUT') longHedge += l.price * l.lots * ctx.lotSize
  }
  const margin = Math.max(0, shortRisk - longHedge * 0.5) + debit
  return { funds: margin, margin }
}

// ── Strategy classifier ────────────────────────────────────────────

/**
 * Heuristic name for the current leg set (matches the ready-made templates where
 * possible, else "Custom"). Compares the sorted signature of side/type per leg.
 */
export function classifyStrategy(legs: Leg[]): string {
  const ls = active(legs)
  if (ls.length === 0) return 'Custom'
  if (ls.length === 1) {
    const l = ls[0]
    if (l.optionType === 'FUT') return l.side === 'B' ? 'Buy Future' : 'Sell Future'
    if (l.optionType === 'CE') return l.side === 'B' ? 'Buy Call' : 'Sell Call'
    return l.side === 'B' ? 'Buy Put' : 'Sell Put'
  }
  const ce = ls.filter((l) => l.optionType === 'CE')
  const pe = ls.filter((l) => l.optionType === 'PE')
  const strikes = new Set(ls.map((l) => l.strike))
  const sameExpiry = new Set(ls.map((l) => l.expiry)).size === 1

  if (ls.length === 2) {
    // Vertical spreads (same type, two strikes, opposite sides, same expiry).
    if (ce.length === 2 && sameExpiry && strikes.size === 2) {
      const [lo, hi] = ce.slice().sort((a, b) => a.strike - b.strike)
      if (lo.side === 'B' && hi.side === 'S') return 'Bull Call Spread'
      if (lo.side === 'S' && hi.side === 'B') return 'Bear Call Spread'
    }
    if (pe.length === 2 && sameExpiry && strikes.size === 2) {
      const [lo, hi] = pe.slice().sort((a, b) => a.strike - b.strike)
      if (lo.side === 'B' && hi.side === 'S') return 'Bear Put Spread'
      if (lo.side === 'S' && hi.side === 'B') return 'Bull Put Spread'
    }
    // Straddle / strangle (one CE + one PE, same side).
    if (ce.length === 1 && pe.length === 1 && ce[0].side === pe[0].side) {
      const same = ce[0].strike === pe[0].strike
      if (ce[0].side === 'B') return same ? 'Long Straddle' : 'Long Strangle'
      return same ? 'Short Straddle' : 'Short Strangle'
    }
    // Calendar (same type & strike, two expiries).
    if (!sameExpiry && strikes.size === 1) {
      if (ce.length === 2) return 'Long Calendar with Calls'
      if (pe.length === 2) return 'Long Calendar with Puts'
    }
  }

  if (ls.length === 4 && strikes.size === 4) {
    if (ce.length === 2 && pe.length === 2) return 'Iron Condor'
  }
  if (ls.length === 3 || ls.length === 4) {
    if (ce.length >= 3 || pe.length >= 3) return 'Butterfly'
  }
  return 'Custom'
}

// ── Formatting helpers (shared by the UI) ──────────────────────────

/** ₹ with sign and Indian grouping; handles ±Infinity as "Unlimited". */
export function fmtMoney(v: number, opts: { sign?: boolean } = {}): string {
  if (v === Infinity) return 'Unlimited'
  if (v === -Infinity) return 'Unlimited'
  const sign = opts.sign && v > 0 ? '+' : v < 0 ? '−' : ''
  const n = Math.abs(Math.round(v)).toLocaleString('en-IN')
  return `${sign}₹${n}`
}
