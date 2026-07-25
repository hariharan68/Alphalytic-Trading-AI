import { describe, expect, it } from 'vitest'

import {
  bsPrice,
  bsGreeks,
  buildPayoffCurve,
  classifyStrategy,
  computeMetrics,
  netPremium,
  normCdf,
  payoffAtExpiry,
  probabilityOfProfit,
  standardDeviations,
  type Leg,
  type StrategyContext,
} from '../strategy'

const ctx: StrategyContext = {
  spot: 24000,
  lotSize: 50,
  tYears: 7 / 365,
  riskFree: 0.065,
  atmIv: 12,
}

function leg(partial: Partial<Leg>): Leg {
  return {
    id: Math.random().toString(36).slice(2),
    active: true,
    side: 'B',
    optionType: 'CE',
    strike: 24000,
    expiry: '2026-07-28',
    lots: 1,
    price: 100,
    iv: 12,
    ...partial,
  }
}

describe('normCdf', () => {
  it('is 0.5 at 0 and symmetric', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 4)
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3)
    expect(normCdf(-1.96)).toBeCloseTo(0.025, 3)
  })
})

describe('bsPrice', () => {
  it('put-call parity holds: C − P = S − K·e^(−rT)', () => {
    const S = 24000
    const K = 24000
    const T = 30 / 365
    const c = bsPrice('CE', S, K, 13, T)
    const p = bsPrice('PE', S, K, 13, T)
    expect(c - p).toBeCloseTo(S - K * Math.exp(-0.065 * T), 2)
  })

  it('falls back to intrinsic value at expiry (T=0)', () => {
    expect(bsPrice('CE', 24100, 24000, 12, 0)).toBe(100)
    expect(bsPrice('PE', 24100, 24000, 12, 0)).toBe(0)
  })
})

describe('bsGreeks', () => {
  it('ATM call delta ≈ 0.5, put delta ≈ −0.5', () => {
    const c = bsGreeks('CE', 24000, 24000, 12, 30 / 365)
    const p = bsGreeks('PE', 24000, 24000, 12, 30 / 365)
    expect(c.delta).toBeGreaterThan(0.45)
    expect(c.delta).toBeLessThan(0.6)
    expect(p.delta).toBeLessThan(-0.4)
    expect(c.gamma).toBeGreaterThan(0)
    expect(c.theta).toBeLessThan(0) // long option bleeds
    expect(c.vega).toBeGreaterThan(0)
  })
})

describe('payoffAtExpiry / netPremium', () => {
  it('long call: loss = premium below strike, linear gain above', () => {
    const legs = [leg({ side: 'B', optionType: 'CE', strike: 24000, price: 100 })]
    // Below strike → lose the full premium × lot.
    expect(payoffAtExpiry(legs, 23000, ctx.lotSize)).toBeCloseTo(-100 * 50, 4)
    // 200 pts ITM → (200 − 100) × 50.
    expect(payoffAtExpiry(legs, 24200, ctx.lotSize)).toBeCloseTo(100 * 50, 4)
    // Buying costs premium → net debit (negative credit).
    expect(netPremium(legs, ctx.lotSize)).toBeCloseTo(-100 * 50, 4)
  })

  it('excluded legs contribute nothing', () => {
    const legs = [leg({ active: false, price: 100 })]
    expect(payoffAtExpiry(legs, 25000, ctx.lotSize)).toBe(0)
    expect(netPremium(legs, ctx.lotSize)).toBe(0)
  })
})

