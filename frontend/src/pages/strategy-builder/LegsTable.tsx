// The legs table (README §2.2) — one row per leg with include/exclude, B/S
// toggle, expiry, strike stepper (walks listed strikes), CE/PE type, lots, live
// price, a detail popover (IV override), and delete. Plus the spread-adjustment
// row (Shift / Width / Hedge) for recognised multi-leg spreads.

import { useState } from 'react'
import { GripVertical, Trash2 } from 'lucide-react'
import { cn, fmtExpiry } from '../../lib/format'
import type { Leg, OptType } from '../../lib/strategy'
import type { ChainData } from './useChainData'
import type { StrategyState } from './useStrategyState'
import { InfoTip, SideBadge, Stepper } from './ui'

function nextStrike(strikes: number[], current: number, dir: 1 | -1, step: number): number {
  if (!strikes.length) return current + dir * step
  const sorted = [...strikes].sort((a, b) => a - b)
  if (dir === 1) return sorted.find((s) => s > current) ?? current + step
  return [...sorted].reverse().find((s) => s < current) ?? Math.max(0, current - step)
}

export function LegsTable({ data, state }: { data: ChainData; state: StrategyState }) {
  const { legs, unit } = state
  const optionLegCount = legs.filter((l) => l.optionType !== 'FUT').length

  return (
    <div>
      {/* Header */}
      <div className="grid grid-cols-[24px_28px_1fr_1.1fr_52px_1fr_1fr_24px_24px] items-center gap-1 border-b border-slate-200 px-1 pb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">
        <span />
        <span>B/S</span>
        <span>Expiry</span>
        <span>Strike</span>
        <span>Type</span>
        <span>{unit === 'lots' ? 'Lots' : 'Qty'}</span>
        <span>Price</span>
        <span />
        <span />
      </div>

      {/* Rows */}
      <div>
        {legs.map((leg) => (
          <LegRow key={leg.id} leg={leg} data={data} state={state} />
        ))}
      </div>

      {/* Spread-adjustment row */}
      {optionLegCount >= 2 && <SpreadAdjust data={data} state={state} />}
    </div>
  )
}

