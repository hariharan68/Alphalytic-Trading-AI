// Option Chain overlay (README §3) — opened via Add/Edit. Replaces the left
// builder pane; the right analytics stay dimmed behind it. Strikes / Straddles /
// Strangles / Futures sub-tabs, an LTP/OI/Greeks data toggle, hover B/S pills
// that add a leg in one click, and a sticky footer that commits. Selections and
// builder legs stay in sync both ways (a leg already in the strategy shows its
// B/S pill active).

import { useMemo, useState } from 'react'
import { ChevronRight, Settings, X } from 'lucide-react'
import { cn, fmtExpiry } from '../../lib/format'
import { bsGreeks, type Leg, type OptType, type Side } from '../../lib/strategy'
import { callPutColors, usePreferences } from '../../lib/usePreferences'
import type { ChainData, StrikeQuote } from './useChainData'
import { newLegId } from './useStrategyState'
import { Segmented } from './ui'

type ChainMode = 'strikes' | 'straddles' | 'strangles' | 'futures'
type DataView = 'ltp' | 'oi' | 'greeks'

function fmtOi(v: number | null): string {
  if (v == null) return '—'
  if (v >= 1e7) return `${(v / 1e7).toFixed(2)}Cr`
  if (v >= 1e5) return `${(v / 1e5).toFixed(2)}L`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(Math.round(v))
}

