// Right analytics pane (README §4). Top metrics strip + Funds/Margins, a tabbed
// analytics card (Payoff Graph / P&L Table / Greeks / Strategy Chart) with the
// shared Target-price & Target-date simulation controls, and the persistent
// lower panels. All values recompute from the live legs + target simulation.

import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { cn } from '../../lib/format'
import {
  buildPayoffCurve,
  estimateMargin,
  fmtMoney,
  payoffAtTarget,
  standardDeviations,
  type Leg,
  type StrategyContext,
  type StrategyMetrics,
} from '../../lib/strategy'
import { Panel } from '../../components/ui/Panel'
import { PayoffChart } from '../../components/strategy-builder/PayoffChart'
import type { ChainData } from './useChainData'
import { InfoTip, Segmented, Toggle } from './ui'
import { GreeksTable, PayoffTable, PnlTable } from './analyticsTables'
import { CondensedGreeks, StrikewiseIVs, TargetFuturesAndSD } from './LowerPanels'

type Tab = 'payoff' | 'pnl' | 'greeks' | 'chart'

/** "Fri, 24 Jul 3:30 PM" style label for a date `offsetDays` from today. */
function dayLabel(offsetDays: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  d.setHours(15, 30, 0, 0)
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(d)
}

export function RightPane({
  data,
  legs,
  ctx,
  metrics,
  updateLeg,
}: {
  data: ChainData
  legs: Leg[]
  ctx: StrategyContext
  metrics: StrategyMetrics
  updateLeg: (id: string, patch: Partial<Leg>) => void
}) {
  const [tab, setTab] = useState<Tab>('payoff')
  const [payoffSub, setPayoffSub] = useState<'graph' | 'table'>('graph')
  const [targetPrice, setTargetPrice] = useState(ctx.spot)
  const [targetOffset, setTargetOffset] = useState(0)
  const [showOi, setShowOi] = useState(true)
  const [beMode, setBeMode] = useState<'target' | 'expiry'>('expiry')
  const [rrInvert, setRrInvert] = useState(false)
  const [addBooked, setAddBooked] = useState(false)

  const totalDte = Math.max(1, Math.round(ctx.tYears * 365))
  const targetT = Math.max(0, ctx.tYears * (1 - targetOffset / totalDte))

  const curve = useMemo(
    () => buildPayoffCurve(legs, ctx, { targetT, points: 161, spread: 0.16 }),
    [legs, ctx, targetT],
  )
  const sdBands = useMemo(() => standardDeviations(ctx.spot, ctx.atmIv, ctx.tYears), [ctx])
  const oiOverlay = useMemo(
    () => data.strikeQuotes.map((q) => ({ strike: q.strike, callOi: q.ceOi, putOi: q.peOi })),
    [data.strikeQuotes],
  )

  const projected = useMemo(() => payoffAtTarget(legs, targetPrice, targetT, ctx), [legs, targetPrice, targetT, ctx])
  const projBase = Math.abs(metrics.netPremium) || (Number.isFinite(metrics.maxLoss) ? Math.abs(metrics.maxLoss) : 1) || 1
  const projPct = (projected / projBase) * 100

  const margins = useMemo(() => estimateMargin(legs, ctx, metrics.maxLoss), [legs, ctx, metrics.maxLoss])
  const targetDateLabel = dayLabel(targetOffset)
  const expiryLabel = data.expiries[0] ? dayLabel(totalDte) : '—'

  return (
    <div className="flex flex-col gap-3">
      {/* Top metrics strip */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1.6fr_1fr]">
        <MetricsCard
          metrics={metrics}
          spot={ctx.spot}
          beMode={beMode}
          setBeMode={setBeMode}
          rrInvert={rrInvert}
          setRrInvert={setRrInvert}
        />
        <FundsCard funds={margins.funds} margin={margins.margin} />
      </div>

      {/* Tabbed analytics */}
      <Panel className="p-4">
        <div className="mb-3 flex items-center justify-between border-b border-slate-200">
          <div className="flex gap-4">
            {(
              [
                ['payoff', 'Payoff Graph'],
                ['pnl', 'P&L Table'],
                ['greeks', 'Greeks'],
                ['chart', 'Strategy Chart'],
              ] as [Tab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={cn(
                  'relative -mb-px pb-2 text-xs font-semibold transition-colors',
                  tab === key ? 'text-primary-600' : 'text-slate-400 hover:text-slate-600',
                )}
              >
                {label}
                {tab === key && <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary-600" />}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1 pb-2 text-[11px] text-slate-500">
            <Toggle size="sm" checked={addBooked} onChange={setAddBooked} label="Add Booked P&L" />
            <InfoTip text="Overlay the P&L of already-executed positions onto this simulation. Requires a connected broker with open positions." />
          </label>
        </div>

        {tab === 'payoff' && (
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <Segmented
                size="sm"
                value={payoffSub}
                onChange={setPayoffSub}
                options={[
                  { label: 'Payoff Graph', value: 'graph' },
                  { label: 'Payoff Table', value: 'table' },
                ]}
              />
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                <LegendSwatch color="#ef4444" label={`Call OI`} />
                <LegendSwatch color="#22c55e" label={`Put OI`} />
                <LegendSwatch color="#16a34a" label="On Expiry" line />
                <LegendSwatch color="#3b82f6" label="On Target Date" line />
                <Toggle size="sm" checked={showOi} onChange={setShowOi} label="Open Interest" />
              </div>
            </div>

            {payoffSub === 'graph' ? (
              <>
                <PayoffChart
                  prices={curve.prices}
                  expiry={curve.expiry}
                  target={curve.target}
                  currentPrice={ctx.spot}
                  breakevens={metrics.breakevens}
                  sdBands={sdBands}
                  oi={oiOverlay}
                  targetPrice={targetPrice}
                  showOi={showOi}
                />
                <div className="mt-2 text-center text-sm font-bold">
                  <span className={projected >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                    Projected {projected >= 0 ? 'profit' : 'loss'}: {fmtMoney(Math.abs(projected))} ({projPct >= 0 ? '+' : ''}
                    {projPct.toFixed(1)}%)
                  </span>
                </div>
              </>
            ) : (
              <PayoffTable
                legs={legs}
                ctx={ctx}
                targetT={targetT}
                step={data.strikeStep}
                targetDateLabel={targetDateLabel.split(',')[1]?.trim() ?? targetDateLabel}
                expiryDateLabel={expiryLabel.split(',')[1]?.trim() ?? expiryLabel}
              />
            )}

            <TargetControls
              spot={ctx.spot}
              targetPrice={targetPrice}
              setTargetPrice={setTargetPrice}
              targetOffset={targetOffset}
              setTargetOffset={setTargetOffset}
              totalDte={totalDte}
              targetDateLabel={targetDateLabel}
            />
          </div>
        )}

        {tab === 'pnl' && (
          <div>
            <PnlTable legs={legs} ctx={ctx} targetPrice={targetPrice} targetT={targetT} />
            <TargetControls
              spot={ctx.spot}
              targetPrice={targetPrice}
              setTargetPrice={setTargetPrice}
              targetOffset={targetOffset}
              setTargetOffset={setTargetOffset}
              totalDte={totalDte}
              targetDateLabel={targetDateLabel}
            />
          </div>
        )}

        {tab === 'greeks' && (
          <div>
            <GreeksTable legs={legs} ctx={ctx} />
            <TargetControls
              spot={ctx.spot}
              targetPrice={targetPrice}
              setTargetPrice={setTargetPrice}
              targetOffset={targetOffset}
              setTargetOffset={setTargetOffset}
              totalDte={totalDte}
              targetDateLabel={targetDateLabel}
            />
          </div>
        )}

        {tab === 'chart' && <StrategyChartTab />}
      </Panel>

      {/* Persistent lower panels */}
      <StrikewiseIVs data={data} legs={legs} updateLeg={updateLeg} />
      <CondensedGreeks legs={legs} ctx={ctx} />
      <TargetFuturesAndSD data={data} ctx={ctx} targetPrice={targetPrice} targetT={targetT} />
    </div>
  )
}

// ── Metrics card ───────────────────────────────────────────────────
function MetricsCard({
  metrics,
  spot,
  beMode,
  setBeMode,
  rrInvert,
  setRrInvert,
}: {
  metrics: StrategyMetrics
  spot: number
  beMode: 'target' | 'expiry'
  setBeMode: (m: 'target' | 'expiry') => void
  rrInvert: boolean
  setRrInvert: (v: boolean) => void
}) {
  const rr = metrics.rewardRisk
  const rrText = rr == null ? '—' : rrInvert ? `${(1 / rr).toFixed(2)} : 1` : `1 : ${rr.toFixed(2)}`
  const beText = metrics.breakevens.length
    ? metrics.breakevens.map((b) => Math.round(b).toLocaleString('en-IN')).join(' / ')
    : '—'
  const beDist = metrics.breakevens.length
    ? metrics.breakevens.map((b) => `${(((b - spot) / spot) * 100).toFixed(1)}%`).join(' / ')
    : ''

  return (
    <Panel className="p-4">
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Metric
          label="Max Profit"
          value={fmtMoney(metrics.maxProfit)}
          sub={metrics.maxProfitPct != null && Number.isFinite(metrics.maxProfit) ? `+${metrics.maxProfitPct.toFixed(0)}%` : undefined}
          tone={metrics.maxProfit > 0 ? 'pos' : 'neutral'}
        />
        <Metric
          label="Max Loss"
          value={metrics.maxLoss === -Infinity ? 'Unlimited' : fmtMoney(metrics.maxLoss)}
          sub={metrics.maxLossPct != null && Number.isFinite(metrics.maxLoss) ? `${metrics.maxLossPct.toFixed(0)}%` : undefined}
          tone="neg"
        />
        <Metric
          label="Reward / Risk"
          value={rrText}
          action={
            <button onClick={() => setRrInvert(!rrInvert)} className="rounded border border-slate-200 px-1 text-[9px] font-bold text-slate-400 hover:text-slate-600" title="Invert ratio">
              1/x
            </button>
          }
        />
        <Metric label="POP" value={`${metrics.pop.toFixed(1)}%`} tip="Probability of Profit — the modelled chance of finishing profitable at expiry under current implied volatility." />

        <div className="col-span-2">
          <div className="mb-1 flex items-center gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Breakeven</span>
            <Segmented
              size="sm"
              value={beMode}
              onChange={setBeMode}
              options={[
                { label: 'Target', value: 'target' },
                { label: 'Expiry', value: 'expiry' },
              ]}
            />
          </div>
          <div className="text-sm font-bold tabular-nums text-slate-800">
            {beText}
            {beDist && <span className="ml-2 text-[11px] font-medium text-slate-400">{beDist}</span>}
          </div>
        </div>
        <Metric label="Time Value" value={fmtMoney(metrics.timeValue, { sign: true })} tip="Extrinsic (time) value of the position = current option value − intrinsic value." />
        <Metric label="Intrinsic Value" value={fmtMoney(metrics.intrinsicValue, { sign: true })} tip="In-the-money value the position would have if it expired right now." />
      </div>
    </Panel>
  )
}

function Metric({
  label,
  value,
  sub,
  tone = 'neutral',
  tip,
  action,
}: {
  label: string
  value: string
  sub?: string
  tone?: 'pos' | 'neg' | 'neutral'
  tip?: string
  action?: ReactNode
}) {
  const color = tone === 'pos' ? 'text-emerald-600' : tone === 'neg' ? 'text-rose-600' : 'text-slate-800'
  return (
    <div>
      <div className="mb-0.5 flex items-center gap-1">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</span>
        {tip && <InfoTip text={tip} />}
        {action}
      </div>
      <div className={cn('text-sm font-bold tabular-nums', color)}>
        {value}
        {sub && <span className="ml-1 text-[11px] font-semibold">{sub}</span>}
      </div>
    </div>
  )
}

// ── Funds & Margins card ───────────────────────────────────────────
function FundsCard({ funds, margin }: { funds: number; margin: number }) {
  return (
    <Panel className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="text-xs font-bold text-slate-700">Funds &amp; Margins</h4>
        <InfoTip text="Estimated capital to deploy this strategy. Margin figures are indicative (SPAN+Exposure varies by broker)." />
      </div>
      <Row label="Funds Needed" value={fmtMoney(funds)} />
      <Row label="Margin Needed" value={fmtMoney(margin)} tip="Approximate span+exposure margin blocked for short legs, netted for hedges." />
      <Row label="Margin Available" value="—" tip="Connect a broker with an active session to see live available margin." />
    </Panel>
  )
}

function Row({ label, value, tip }: { label: string; value: string; tip?: string }) {
  return (
    <div className="flex items-center justify-between border-b border-slate-50 py-2 last:border-0">
      <span className="flex items-center gap-1 text-xs text-slate-500">
        {label}
        {tip && <InfoTip text={tip} />}
      </span>
      <span className="text-sm font-bold tabular-nums text-slate-800">{value}</span>
    </div>
  )
}

// ── Target simulation controls ─────────────────────────────────────
function TargetControls({
  spot,
  targetPrice,
  setTargetPrice,
  targetOffset,
  setTargetOffset,
  totalDte,
  targetDateLabel,
}: {
  spot: number
  targetPrice: number
  setTargetPrice: (v: number) => void
  targetOffset: number
  setTargetOffset: (v: number) => void
  totalDte: number
  targetDateLabel: string
}) {
  const lo = Math.round(spot * 0.9)
  const hi = Math.round(spot * 1.1)
  const pct = ((targetPrice - spot) / spot) * 100
  return (
    <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
      {/* Target price */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-24 shrink-0 text-xs font-semibold text-slate-600">Target</span>
        <button onClick={() => setTargetPrice(spot)} className="flex items-center gap-1 text-[11px] font-semibold text-primary-600 hover:text-primary-700">
          <RefreshCw size={11} /> Reset
        </button>
        <input
          type="number"
          value={Math.round(targetPrice)}
          onChange={(e) => setTargetPrice(Number(e.target.value) || spot)}
          className="w-24 rounded border border-slate-200 px-2 py-1 text-right text-xs font-semibold tabular-nums outline-none focus:border-primary-400"
        />
        <span className={cn('w-14 text-xs font-semibold tabular-nums', pct >= 0 ? 'text-emerald-600' : 'text-rose-600')}>
          {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
        </span>
        <input
          type="range"
          min={lo}
          max={hi}
          step={Math.max(1, Math.round((hi - lo) / 200))}
          value={Math.min(hi, Math.max(lo, targetPrice))}
          onChange={(e) => setTargetPrice(Number(e.target.value))}
          className="min-w-[120px] flex-1 accent-primary-600"
        />
      </div>

      {/* Target date */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex w-24 shrink-0 items-center gap-1 text-xs font-semibold text-slate-600">
          Date <InfoTip text="Simulate the strategy value on a date between today and expiry — the ‘On Target Date’ line, without changing the expiry payoff." />
        </span>
        <button onClick={() => setTargetOffset(0)} className="text-[11px] font-semibold text-primary-600 hover:text-primary-700">Reset</button>
        <span className="text-[11px] text-slate-500">{totalDte - targetOffset}d to expiry</span>
        <button onClick={() => setTargetOffset(Math.max(0, targetOffset - 1))} className="press h-6 w-6 rounded border border-slate-200 text-slate-500 hover:bg-slate-50">‹</button>
        <button onClick={() => setTargetOffset(Math.min(totalDte, targetOffset + 1))} className="press h-6 w-6 rounded border border-slate-200 text-slate-500 hover:bg-slate-50">›</button>
        <span className="text-[11px] font-medium text-slate-600">{targetDateLabel}</span>
        <input
          type="range"
          min={0}
          max={totalDte}
          value={targetOffset}
          onChange={(e) => setTargetOffset(Number(e.target.value))}
          className="min-w-[120px] flex-1 accent-primary-600"
        />
      </div>
    </div>
  )
}

function LegendSwatch({ color, label, line }: { color: string; label: string; line?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {line ? (
        <span className="inline-block h-0.5 w-4 rounded" style={{ background: color }} />
      ) : (
        <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color, opacity: 0.5 }} />
      )}
      {label}
    </span>
  )
}

// ── Strategy Chart tab ─────────────────────────────────────────────
function StrategyChartTab() {
  const [invert, setInvert] = useState(false)
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-4 text-[11px] text-slate-500">
          <LegendSwatch color="#3b82f6" label="Strategy Price" line />
          <LegendSwatch color="#f59e0b" label="NIFTY Future" line />
        </div>
        <Toggle size="sm" checked={invert} onChange={setInvert} label="Invert Price" />
      </div>
      <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 text-center">
        <p className="text-sm font-medium text-slate-500">Historical strategy pricing</p>
        <p className="mt-1 max-w-xs text-xs text-slate-400">
          The intraday strategy-price vs monthly-future time series builds up from live snapshots once the
          position is tracked through the session.
        </p>
      </div>
    </div>
  )
}