function LegRow({ leg, data, state }: { leg: Leg; data: ChainData; state: StrategyState }) {
  const { updateLeg, removeLeg, toggleActive, toggleSide, unit } = state
  const [showDetail, setShowDetail] = useState(false)
  const lot = data.lotSize

  const setType = (t: OptType) => {
    const q = data.quoteAt(leg.strike, t)
    updateLeg(leg.id, { optionType: t, price: Math.max(0, Number(q.price.toFixed(2))), iv: q.iv ?? leg.iv })
  }
  const setStrike = (s: number) => {
    const q = data.quoteAt(s, leg.optionType)
    updateLeg(leg.id, { strike: s, price: Math.max(0, Number(q.price.toFixed(2))), iv: q.iv ?? leg.iv })
  }

  return (
    <div
      className={cn(
        'grid grid-cols-[24px_28px_1fr_1.1fr_52px_1fr_1fr_24px_24px] items-center gap-1 border-b border-slate-100 py-1.5 px-1',
        !leg.active && 'opacity-45',
      )}
    >
      {/* Include/exclude */}
      <input
        type="checkbox"
        checked={leg.active}
        onChange={() => toggleActive(leg.id)}
        className="h-3.5 w-3.5 accent-primary-600"
        title="Include leg in calculations"
      />

      {/* B/S */}
      <SideBadge side={leg.side} size="sm" onClick={() => toggleSide(leg.id)} />

      {/* Expiry */}
      <select
        value={leg.expiry}
        onChange={(e) => updateLeg(leg.id, { expiry: e.target.value })}
        className="w-full truncate rounded border border-slate-200 bg-white px-1 py-1 text-[11px] text-slate-700 outline-none focus:border-primary-400"
      >
        {(data.expiries.length ? data.expiries : [leg.expiry]).map((ex) => (
          <option key={ex} value={ex}>
            {fmtExpiry(ex).replace(/ \(.*\)$/, '')}
          </option>
        ))}
      </select>

      {/* Strike stepper (walks listed strikes) */}
      {leg.optionType === 'FUT' ? (
        <span className="text-center text-xs text-slate-400">—</span>
      ) : (
        <div className="flex items-center justify-center">
          <div className="inline-flex items-stretch overflow-hidden rounded-md border border-slate-200">
            <button
              type="button"
              onClick={() => setStrike(nextStrike(data.strikes, leg.strike, -1, data.strikeStep))}
              className="press w-5 bg-slate-50 text-slate-500 hover:bg-slate-100"
            >
              −
            </button>
            <input
              className="w-14 bg-white px-0.5 text-center text-xs font-semibold tabular-nums text-slate-800 outline-none"
              value={leg.strike}
              inputMode="numeric"
              onChange={(e) => {
                const n = Number(e.target.value.replace(/[^0-9]/g, ''))
                if (Number.isFinite(n)) updateLeg(leg.id, { strike: n })
              }}
              onBlur={() => setStrike(leg.strike)}
            />
            <button
              type="button"
              onClick={() => setStrike(nextStrike(data.strikes, leg.strike, 1, data.strikeStep))}
              className="press w-5 bg-slate-50 text-slate-500 hover:bg-slate-100"
            >
              +
            </button>
          </div>
        </div>
      )}

      {/* Type */}
      {leg.optionType === 'FUT' ? (
        <span className="rounded bg-slate-100 py-1 text-center text-[10px] font-bold text-slate-500">FUT</span>
      ) : (
        <select
          value={leg.optionType}
          onChange={(e) => setType(e.target.value as OptType)}
          className="rounded border border-slate-200 bg-white px-1 py-1 text-[11px] font-semibold text-slate-700 outline-none focus:border-primary-400"
        >
          <option value="CE">CE</option>
          <option value="PE">PE</option>
        </select>
      )}

      {/* Lots / Qty */}
      {unit === 'lots' ? (
        <Stepper
          value={leg.lots}
          min={1}
          step={1}
          width="w-8"
          ariaLabel="lots"
          onChange={(v) => updateLeg(leg.id, { lots: Math.max(1, Math.round(v)) })}
        />
      ) : (
        <Stepper
          value={leg.lots * lot}
          min={lot}
          step={lot}
          width="w-12"
          ariaLabel="quantity"
          onChange={(v) => updateLeg(leg.id, { lots: Math.max(1, Math.round(v / lot)) })}
        />
      )}

      {/* Price */}
      <Stepper
        value={leg.price}
        min={0}
        step={0.05}
        width="w-12"
        format={(v) => v.toFixed(2)}
        ariaLabel="price"
        onChange={(v) => updateLeg(leg.id, { price: Math.max(0, Number(v.toFixed(2))) })}
      />

      {/* Detail (≡) — IV override */}
      <div className="relative flex justify-center">
        <button
          type="button"
          onClick={() => setShowDetail((s) => !s)}
          className="press flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          title="Leg details"
        >
          <GripVertical size={13} />
        </button>
        {showDetail && (
          <div className="absolute right-0 top-6 z-40 w-52 rounded-lg border border-slate-200 bg-white p-3 shadow-xl shadow-slate-900/10">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Leg details</div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-xs text-slate-600">
                IV override <InfoTip text="Override the implied volatility used for this leg's greeks & target-date value." />
              </span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  value={leg.iv ?? ''}
                  placeholder="—"
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    updateLeg(leg.id, { iv: Number.isFinite(n) && n > 0 ? n : null })
                  }}
                  className="w-16 rounded border border-slate-200 px-1.5 py-1 text-right text-xs tabular-nums outline-none focus:border-primary-400"
                />
                <span className="text-[11px] text-slate-400">%</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowDetail(false)}
              className="mt-2 w-full rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-50"
            >
              Close
            </button>
          </div>
        )}
      </div>

      {/* Delete */}
      <button
        type="button"
        onClick={() => removeLeg(leg.id)}
        className="press flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-500"
        title="Delete leg"
      >
        <Trash2 size={13} />
      </button>
    </div>
  )
}

function SpreadAdjust({ data, state }: { data: ChainData; state: StrategyState }) {
  const { applyShift, applyWidth, applyHedge } = state
  const step = data.strikeStep
  const q = data.quoteAt
  const control = (
    label: string,
    tip: string,
    onStep: (dir: 1 | -1) => void,
  ) => (
    <div className="flex items-center gap-1.5">
      <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
        {label} <InfoTip text={tip} />
      </span>
      <div className="inline-flex overflow-hidden rounded-md border border-slate-200">
        <button className="press w-6 bg-slate-50 text-slate-500 hover:bg-slate-100" onClick={() => onStep(-1)}>−</button>
        <button className="press w-6 border-l border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100" onClick={() => onStep(1)}>+</button>
      </div>
    </div>
  )
  return (
    <div className="mt-2 flex flex-wrap items-center gap-4 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2">
      {control('Shift', 'Move the entire spread up/down, preserving leg distances.', (d) => applyShift(d, step, q))}
      {control('Width', 'Widen or narrow the distance between strikes symmetrically.', (d) => applyWidth(d, step, q))}
      {control('Hedge', 'Move only the protective/far leg independently.', (d) => applyHedge(d, step, q))}
    </div>
  )
}
