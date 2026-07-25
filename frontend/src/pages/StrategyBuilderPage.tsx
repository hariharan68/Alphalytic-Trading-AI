// Strategy Builder — a full option-strategy construction & analytics workspace
// (see STRATEGY_BUILDER_README.md). Two independently scrolling panes: the left
// builder (legs, ready-made templates, actions) and the right analytics
// dashboard (metrics, payoff graph, P&L / Greeks tables, lower panels). All
// market data is live from the active broker provider via `useChainData`.

import { useMemo, useState } from 'react'
import { LineChart, Search, Settings2 } from 'lucide-react'
import { useInstrument } from '../lib/useInstrument'
import { useInstruments } from '../lib/useInstruments'
import { INSTRUMENTS } from '../api/endpoints'
import { cn, formatTimeIST } from '../lib/format'
import { computeMetrics, type Leg, type StrategyContext } from '../lib/strategy'
import { ErrorBanner } from '../components/ui/Page'
import { LiveClock } from '../components/ui/LiveClock'
import { Dropdown } from '../components/ui/Menu'
import { useChainData } from './strategy-builder/useChainData'
import { useStrategyState, scaledLegs } from './strategy-builder/useStrategyState'
import { LeftPane } from './strategy-builder/LeftPane'
import { RightPane } from './strategy-builder/RightPane'
import { OptionChainOverlay } from './strategy-builder/OptionChainOverlay'
import { Segmented, Toggle } from './strategy-builder/ui'

export function StrategyBuilderPage() {
  const [instrument, setInstrument] = useInstrument()
  const { catalog } = useInstruments()
  const data = useChainData(instrument)
  const state = useStrategyState()
  const [showChain, setShowChain] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  const instList = catalog.length ? catalog : INSTRUMENTS
  const instInfo = instList.find((x) => x.id === instrument)

  // One shared context + metrics computed on the multiplier-scaled legs.
  const sLegs = useMemo(() => scaledLegs(state.legs, state.multiplier), [state.legs, state.multiplier])
  const ctx: StrategyContext = useMemo(
    () => ({ spot: data.spot, lotSize: data.lotSize, tYears: data.tYears, riskFree: data.riskFree, atmIv: data.atmIv }),
    [data.spot, data.lotSize, data.tYears, data.riskFree, data.atmIv],
  )
  const metrics = useMemo(() => computeMetrics(sLegs, ctx), [sLegs, ctx])

  const changePct = data.changePct
  const changeColor = changePct > 0 ? 'text-emerald-600' : changePct < 0 ? 'text-rose-600' : 'text-slate-500'

  const addLeg = (leg: Leg) => state.addLegs([leg])

  return (
    <div className="flex flex-col gap-3">
      {/* Secondary control row */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm shadow-slate-900/[0.02]">
        {/* Instrument search / price */}
        <Dropdown
          align="left"
          trigger={({ toggle }) => (
            <button
              onClick={toggle}
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 hover:border-slate-300"
            >
              <Search size={14} className="text-slate-400" />
              <span className="text-sm font-bold text-slate-800">{instInfo?.short ?? 'NIFTY'}</span>
              <span className="text-sm font-semibold tabular-nums text-slate-700">
                {data.spot ? data.spot.toFixed(2) : '—'}
              </span>
              <span className={cn('text-xs font-semibold', changeColor)}>
                {changePct >= 0 ? '+' : ''}{changePct.toFixed(2)}%
              </span>
            </button>
          )}
        >
          {(close) => (
            <div className="w-52 py-1">
              {instList.map((it) => (
                <button
                  key={it.id}
                  onClick={() => {
                    setInstrument(it.id)
                    state.reset()
                    close()
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50',
                    it.id === instrument ? 'font-semibold text-primary-700' : 'text-slate-600',
                  )}
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-100 text-[10px] font-bold text-primary-700">
                    {it.badge}
                  </span>
                  {it.label}
                </button>
              ))}
            </div>
          )}
        </Dropdown>

        {/* Underlying chart popup */}
        <Dropdown
          align="left"
          trigger={({ toggle }) => (
            <button onClick={toggle} className="rounded-lg border border-slate-200 p-2 text-slate-400 hover:bg-slate-50 hover:text-slate-600" title="Underlying chart">
              <LineChart size={15} />
            </button>
          )}
        >
          {() => (
            <div className="w-64 p-3">
              <div className="mb-1 text-xs font-bold text-slate-700">{instInfo?.short} · quick view</div>
              <div className="flex items-baseline gap-2">
                <span className="text-lg font-bold tabular-nums text-slate-900">{data.spot ? data.spot.toFixed(2) : '—'}</span>
                <span className={cn('text-xs font-semibold', changeColor)}>{changePct >= 0 ? '+' : ''}{changePct.toFixed(2)}%</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-slate-500">
                <div>Future <span className="font-semibold text-slate-700">{data.futures?.toFixed(2) ?? '—'}</span></div>
                <div>VIX <span className="font-semibold text-slate-700">{data.vix?.toFixed(2) ?? '—'}</span></div>
                <div>ATM <span className="font-semibold text-slate-700">{data.atmStrike || '—'}</span></div>
                <div>PCR <span className="font-semibold text-slate-700">{data.pcr?.toFixed(2) ?? '—'}</span></div>
              </div>
            </div>
          )}
        </Dropdown>

        <span className="rounded-full border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-500">Info</span>

        {/* Settings */}
        <div className="relative">
          <button
            onClick={() => setShowSettings((s) => !s)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            <Settings2 size={14} /> Settings
          </button>
          {showSettings && (
            <div className="absolute left-0 top-10 z-40 w-64 rounded-xl border border-slate-200 bg-white p-4 shadow-xl shadow-slate-900/10">
              <div className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Builder Settings</div>
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs text-slate-600">Units</span>
                <Segmented
                  size="sm"
                  value={state.unit}
                  onChange={state.setUnit}
                  options={[
                    { label: 'Lots', value: 'lots' },
                    { label: 'Qty', value: 'qty' },
                  ]}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-600">Show Manual P/L</span>
                <Toggle checked={state.showManualPl} onChange={state.setShowManualPl} />
              </div>
            </div>
          )}
        </div>

        <div className="ml-auto flex items-center gap-3">
          <span className="hidden text-[11px] text-slate-400 sm:inline">
            Updated {data.lastUpdated ? formatTimeIST(data.lastUpdated) : '—'} · auto-refresh 30s
          </span>
          <LiveClock refreshing={data.refreshing} />
        </div>
      </div>

      {data.error && <ErrorBanner message={data.error} onRetry={data.refetch} />}

      {/* Two-column main layout */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,45fr)_minmax(0,55fr)]">
        <div className="min-w-0">
          <LeftPane data={data} state={state} metrics={metrics} onOpenChain={() => setShowChain(true)} />
        </div>
        <div className="min-w-0">
          <RightPane data={data} legs={sLegs} ctx={ctx} metrics={metrics} updateLeg={state.updateLeg} />
        </div>
      </div>

      {showChain && (
        <OptionChainOverlay
          data={data}
          legs={state.legs}
          onAddLeg={addLeg}
          onClose={() => setShowChain(false)}
          symbol={instInfo?.short ?? 'NIFTY'}
        />
      )}
    </div>
  )
}
