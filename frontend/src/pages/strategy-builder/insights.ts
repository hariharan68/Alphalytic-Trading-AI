// Heuristic risk warnings for the Insights slide-over (README §2.2). Pure
// functions over the current legs + computed metrics + context, each tagged with
// a category so the panel can render a coloured chip.

import type { Leg, StrategyMetrics } from '../../lib/strategy'

export type WarningCategory = 'Decay' | 'Risk' | 'Liquidity' | 'Event' | 'Probability'

export interface Warning {
  category: WarningCategory
  title: string
  body: string
}

/** Days from now until an ISO date (yyyy-mm-dd), IST-anchored. */
function daysUntil(iso: string): number {
  const d = new Date(`${iso}T15:30:00+05:30`)
  return Math.round((d.getTime() - Date.now()) / 86_400_000)
}

export function strategyWarnings(legs: Leg[], metrics: StrategyMetrics): Warning[] {
  const out: Warning[] = []
  const active = legs.filter((l) => l.active && l.lots > 0)
  if (!active.length) return out

  // Unlimited loss.
  if (metrics.maxLoss === -Infinity) {
    out.push({
      category: 'Risk',
      title: 'Undefined (unlimited) risk',
      body: 'This position has a naked short leg with unlimited loss on the upside. A sharp adverse move can cause losses far exceeding the premium collected. Consider adding a protective hedge.',
    })
  }

  // Weekend / short-dated theta bleed on net-long premium.
  const nearestDte = Math.min(...active.map((l) => daysUntil(l.expiry)))
  if (metrics.netPremium < 0 && nearestDte <= 3) {
    out.push({
      category: 'Decay',
      title: 'Weekend theta bleed',
      body: `You are net long premium with only ${nearestDte <= 0 ? 'expiry-day' : `${nearestDte} day(s)`} to expiry. Time decay accelerates into expiry (and over non-trading weekend days), eroding option value even if the underlying is unchanged.`,
    })
  }

  // Low probability of profit.
  if (metrics.pop > 0 && metrics.pop < 35) {
    out.push({
      category: 'Probability',
      title: 'Low probability of profit',
      body: `The modelled probability of profit is ~${metrics.pop.toFixed(0)}%. The payoff may be attractive, but the odds of finishing profitable at expiry are below one-in-three under current implied volatility.`,
    })
  }

  // Deep OTM / zero-priced legs → thin liquidity.
  const cheap = active.filter((l) => l.optionType !== 'FUT' && l.price > 0 && l.price < 1.5)
  if (cheap.length) {
    out.push({
      category: 'Liquidity',
      title: 'Far-OTM / low-premium legs',
      body: 'One or more legs trade below ₹1.5. Deep out-of-the-money strikes can be illiquid with wide bid-ask spreads, so real fills may differ materially from the shown LTP.',
    })
  }

  // Very short dated (event / gamma risk).
  if (nearestDte <= 1) {
    out.push({
      category: 'Event',
      title: 'Expiry-day gamma risk',
      body: 'A leg expires within a day. Gamma is at its highest near expiry, so P&L and greeks can swing violently on small underlying moves. Manage size accordingly.',
    })
  }

  return out
}
