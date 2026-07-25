// The tabular analytics for the right pane: P&L Table, Greeks, and Payoff Table
// (README §4.2). Each is driven by the live legs + the shared target simulation
// (target price / remaining time). All money is lot-scaled; the two multiply
// toggles gate the lot-size / number-of-lots factors.

import { useState } from 'react'
import { cn, fmtExpiry } from '../../lib/format'
import {
  bsGreeks,
  dir,
  legValueAt,
  payoffAtExpiry,
  payoffAtTarget,
  type Leg,
  type StrategyContext,
} from '../../lib/strategy'
import { Toggle } from './ui'

function legLabel(leg: Leg): string {
  if (leg.optionType === 'FUT') return `${leg.lots} x ${fmtExpiry(leg.expiry).replace(/ \(.*\)$/, '')} FUT`
  return `${leg.lots} x ${fmtExpiry(leg.expiry).replace(/ \(.*\)$/, '')} ${leg.strike} ${leg.optionType}`
}

function SideTag({ side }: { side: Leg['side'] }) {
  return (
    <span className={cn('mr-1.5 inline-block rounded px-1 text-[10px] font-bold text-white', side === 'B' ? 'bg-primary-600' : 'bg-orange-500')}>
      {side}
    </span>
  )
}

const money = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`
const signed = (v: number) => `${v >= 0 ? '' : '−'}${money(Math.abs(v))}`
const pnlClass = (v: number) => (v > 0 ? 'text-emerald-600' : v < 0 ? 'text-rose-600' : 'text-slate-500')

// ── Multiply toggles (shared) ──────────────────────────────────────
export function MultiplyToggles({
  byLot,
  byLots,
  setByLot,
  setByLots,
}: {
  byLot: boolean
  byLots: boolean
  setByLot: (v: boolean) => void
  setByLots: (v: boolean) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Toggle size="sm" checked={byLot} onChange={setByLot} label="Multiply by Lot Size" />
      <Toggle size="sm" checked={byLots} onChange={setByLots} label="Multiply by Number of Lots" />
    </div>
  )
}

// ── P&L Table ──────────────────────────────────────────────────────
export function PnlTable({
  legs,
  ctx,
  targetPrice,
  targetT,
}: {
  legs: Leg[]
  ctx: StrategyContext
  targetPrice: number
  targetT: number
}) {
  const [byLot, setByLot] = useState(true)
  const [byLots, setByLots] = useState(true)
  const rows = legs.filter((l) => l.active && l.lots > 0)
  const factor = (l: Leg) => (byLot ? ctx.lotSize : 1) * (byLots ? l.lots : 1)

  const body = rows.map((l) => {
    const per = legValueAt(l, targetPrice, targetT, ctx.riskFree)
    const ltp = l.optionType === 'FUT' ? ctx.spot : l.price
    return { l, pnl: per * factor(l), per, entry: l.price, ltp }
  })
  // The Total row is always fully lot-scaled regardless of the display toggles.
  const totalTargetPnl = body.reduce((s, r) => s + r.per * r.l.lots * ctx.lotSize, 0)

  return (
    <div>
      <div className="mb-2">
        <MultiplyToggles byLot={byLot} byLots={byLots} setByLot={setByLot} setByLots={setByLots} />
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-slate-200 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400">
            <th className="py-2">Instrument</th>
            <th className="py-2 text-right">Target P&amp;L</th>
            <th className="py-2 text-right">Target Price</th>
            <th className="py-2 text-right">Entry Price</th>
            <th className="py-2 text-right">LTP</th>
          </tr>
        </thead>
        <tbody>
          {body.map(({ l, pnl, entry, ltp }) => (
            <tr key={l.id} className="border-b border-slate-50">
              <td className="py-1.5"><SideTag side={l.side} />{legLabel(l)}</td>
              <td className={cn('py-1.5 text-right font-semibold tabular-nums', pnlClass(pnl))}>{signed(pnl)}</td>
              <td className="py-1.5 text-right tabular-nums text-slate-600">{Math.round(targetPrice).toLocaleString('en-IN')}</td>
              <td className="py-1.5 text-right tabular-nums text-slate-600">{entry.toFixed(2)}</td>
              <td className="py-1.5 text-right tabular-nums text-slate-600">{ltp.toFixed(2)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-slate-200 font-bold">
            <td className="py-2">
              Total
              <span className="ml-2 rounded bg-primary-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-primary-600">Projected</span>
            </td>
            <td colSpan={4} className={cn('py-2 text-right tabular-nums', pnlClass(totalTargetPnl))}>{signed(totalTargetPnl)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

// ── Greeks Table ───────────────────────────────────────────────────
export function GreeksTable({ legs, ctx }: { legs: Leg[]; ctx: StrategyContext }) {
  const [byLot, setByLot] = useState(true)
  const [byLots, setByLots] = useState(true)
  const rows = legs.filter((l) => l.active && l.lots > 0)
  const factor = (l: Leg) => (byLot ? ctx.lotSize : 1) * (byLots ? l.lots : 1)

  const tot = { delta: 0, theta: 0, decay: 0, gamma: 0, vega: 0 }
  const body = rows.map((l) => {
    const g =
      l.optionType === 'FUT'
        ? { delta: dir(l.side), gamma: 0, theta: 0, vega: 0 }
        : (() => {
            const raw = bsGreeks(l.optionType, ctx.spot, l.strike, l.iv, ctx.tYears, ctx.riskFree)
            const d = dir(l.side)
            return { delta: raw.delta * d, gamma: raw.gamma * d, theta: raw.theta * d, vega: raw.vega * d }
          })()
    const f = factor(l)
    const row = { delta: g.delta * f, theta: g.theta * f, decay: g.theta * l.lots * ctx.lotSize, gamma: g.gamma * f, vega: g.vega * f }
    tot.delta += g.delta * f
    tot.theta += g.theta * f
    tot.decay += g.theta * l.lots * ctx.lotSize
    tot.gamma += g.gamma * f
    tot.vega += g.vega * f
    return { l, ...row }
  })

  const num = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—')

  return (
    <div>
      <div className="mb-2">
        <MultiplyToggles byLot={byLot} byLots={byLots} setByLot={setByLot} setByLots={setByLots} />
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wide text-slate-400">
            <th className="py-2 text-left">Instrument</th>
            <th className="py-2 text-right">Delta</th>
            <th className="py-2 text-right">Theta</th>
            <th className="py-2 text-right">Decay</th>
            <th className="py-2 text-right">Gamma</th>
            <th className="py-2 text-right">Vega</th>
          </tr>
        </thead>
        <tbody>
          {body.map((r) => (
            <tr key={r.l.id} className="border-b border-slate-50">
              <td className="py-1.5 text-left"><SideTag side={r.l.side} />{legLabel(r.l)}</td>
              <td className={cn('py-1.5 text-right tabular-nums', pnlClass(r.delta))}>{num(r.delta)}</td>
              <td className="py-1.5 text-right tabular-nums text-slate-600">{num(r.theta)}</td>
              <td className={cn('py-1.5 text-right tabular-nums', pnlClass(r.decay))}>{signed(r.decay)}</td>
              <td className="py-1.5 text-right tabular-nums text-slate-600">{num(r.gamma, 4)}</td>
              <td className="py-1.5 text-right tabular-nums text-slate-600">{num(r.vega)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-slate-200 font-bold">
            <td className="py-2 text-left">Total</td>
            <td className={cn('py-2 text-right tabular-nums', pnlClass(tot.delta))}>{num(tot.delta)}</td>
            <td className="py-2 text-right tabular-nums text-slate-700">{num(tot.theta)}</td>
            <td className={cn('py-2 text-right tabular-nums', pnlClass(tot.decay))}>{signed(tot.decay)}</td>
            <td className="py-2 text-right tabular-nums text-slate-700">{num(tot.gamma, 4)}</td>
            <td className="py-2 text-right tabular-nums text-slate-700">{num(tot.vega)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

// ── Payoff Table ───────────────────────────────────────────────────
export function PayoffTable({
  legs,
  ctx,
  targetT,
  step,
  targetDateLabel,
  expiryDateLabel,
}: {
  legs: Leg[]
  ctx: StrategyContext
  targetT: number
  step: number
  targetDateLabel: string
  expiryDateLabel: string
}) {
  const [interval, setInterval] = useState(step)
  const [showPct, setShowPct] = useState(false)
  const rows = 11
  const center = Math.round(ctx.spot / interval) * interval
  const prices: number[] = []
  for (let i = -Math.floor(rows / 2); i <= Math.floor(rows / 2); i++) prices.push(center + i * interval)

  const base = Math.abs(payoffAtExpiry(legs, ctx.spot, ctx.lotSize)) || 1
  const fmt = (v: number) => (showPct ? `${((v / base) * 100).toFixed(1)}%` : signed(v))

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <label className="flex items-center gap-1.5 text-xs text-slate-500">
          Target Interval
          <select
            value={interval}
            onChange={(e) => setInterval(Number(e.target.value))}
            className="rounded border border-slate-200 bg-white px-1.5 py-1 text-xs font-semibold text-slate-700 outline-none"
          >
            {[step, step * 2, step * 5].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <Toggle size="sm" checked={showPct} onChange={setShowPct} label="Show %" />
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wide text-slate-400">
            <th className="py-2 text-left">Target</th>
            <th className="py-2 text-right">On Target Date: {targetDateLabel}</th>
            <th className="py-2 text-right">On Expiry: {expiryDateLabel}</th>
          </tr>
        </thead>
        <tbody>
          {prices.map((p) => {
            const isSpot = Math.abs(p - center) < interval / 2
            const tgt = payoffAtTarget(legs, p, targetT, ctx)
            const exp = payoffAtExpiry(legs, p, ctx.lotSize)
            return (
              <tr key={p} className={cn('border-b border-slate-50', isSpot && 'bg-primary-50/60')}>
                <td className="py-1.5 text-left font-semibold tabular-nums text-slate-700">
                  {Math.round(p).toLocaleString('en-IN')}
                  {isSpot && <span className="ml-1.5 rounded bg-primary-100 px-1 text-[9px] font-bold text-primary-600">SPOT</span>}
                </td>
                <td className={cn('py-1.5 text-right tabular-nums', pnlClass(tgt))}>{fmt(tgt)}</td>
                <td className={cn('py-1.5 text-right tabular-nums', pnlClass(exp))}>{fmt(exp)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
