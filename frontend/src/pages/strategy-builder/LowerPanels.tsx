// Persistent lower panels beneath the analytics card (README §4.3): Strikewise
// IVs (with manual per-leg overrides + a global offset), Condensed Greeks
// totals, Target-Day Futures projection, and the Standard-Deviation table.

import { useState } from 'react'
import { cn } from '../../lib/format'
import {
  bsGreeks,
  dir,
  standardDeviations,
  type Leg,
  type StrategyContext,
} from '../../lib/strategy'
import { Panel } from '../../components/ui/Panel'
import type { ChainData } from './useChainData'
import { InfoTip, Toggle } from './ui'

const money = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`

// ── Strikewise IVs ─────────────────────────────────────────────────
export function StrikewiseIVs({
  data,
  legs,
  updateLeg,
}: {
  data: ChainData
  legs: Leg[]
  updateLeg: (id: string, patch: Partial<Leg>) => void
}) {
  const [offset, setOffset] = useState(0)
  const rows = legs.filter((l) => l.active && l.optionType !== 'FUT')

  const bump = (leg: Leg, delta: number) => {
    const base = leg.iv ?? data.atmIv
    updateLeg(leg.id, { iv: Math.max(0.1, Number((base + delta).toFixed(2))) })
  }
  const applyOffset = (next: number) => {
    const delta = next - offset
    setOffset(next)
    rows.forEach((l) => bump(l, delta))
  }
  const resetIvs = () => {
    setOffset(0)
    rows.forEach((l) => {
      const q = data.quoteAt(l.strike, l.optionType)
      updateLeg(l.id, { iv: q.iv ?? data.atmIv })
    })
  }

  return (
    <Panel className="p-4">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-xs font-bold text-slate-700">Strikewise IVs</h4>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1 text-[11px] text-slate-500">
            Offset
            <div className="inline-flex overflow-hidden rounded border border-slate-200">
              <button className="press w-5 bg-slate-50 text-slate-500 hover:bg-slate-100" onClick={() => applyOffset(offset - 0.5)}>−</button>
              <span className="w-8 bg-white text-center text-[11px] font-semibold tabular-nums text-slate-700">{offset.toFixed(1)}</span>
              <button className="press w-5 bg-slate-50 text-slate-500 hover:bg-slate-100" onClick={() => applyOffset(offset + 0.5)}>+</button>
            </div>
          </label>
          <button onClick={resetIvs} className="text-[11px] font-semibold text-primary-600 hover:text-primary-700">Reset IVs</button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="py-3 text-center text-[11px] text-slate-400">No option legs.</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wide text-slate-400">
              <th className="py-1.5 text-left">Strike</th>
              <th className="py-1.5 text-left">Expiry</th>
              <th className="py-1.5 text-right">IV</th>
              <th className="py-1.5 text-right">Chg</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => {
              const chg = (l.iv ?? data.atmIv) - (data.quoteAt(l.strike, l.optionType).iv ?? data.atmIv)
              return (
                <tr key={l.id} className="border-b border-slate-50">
                  <td className="py-1.5 text-left font-semibold tabular-nums text-slate-700">{l.strike} {l.optionType}</td>
                  <td className="py-1.5 text-left text-[11px] text-slate-500">{l.expiry.slice(5)}</td>
                  <td className="py-1.5 text-right">
                    <div className="inline-flex items-center overflow-hidden rounded border border-slate-200">
                      <button className="press w-5 bg-slate-50 text-slate-500 hover:bg-slate-100" onClick={() => bump(l, -0.5)}>−</button>
                      <span className="w-12 bg-white text-center text-[11px] font-semibold tabular-nums text-slate-700">{(l.iv ?? data.atmIv).toFixed(2)}</span>
                      <button className="press w-5 bg-slate-50 text-slate-500 hover:bg-slate-100" onClick={() => bump(l, 0.5)}>+</button>
                    </div>
                  </td>
                  <td className={cn('py-1.5 text-right tabular-nums', chg > 0 ? 'text-emerald-600' : chg < 0 ? 'text-rose-600' : 'text-slate-400')}>
                    {chg === 0 ? '—' : `${chg > 0 ? '+' : ''}${chg.toFixed(2)}`}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </Panel>
  )
}

// ── Condensed Greeks ───────────────────────────────────────────────
export function CondensedGreeks({ legs, ctx }: { legs: Leg[]; ctx: StrategyContext }) {
  const [byLot, setByLot] = useState(true)
  const [byLots, setByLots] = useState(true)
  const rows = legs.filter((l) => l.active && l.lots > 0)
  const tot = { delta: 0, theta: 0, decay: 0, gamma: 0, vega: 0 }
  for (const l of rows) {
    const g =
      l.optionType === 'FUT'
        ? { delta: dir(l.side), gamma: 0, theta: 0, vega: 0 }
        : (() => {
            const raw = bsGreeks(l.optionType, ctx.spot, l.strike, l.iv, ctx.tYears, ctx.riskFree)
            const d = dir(l.side)
            return { delta: raw.delta * d, gamma: raw.gamma * d, theta: raw.theta * d, vega: raw.vega * d }
          })()
    const f = (byLot ? ctx.lotSize : 1) * (byLots ? l.lots : 1)
    tot.delta += g.delta * f
    tot.theta += g.theta * f
    tot.decay += g.theta * l.lots * ctx.lotSize
    tot.gamma += g.gamma * f
    tot.vega += g.vega * f
  }
  const cells: [string, string][] = [
    ['Delta', tot.delta.toFixed(2)],
    ['Theta', tot.theta.toFixed(2)],
    ['Decay', money(tot.decay)],
    ['Gamma', tot.gamma.toFixed(4)],
    ['Vega', tot.vega.toFixed(2)],
  ]
  return (
    <Panel className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-slate-700">Condensed Greeks</h4>
        <div className="flex items-center gap-3">
          <Toggle size="sm" checked={byLot} onChange={setByLot} label="Lot" />
          <Toggle size="sm" checked={byLots} onChange={setByLots} label="Lots" />
        </div>
      </div>
      <div className="grid grid-cols-5 gap-2">
        {cells.map(([label, v]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-slate-50/60 px-2 py-2 text-center">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
            <div className="mt-0.5 text-xs font-bold tabular-nums text-slate-800">{v}</div>
          </div>
        ))}
      </div>
    </Panel>
  )
}

// ── Target-Day Futures + Standard Deviation ────────────────────────
export function TargetFuturesAndSD({
  data,
  ctx,
  targetPrice,
  targetT,
}: {
  data: ChainData
  ctx: StrategyContext
  targetPrice: number
  targetT: number
}) {
  const sd = standardDeviations(ctx.spot, ctx.atmIv, ctx.tYears)
  // Projected target-day futures = target underlying grown by cost-of-carry to expiry.
  const futTarget = targetPrice * Math.exp(ctx.riskFree * targetT)
  const futLabel = data.expiries[0] ? `${data.expiries[0].slice(8, 10)} ${new Date(`${data.expiries[0]}T00:00:00+05:30`).toLocaleString('en-IN', { month: 'short' })} FUT` : 'FUT'

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Panel className="p-4">
        <h4 className="mb-2 flex items-center gap-1 text-xs font-bold text-slate-700">
          Target Day Futures Prices <InfoTip text="The current-month futures price projected to the target date, grown from the target underlying by the cost of carry." />
        </h4>
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
          <span className="text-xs font-medium text-slate-500">{futLabel}</span>
          <span className="text-sm font-bold tabular-nums text-slate-800">{futTarget.toFixed(2)}</span>
        </div>
        <div className="mt-2 flex items-center justify-between px-1 text-[11px] text-slate-400">
          <span>Live futures</span>
          <span className="tabular-nums">{data.futures != null ? data.futures.toFixed(2) : '—'}</span>
        </div>
      </Panel>

      <Panel className="p-4">
        <h4 className="mb-2 flex items-center gap-1 text-xs font-bold text-slate-700">
          Standard Deviation <InfoTip text="Expected 1σ / 2σ move by expiry from ATM implied volatility: spot × IV × √(time). ~68% of outcomes fall within 1 SD." />
        </h4>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wide text-slate-400">
              <th className="py-1.5 text-left">SD</th>
              <th className="py-1.5 text-right">Points</th>
              <th className="py-1.5 text-right">Price</th>
            </tr>
          </thead>
          <tbody>
            {sd.map((b) => (
              <tr key={b.sd} className="border-b border-slate-50">
                <td className="py-1.5 text-left font-semibold text-slate-600">{b.sd} SD</td>
                <td className="py-1.5 text-right tabular-nums text-slate-500">±{Math.round(b.points)}</td>
                <td className="py-1.5 text-right tabular-nums text-slate-700">
                  {Math.round(b.lower).toLocaleString('en-IN')} – {Math.round(b.upper).toLocaleString('en-IN')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  )
}