describe('computeMetrics', () => {
  it('bull call spread: capped profit and loss, R/R finite', () => {
    const legs = [
      leg({ side: 'B', optionType: 'CE', strike: 24000, price: 150 }),
      leg({ side: 'S', optionType: 'CE', strike: 24200, price: 70 }),
    ]
    const m = computeMetrics(legs, ctx)
    expect(Number.isFinite(m.maxProfit)).toBe(true)
    expect(Number.isFinite(m.maxLoss)).toBe(true)
    // Net debit = (150 − 70) × 50 = 4000 → max loss ≈ −4000.
    expect(m.maxLoss).toBeCloseTo(-80 * 50, -1)
    // Max profit = (width − debit) × lot = (200 − 80) × 50 = 6000.
    expect(m.maxProfit).toBeCloseTo(120 * 50, -1)
    expect(m.rewardRisk).toBeGreaterThan(0)
    expect(m.breakevens.length).toBe(1)
    expect(m.breakevens[0]).toBeGreaterThan(24000)
    expect(m.breakevens[0]).toBeLessThan(24200)
  })

  it('naked long call → unlimited profit, capped loss', () => {
    const legs = [leg({ side: 'B', optionType: 'CE', strike: 24000, price: 100 })]
    const m = computeMetrics(legs, ctx)
    expect(m.maxProfit).toBe(Infinity)
    expect(Number.isFinite(m.maxLoss)).toBe(true)
    expect(m.rewardRisk).toBeNull()
  })

  it('naked short put → capped upside (credit), large but finite downside', () => {
    const legs = [leg({ side: 'S', optionType: 'PE', strike: 24000, price: 100 })]
    const m = computeMetrics(legs, ctx)
    expect(m.netPremium).toBeGreaterThan(0) // credit received
    expect(m.maxProfit).toBeCloseTo(100 * 50, 4) // keep the full premium
    // Downside is bounded at S=0: −(strike − premium) × lot.
    expect(m.maxLoss).toBeCloseTo(-(24000 - 100) * 50, 4)
    expect(Number.isFinite(m.maxLoss)).toBe(true)
  })

  it('naked short call → unlimited loss on the upside', () => {
    const legs = [leg({ side: 'S', optionType: 'CE', strike: 24000, price: 100 })]
    const m = computeMetrics(legs, ctx)
    expect(m.maxLoss).toBe(-Infinity)
    expect(m.maxProfit).toBeCloseTo(100 * 50, 4)
  })
})

describe('probabilityOfProfit', () => {
  it('is between 0 and 100 and higher for a wide credit spread', () => {
    const legs = [
      leg({ side: 'S', optionType: 'PE', strike: 23000, price: 30 }),
      leg({ side: 'B', optionType: 'PE', strike: 22800, price: 18 }),
    ]
    const pop = probabilityOfProfit(legs, ctx)
    expect(pop).toBeGreaterThan(50)
    expect(pop).toBeLessThanOrEqual(100)
  })
})

describe('standardDeviations', () => {
  it('1SD < 2SD and bands straddle spot', () => {
    const [sd1, sd2] = standardDeviations(24000, 12, 30 / 365)
    expect(sd1.points).toBeGreaterThan(0)
    expect(sd2.points).toBeCloseTo(sd1.points * 2, 4)
    expect(sd1.lower).toBeLessThan(24000)
    expect(sd1.upper).toBeGreaterThan(24000)
  })
})

describe('classifyStrategy', () => {
  it('names single legs', () => {
    expect(classifyStrategy([leg({ side: 'B', optionType: 'CE' })])).toBe('Buy Call')
    expect(classifyStrategy([leg({ side: 'S', optionType: 'PE' })])).toBe('Sell Put')
  })

  it('recognises a bull call spread', () => {
    const legs = [
      leg({ side: 'B', optionType: 'CE', strike: 24000 }),
      leg({ side: 'S', optionType: 'CE', strike: 24200 }),
    ]
    expect(classifyStrategy(legs)).toBe('Bull Call Spread')
  })

  it('recognises a long straddle and short strangle', () => {
    expect(
      classifyStrategy([
        leg({ side: 'B', optionType: 'CE', strike: 24000 }),
        leg({ side: 'B', optionType: 'PE', strike: 24000 }),
      ]),
    ).toBe('Long Straddle')
    expect(
      classifyStrategy([
        leg({ side: 'S', optionType: 'CE', strike: 24200 }),
        leg({ side: 'S', optionType: 'PE', strike: 23800 }),
      ]),
    ).toBe('Short Strangle')
  })

  it('falls back to Custom for unknown shapes', () => {
    expect(classifyStrategy([])).toBe('Custom')
  })
})

describe('buildPayoffCurve', () => {
  it('includes a target line only when targetT is given', () => {
    const legs = [leg({})]
    expect(buildPayoffCurve(legs, ctx).target).toHaveLength(0)
    expect(buildPayoffCurve(legs, ctx, { targetT: 3 / 365 }).target.length).toBeGreaterThan(0)
  })
})