export function OptionChainOverlay({
  data,
  legs,
  onAddLeg,
  onClose,
  symbol,
}: {
  data: ChainData
  legs: Leg[]
  onAddLeg: (leg: Leg) => void
  onClose: () => void
  symbol: string
}) {
  const [mode, setMode] = useState<ChainMode>('strikes')
  const [view, setView] = useState<DataView>('ltp')
  const [collapsed, setCollapsed] = useState(false)
  const [pendingMode, setPendingMode] = useState<ChainMode | null>(null)

  const selectedCount = legs.filter((l) => l.active).length

  const requestMode = (next: ChainMode) => {
    if (next === mode) return
    if (legs.length > 0 && next !== 'strikes') setPendingMode(next)
    else setMode(next)
  }

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal>
      {/* Dim behind (right analytics remain visible) */}
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />

      {/* Overlay panel */}
      <div
        className={cn(
          'relative flex h-full flex-col bg-white shadow-2xl transition-all',
          collapsed ? 'w-14' : 'w-full max-w-2xl',
        )}
      >
        {/* Collapse pill */}
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="absolute -right-3 top-20 z-10 flex h-8 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-500 shadow hover:text-primary-600"
        >
          {collapsed ? <ChevronRight size={14} /> : <>Show Editor <ChevronRight size={14} className="rotate-180" /></>}
        </button>

        {!collapsed && (
          <>
            {/* Header */}
            <div className="border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <div className="flex flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
                  <span className="text-sm font-bold text-slate-800">{symbol}</span>
                  <span className="text-sm font-semibold tabular-nums text-slate-600">
                    {data.spot ? data.spot.toFixed(2) : '—'}
                  </span>
                </div>
                <button className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" title="Chain settings">
                  <Settings size={16} />
                </button>
                <button onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100">
                  <X size={18} />
                </button>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2">
                <div className="flex gap-3 text-xs font-semibold">
                  {(['straddles', 'strangles', 'strikes', 'futures'] as ChainMode[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => requestMode(m)}
                      className={cn(
                        'relative pb-1 capitalize transition-colors',
                        mode === m ? 'text-primary-600' : 'text-slate-400 hover:text-slate-600',
                      )}
                    >
                      {m}
                      {mode === m && <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary-600" />}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                    {fmtExpiry(data.expiries[0] ?? null).replace(/ \(.*\)$/, '')}
                  </span>
                  {mode !== 'futures' && (
                    <Segmented
                      size="sm"
                      value={view}
                      onChange={(v) => setView(v)}
                      options={[
                        { label: 'LTP', value: 'ltp' },
                        { label: 'OI', value: 'oi' },
                        { label: 'Greeks', value: 'greeks' },
                      ]}
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto">
              {mode === 'futures' ? (
                <FuturesView data={data} onAddLeg={onAddLeg} symbol={symbol} />
              ) : mode === 'straddles' || mode === 'strangles' ? (
                <StraddleView data={data} onAddLeg={onAddLeg} strangle={mode === 'strangles'} />
              ) : (
                <StrikesView data={data} legs={legs} view={view} onAddLeg={onAddLeg} />
              )}
            </div>

            {/* Sticky footer */}
            <div className="flex items-center justify-between border-t border-slate-200 bg-white px-4 py-3">
              <span className="text-xs font-semibold text-slate-500">{selectedCount} leg(s) selected</span>
              <div className="flex gap-2">
                <button
                  onClick={onClose}
                  className="press rounded-lg border border-slate-300 px-4 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Clear All
                </button>
                <button
                  onClick={onClose}
                  className="press rounded-lg bg-primary-600 px-6 py-1.5 text-xs font-bold text-white hover:bg-primary-700"
                >
                  Done
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Mode-change confirmation */}
      {pendingMode && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-slate-900/40">
          <div className="w-80 rounded-xl bg-white p-5 shadow-2xl">
            <p className="text-sm text-slate-700">
              You are changing strategy type from <b className="capitalize">{mode}</b> to{' '}
              <b className="capitalize">{pendingMode}</b>. Incompatible selections may be cleared.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setPendingMode(null)}
                className="rounded-lg border border-slate-300 px-4 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setMode(pendingMode)
                  setPendingMode(null)
                }}
                className="rounded-lg bg-primary-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-primary-700"
              >
                Proceed
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Strikes view ───────────────────────────────────────────────────
function StrikesView({
  data,
  legs,
  view,
  onAddLeg,
}: {
  data: ChainData
  legs: Leg[]
  view: DataView
  onAddLeg: (leg: Leg) => void
}) {
  const { call: green, put: red } = callPutColors(usePreferences().callPutScheme)

  // Window ±12 strikes around ATM.
  const rows = useMemo(() => {
    const all = data.strikeQuotes
    const atmIdx = all.findIndex((q) => q.strike === data.atmStrike)
    const center = atmIdx >= 0 ? atmIdx : Math.floor(all.length / 2)
    return all.slice(Math.max(0, center - 12), center + 13)
  }, [data.strikeQuotes, data.atmStrike])

  const maxCallOi = Math.max(1, ...rows.map((r) => r.ceOi ?? 0))
  const maxPutOi = Math.max(1, ...rows.map((r) => r.peOi ?? 0))

  const has = (strike: number, type: OptType, side: Side) =>
    legs.some((l) => l.active && l.strike === strike && l.optionType === type && l.side === side)

  const add = (q: StrikeQuote, type: OptType, side: Side) => {
    const price = type === 'CE' ? q.ceLtp : q.peLtp
    onAddLeg({
      id: newLegId(),
      active: true,
      side,
      optionType: type,
      strike: q.strike,
      expiry: data.expiries[0] ?? '',
      lots: 1,
      price: Math.max(0, price ?? 0),
      iv: q.iv ?? (data.atmIv || null),
    })
  }

  const greekLabel = (q: StrikeQuote, type: 'CE' | 'PE') => {
    const g = bsGreeks(type, data.spot, q.strike, q.iv, data.tYears, data.riskFree)
    return g.delta.toFixed(2)
  }

  return (
    <table className="w-full border-collapse text-xs">
      <thead className="sticky top-0 bg-white">
        <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wide text-slate-400">
          <th className="py-2 text-left">Delta</th>
          <th className="py-2 text-right">Call {view === 'oi' ? 'OI' : view === 'greeks' ? 'θ' : 'LTP'}</th>
          <th className="py-2 text-center">Strike</th>
          <th className="py-2 text-center">IV</th>
          <th className="py-2 text-left">Put {view === 'oi' ? 'OI' : view === 'greeks' ? 'θ' : 'LTP'}</th>
          <th className="py-2 text-right">Delta</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((q) => {
          const isAtm = q.strike === data.atmStrike
          return (
            <tr key={q.strike} className={cn('group border-b border-slate-50', isAtm && 'bg-amber-50/60')}>
              {/* Call delta */}
              <td className="py-1.5 text-left tabular-nums text-slate-400">
                {q.iv != null ? greekLabel(q, 'CE') : '—'}
              </td>

              {/* Call value + OI bar + hover pills */}
              <td className="relative py-1.5 text-right">
                <div className="flex items-center justify-end gap-1">
                  <span className="hidden gap-1 group-hover:flex">
                    <Pill label="B" active={has(q.strike, 'CE', 'B')} onClick={() => add(q, 'CE', 'B')} />
                    <Pill label="S" active={has(q.strike, 'CE', 'S')} onClick={() => add(q, 'CE', 'S')} sell />
                  </span>
                  <CallCell q={q} view={view} maxOi={maxCallOi} color={green} greek={greekLabel(q, 'CE')} />
                </div>
              </td>

              {/* Strike */}
              <td className="py-1.5 text-center font-bold tabular-nums text-slate-800">{q.strike}</td>

              {/* IV */}
              <td className="py-1.5 text-center tabular-nums text-slate-500">
                {q.iv != null ? q.iv.toFixed(1) : '—'}
              </td>

              {/* Put value + OI bar + hover pills */}
              <td className="relative py-1.5 text-left">
                <div className="flex items-center gap-1">
                  <PutCell q={q} view={view} maxOi={maxPutOi} color={red} greek={greekLabel(q, 'PE')} />
                  <span className="hidden gap-1 group-hover:flex">
                    <Pill label="B" active={has(q.strike, 'PE', 'B')} onClick={() => add(q, 'PE', 'B')} />
                    <Pill label="S" active={has(q.strike, 'PE', 'S')} onClick={() => add(q, 'PE', 'S')} sell />
                  </span>
                </div>
              </td>

              {/* Put delta */}
              <td className="py-1.5 text-right tabular-nums text-slate-400">
                {q.iv != null ? bsGreeks('PE', data.spot, q.strike, q.iv, data.tYears, data.riskFree).delta.toFixed(2) : '—'}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function CallCell({ q, view, maxOi, color, greek }: { q: StrikeQuote; view: DataView; maxOi: number; color: string; greek: string }) {
  if (view === 'greeks') return <span className="tabular-nums text-slate-600">{q.iv != null ? greek : '—'}</span>
  if (view === 'oi') {
    const pct = ((q.ceOi ?? 0) / maxOi) * 100
    return (
      <span className="relative inline-flex w-24 justify-end tabular-nums text-slate-700">
        <span className="absolute right-0 top-1/2 h-3 -translate-y-1/2 rounded-l" style={{ width: `${pct}%`, background: `${color}33` }} />
        <span className="relative z-10 pr-0.5">{fmtOi(q.ceOi)}</span>
      </span>
    )
  }
  return <span className="font-semibold tabular-nums" style={{ color }}>{q.ceLtp != null ? q.ceLtp.toFixed(2) : '—'}</span>
}

function PutCell({ q, view, maxOi, color, greek }: { q: StrikeQuote; view: DataView; maxOi: number; color: string; greek: string }) {
  if (view === 'greeks') return <span className="tabular-nums text-slate-600">{q.iv != null ? greek : '—'}</span>
  if (view === 'oi') {
    const pct = ((q.peOi ?? 0) / maxOi) * 100
    return (
      <span className="relative inline-flex w-24 tabular-nums text-slate-700">
        <span className="absolute left-0 top-1/2 h-3 -translate-y-1/2 rounded-r" style={{ width: `${pct}%`, background: `${color}33` }} />
        <span className="relative z-10 pl-0.5">{fmtOi(q.peOi)}</span>
      </span>
    )
  }
  return <span className="font-semibold tabular-nums" style={{ color }}>{q.peLtp != null ? q.peLtp.toFixed(2) : '—'}</span>
}

function Pill({ label, active, onClick, sell }: { label: string; active: boolean; onClick: () => void; sell?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex h-5 w-5 items-center justify-center rounded text-[11px] font-bold',
        active
          ? sell
            ? 'bg-orange-500 text-white'
            : 'bg-primary-600 text-white'
          : sell
            ? 'border border-orange-300 text-orange-500 hover:bg-orange-50'
            : 'border border-primary-300 text-primary-600 hover:bg-primary-50',
      )}
    >
      {label}
    </button>
  )
}

// ── Straddle / Strangle view ───────────────────────────────────────
function StraddleView({
  data,
  onAddLeg,
  strangle,
}: {
  data: ChainData
  onAddLeg: (leg: Leg) => void
  strangle: boolean
}) {
  const rows = useMemo(() => {
    const all = data.strikeQuotes
    const atmIdx = all.findIndex((q) => q.strike === data.atmStrike)
    const center = atmIdx >= 0 ? atmIdx : Math.floor(all.length / 2)
    return all.slice(Math.max(0, center - 8), center + 9)
  }, [data.strikeQuotes, data.atmStrike])

  const step = data.strikeStep
  const combo = (q: StrikeQuote, side: Side) => {
    // Straddle = CE+PE at same strike; strangle = OTM CE + OTM PE one step out.
    const ceStrike = q.strike + (strangle ? step : 0)
    const peStrike = q.strike - (strangle ? step : 0)
    const ce = data.quoteAt(ceStrike, 'CE')
    const pe = data.quoteAt(peStrike, 'PE')
    onAddLeg({ id: newLegId(), active: true, side, optionType: 'CE', strike: ceStrike, expiry: data.expiries[0] ?? '', lots: 1, price: Math.max(0, ce.price), iv: ce.iv })
    onAddLeg({ id: newLegId(), active: true, side, optionType: 'PE', strike: peStrike, expiry: data.expiries[0] ?? '', lots: 1, price: Math.max(0, pe.price), iv: pe.iv })
  }

  return (
    <table className="w-full border-collapse text-xs">
      <thead className="sticky top-0 bg-white">
        <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wide text-slate-400">
          <th className="py-2 text-left">Strike</th>
          <th className="py-2 text-right">Combined Premium</th>
          <th className="py-2 text-right">Action</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((q) => {
          const prem = (q.ceLtp ?? 0) + (q.peLtp ?? 0)
          return (
            <tr key={q.strike} className={cn('border-b border-slate-50', q.strike === data.atmStrike && 'bg-amber-50/60')}>
              <td className="py-2 text-left font-bold tabular-nums text-slate-800">{q.strike}</td>
              <td className="py-2 text-right tabular-nums text-slate-700">{prem > 0 ? prem.toFixed(2) : '—'}</td>
              <td className="py-2 text-right">
                <span className="inline-flex gap-1.5">
                  <button onClick={() => combo(q, 'B')} className="rounded border border-primary-300 px-2 py-0.5 text-[11px] font-bold text-primary-600 hover:bg-primary-50">
                    Buy
                  </button>
                  <button onClick={() => combo(q, 'S')} className="rounded border border-orange-300 px-2 py-0.5 text-[11px] font-bold text-orange-500 hover:bg-orange-50">
                    Sell
                  </button>
                </span>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// ── Futures view ───────────────────────────────────────────────────
function FuturesView({ data, onAddLeg, symbol }: { data: ChainData; onAddLeg: (leg: Leg) => void; symbol: string }) {
  const price = data.futures ?? data.spot
  const expiries = data.expiries.length ? data.expiries : ['']
  // Sample the clock once (impure) so render stays pure across re-renders.
  const [nowMs] = useState(() => Date.now())
  const addFut = (side: Side, synthetic: boolean, expiry: string) => {
    if (synthetic) {
      // Synthetic future = long/short CE + opposite PE at ATM (put-call parity).
      const atm = data.atmStrike
      const ce = data.quoteAt(atm, 'CE')
      const pe = data.quoteAt(atm, 'PE')
      onAddLeg({ id: newLegId(), active: true, side, optionType: 'CE', strike: atm, expiry, lots: 1, price: Math.max(0, ce.price), iv: ce.iv })
      onAddLeg({ id: newLegId(), active: true, side: side === 'B' ? 'S' : 'B', optionType: 'PE', strike: atm, expiry, lots: 1, price: Math.max(0, pe.price), iv: pe.iv })
    } else {
      onAddLeg({ id: newLegId(), active: true, side, optionType: 'FUT', strike: 0, expiry, lots: 1, price: Math.max(0, price), iv: null })
    }
  }
  return (
    <div className="p-4">
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wide text-slate-400">
            <th className="py-2 text-left">Expiry</th>
            <th className="py-2 text-center">B/S</th>
            <th className="py-2 text-right">Price</th>
          </tr>
        </thead>
        <tbody>
          {expiries.map((ex, i) => {
            const dte = ex ? Math.max(0, Math.round((new Date(`${ex}T15:30:00+05:30`).getTime() - nowMs) / 86_400_000)) : 0
            return (
              <tr key={ex || i} className="border-b border-slate-50">
                <td className="py-2 text-left text-slate-700">
                  {fmtExpiry(ex).replace(/ \(.*\)$/, '')} <span className="text-slate-400">({dte} Days)</span>
                </td>
                <td className="py-2 text-center">
                  <span className="inline-flex gap-1.5">
                    <button onClick={() => addFut('B', false, ex)} className="rounded bg-primary-600 px-2 py-0.5 text-[11px] font-bold text-white">B</button>
                    <button onClick={() => addFut('S', false, ex)} className="rounded bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-white">S</button>
                  </span>
                </td>
                <td className="py-2 text-right font-semibold tabular-nums text-slate-800">{price ? price.toFixed(2) : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <div className="mt-5">
        <div className="mb-1 text-xs font-bold text-slate-600">Synthetic Futures <span className="text-slate-400">*</span></div>
        <p className="mb-2 text-[11px] text-slate-400">
          Built from ATM options (long CE + short PE ≈ long future) when you want a futures-like payoff on {symbol}.
        </p>
        <table className="w-full border-collapse text-xs">
          <tbody>
            {expiries.map((ex, i) => (
              <tr key={`syn-${ex || i}`} className="border-b border-slate-50">
                <td className="py-2 text-left text-slate-700">
                  {fmtExpiry(ex).replace(/ \(.*\)$/, '')} <span className="rounded bg-slate-100 px-1 text-[9px] font-bold text-slate-500">SYN*</span>
                </td>
                <td className="py-2 text-center">
                  <span className="inline-flex gap-1.5">
                    <button onClick={() => addFut('B', true, ex)} className="rounded bg-primary-600 px-2 py-0.5 text-[11px] font-bold text-white">B</button>
                    <button onClick={() => addFut('S', true, ex)} className="rounded bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-white">S</button>
                  </span>
                </td>
                <td className="py-2 text-right font-semibold tabular-nums text-slate-800">{price ? price.toFixed(2) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
