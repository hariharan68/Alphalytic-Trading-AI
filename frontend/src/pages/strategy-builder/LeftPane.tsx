// Left builder pane (README §2): empty state → loaded strategy (header, legs
// table, summary + actions), plus the bottom tabs (Ready-made / Positions /
// Saved / Drafts) and the Insights warnings slide-over.

import { useMemo, useState } from 'react'
import {
  Calculator,
  FileText,
  Info,
  MoreHorizontal,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react'
import { cn, fmtExpiry, formatTimeIST } from '../../lib/format'
import {
  classifyStrategy,
  estimateCharges,
  fmtMoney,
  type Leg,
  type StrategyMetrics,
} from '../../lib/strategy'
import { useToast } from '../../components/ui/Toast'
import { Panel } from '../../components/ui/Panel'
import { Dropdown, menuItemClass } from '../../components/ui/Menu'
import type { ChainData } from './useChainData'
import type { StrategyState } from './useStrategyState'
import { LegsTable } from './LegsTable'
import { ReadyMade } from './ReadyMade'
import { InfoTip } from './ui'
import { strategyWarnings, type Warning } from './insights'
import {
  deleteDraft,
  deleteSaved,
  listDrafts,
  listSaved,
  saveDraft,
  saveStrategy,
  type SavedStrategy,
} from './persistence'

type BottomTab = 'ready' | 'positions' | 'saved' | 'drafts'
const MULTIPLIERS = [1, 2, 3, 5, 10]

const CATEGORY_STYLE: Record<Warning['category'], string> = {
  Decay: 'bg-amber-100 text-amber-700',
  Risk: 'bg-rose-100 text-rose-700',
  Liquidity: 'bg-sky-100 text-sky-700',
  Event: 'bg-violet-100 text-violet-700',
  Probability: 'bg-slate-200 text-slate-700',
}

export function LeftPane({
  data,
  state,
  metrics,
  onOpenChain,
}: {
  data: ChainData
  state: StrategyState
  metrics: StrategyMetrics
  onOpenChain: () => void
}) {
  const toast = useToast()
  const { legs } = state
  const [tab, setTab] = useState<BottomTab>('ready')
  const [showInsights, setShowInsights] = useState(false)
  const [name, setName] = useState('')

  const warnings = useMemo(() => strategyWarnings(legs, metrics), [legs, metrics])
  const strategyName = useMemo(() => classifyStrategy(legs), [legs])
  const activeCount = legs.filter((l) => l.active && l.lots > 0).length

  const hasLegs = legs.length > 0

  return (
    <div className="flex flex-col gap-3">
      {/* Builder card */}
      <Panel className="p-4">
        {!hasLegs ? (
          <EmptyState state={state} onOpenChain={onOpenChain} />
        ) : (
          <LoadedState
            data={data}
            state={state}
            metrics={metrics}
            strategyName={strategyName}
            activeCount={activeCount}
            name={name}
            setName={setName}
            warningsCount={warnings.length}
            onOpenInsights={() => setShowInsights(true)}
            onOpenChain={onOpenChain}
            onSaved={() => toast.success('Strategy saved')}
            onDraft={() => toast.success('Added to drafts')}
          />
        )}
      </Panel>

      {/* Bottom tabs card */}
      <Panel className="p-4">
        <div className="mb-3 flex gap-4 border-b border-slate-200">
          {(
            [
              ['ready', 'Ready-made'],
              ['positions', 'Positions'],
              ['saved', 'Saved Strategies'],
              ['drafts', 'Draft Portfolios'],
            ] as [BottomTab, string][]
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

        {tab === 'ready' && <ReadyMade data={data} onLoad={(l) => state.setLegs(l)} />}
        {tab === 'positions' && <PositionsTab />}
        {tab === 'saved' && <SavedTab key={data.instrument} instrument={data.instrument} onLoad={(l) => state.setLegs(l)} />}
        {tab === 'drafts' && <DraftsTab key={data.instrument} instrument={data.instrument} onLoad={(l) => state.setLegs(l)} />}
      </Panel>

      {showInsights && <InsightsPanel warnings={warnings} onClose={() => setShowInsights(false)} />}
    </div>
  )
}

// ── Empty state ────────────────────────────────────────────────────
function EmptyState({ state, onOpenChain }: { state: StrategyState; onOpenChain: () => void }) {
  const [manual, setManual] = useState(false)
  return (
    <div className="flex flex-col items-center py-6 text-center">
      <div className="relative mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-slate-100">
        <FileText size={34} className="text-slate-300" strokeWidth={1.5} />
        <span className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-primary-600 text-white">
          <Plus size={14} />
        </span>
      </div>
      <p className="mb-4 text-sm font-medium text-slate-500">No Trades Added</p>
      <button
        onClick={onOpenChain}
        className="press w-full rounded-lg bg-primary-600 py-2.5 text-sm font-semibold text-white hover:bg-primary-700"
      >
        Build a new custom strategy
      </button>

      <div className="my-4 h-px w-full bg-slate-100" />

      <div className="flex w-full items-center justify-between">
        <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            checked={manual}
            onChange={(e) => setManual(e.target.checked)}
            className="h-3.5 w-3.5 accent-primary-600"
          />
          Manual P/L
          <InfoTip text="Add a manual profit/loss leg to model a position the builder can't express directly." />
        </label>
        <button
          disabled={!manual}
          onClick={() =>
            state.addLeg({ active: true, side: 'B', optionType: 'FUT', strike: 0, expiry: '', lots: 1, price: 0, iv: null })
          }
          className={cn(
            'text-xs font-semibold',
            manual ? 'text-primary-600 hover:text-primary-700' : 'cursor-not-allowed text-slate-300',
          )}
        >
          Add Manual P/L
        </button>
      </div>
    </div>
  )
}

// ── Loaded state ───────────────────────────────────────────────────
function LoadedState({
  data,
  state,
  metrics,
  strategyName,
  activeCount,
  name,
  setName,
  warningsCount,
  onOpenInsights,
  onOpenChain,
  onSaved,
  onDraft,
}: {
  data: ChainData
  state: StrategyState
  metrics: StrategyMetrics
  strategyName: string
  activeCount: number
  name: string
  setName: (s: string) => void
  warningsCount: number
  onOpenInsights: () => void
  onOpenChain: () => void
  onSaved: () => void
  onDraft: () => void
}) {
  const { legs, multiplier, setMultiplier } = state
  const [showCharges, setShowCharges] = useState(false)
  const charges = useMemo(() => estimateCharges(legs, data.lotSize), [legs, data.lotSize])

  const premium = metrics.netPremium // credit + / debit −
  const isCredit = premium >= 0
  const priceValue = Math.abs(premium) / data.lotSize // per-unit net
  const buyLabel = activeCount <= 1 ? 'Buy' : 'Trade All'

  return (
    <div>
      {/* Header */}
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New Strategy"
            className="w-36 border-b border-transparent bg-transparent text-sm font-bold text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-300"
          />
          <button
            onClick={onOpenInsights}
            className="flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-600 hover:bg-amber-100"
          >
            <Info size={12} /> Insights{warningsCount > 0 && ` (${warningsCount})`}
          </button>
        </div>
        <button
          onClick={() => state.resetPrices(data.quoteAt)}
          className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-primary-600"
          title="Reset every leg price to live LTP"
        >
          <RefreshCw size={12} /> Reset Prices
        </button>
      </div>

      <div className="mb-2 text-[11px] font-medium text-slate-500">
        {activeCount} selected · <span className="font-semibold text-slate-700">{strategyName}</span>
      </div>

      {/* Legs table */}
      <LegsTable data={data} state={state} />

      {/* Summary + actions */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-1.5 text-xs text-slate-500">
          Multiplier
          <select
            value={multiplier}
            onChange={(e) => setMultiplier(Number(e.target.value))}
            className="rounded border border-slate-200 bg-white px-1.5 py-1 text-xs font-semibold text-slate-700 outline-none"
          >
            {MULTIPLIERS.map((m) => (
              <option key={m} value={m}>
                x{m}
              </option>
            ))}
          </select>
        </label>

        <div className="text-xs">
          <span className="text-slate-400">Price {isCredit ? 'Receive' : 'Pay'} </span>
          <span className={cn('font-bold', isCredit ? 'text-emerald-600' : 'text-rose-600')}>
            {priceValue.toFixed(2)}
          </span>
        </div>
        <div className="text-xs">
          <span className="text-slate-400">Premium {isCredit ? 'Receive' : 'Pay'} </span>
          <span className={cn('font-bold', isCredit ? 'text-emerald-600' : 'text-rose-600')}>
            {fmtMoney(Math.abs(premium))}
          </span>
        </div>

        <div className="relative">
          <button
            onClick={() => setShowCharges((s) => !s)}
            className="flex items-center gap-1 text-[11px] font-semibold text-primary-600 hover:text-primary-700"
          >
            <Calculator size={12} /> Charges
          </button>
          {showCharges && (
            <div className="absolute left-0 top-6 z-40 w-52 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-xl shadow-slate-900/10">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Estimated charges</div>
              {[
                ['Brokerage', charges.brokerage],
                ['STT', charges.stt],
                ['Exchange', charges.exchange],
                ['GST', charges.gst],
                ['SEBI', charges.sebi],
                ['Stamp', charges.stamp],
              ].map(([label, v]) => (
                <div key={label as string} className="flex justify-between py-0.5 text-slate-600">
                  <span>{label}</span>
                  <span className="tabular-nums">₹{(v as number).toFixed(2)}</span>
                </div>
              ))}
              <div className="mt-1 flex justify-between border-t border-slate-100 pt-1 font-bold text-slate-800">
                <span>Total</span>
                <span className="tabular-nums">₹{charges.total.toFixed(2)}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Action buttons */}
      <div className="mt-3 flex items-center gap-2">
        <button
          onClick={onOpenChain}
          className="press flex-1 rounded-lg border border-slate-300 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          Add/Edit
        </button>
        <button
          onClick={() => {
            saveDraft(name || strategyName, data.instrument, legs)
            onDraft()
          }}
          className="press flex-1 rounded-lg border border-slate-300 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          Add to Drafts
        </button>
        <button
          className="press flex-[1.4] rounded-lg bg-primary-600 py-2 text-xs font-bold text-white hover:bg-primary-700"
          onClick={() => onSaved()}
        >
          {buyLabel}
        </button>
        <Dropdown
          align="right"
          trigger={({ toggle }) => (
            <button
              onClick={toggle}
              className="press flex h-9 w-9 items-center justify-center rounded-full border border-slate-300 text-slate-500 hover:bg-slate-50"
            >
              <MoreHorizontal size={16} />
            </button>
          )}
        >
          {(close) => (
            <div className="w-40">
              <button
                className={menuItemClass}
                onClick={() => {
                  saveStrategy(name || strategyName, data.instrument, legs)
                  onSaved()
                  close()
                }}
              >
                Save
              </button>
              <button
                disabled={!name}
                className={cn(menuItemClass, !name && 'cursor-not-allowed opacity-40')}
                onClick={() => {
                  if (!name) return
                  saveStrategy(name, data.instrument, legs)
                  onSaved()
                  close()
                }}
              >
                Save As
              </button>
              <button
                className={menuItemClass}
                onClick={() => {
                  void navigator.clipboard?.writeText(
                    `${strategyName}: ` +
                      legs
                        .map((l) => `${l.side}${l.lots} ${fmtExpiry(l.expiry).replace(/ \(.*\)$/, '')} ${l.strike}${l.optionType}`)
                        .join(', '),
                  )
                  close()
                }}
              >
                Share
              </button>
            </div>
          )}
        </Dropdown>
      </div>

      {/* Manual P/L (always shown beneath actions) */}
      <ManualPlRow state={state} />
    </div>
  )
}

function ManualPlRow({ state }: { state: StrategyState }) {
  const [manual, setManual] = useState(false)
  return (
    <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
      <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
        <input
          type="checkbox"
          checked={manual}
          onChange={(e) => setManual(e.target.checked)}
          className="h-3.5 w-3.5 accent-primary-600"
        />
        Manual P/L
        <InfoTip text="Add a manual profit/loss leg to model a position the builder can't express directly." />
      </label>
      <button
        disabled={!manual}
        onClick={() =>
          state.addLeg({ active: true, side: 'B', optionType: 'FUT', strike: 0, expiry: '', lots: 1, price: 0, iv: null })
        }
        className={cn(
          'text-xs font-semibold',
          manual ? 'text-primary-600 hover:text-primary-700' : 'cursor-not-allowed text-slate-300',
        )}
      >
        Add Manual P/L
      </button>
    </div>
  )
}

// ── Insights slide-over ────────────────────────────────────────────
function InsightsPanel({ warnings, onClose }: { warnings: Warning[]; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal>
      <div className="absolute inset-0 bg-slate-900/30" onClick={onClose} />
      <div className="relative flex h-full w-full max-w-sm flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-bold text-slate-800">Your warnings</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {warnings.length === 0 ? (
            <p className="text-sm text-slate-400">No warnings for this strategy — looks clean.</p>
          ) : (
            warnings.map((w, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-3">
                <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold', CATEGORY_STYLE[w.category])}>
                  {w.category}
                </span>
                <div className="mt-2 text-sm font-bold text-slate-800">{w.title}</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">{w.body}</p>
              </div>
            ))
          )}
        </div>
        <div className="border-t border-slate-200 p-4">
          <button
            onClick={onClose}
            className="press w-full rounded-lg border border-slate-300 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
          >
            Hide
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Bottom tabs ────────────────────────────────────────────────────
function PositionsTab() {
  const [now] = useState(() => formatTimeIST())
  const [showInfo, setShowInfo] = useState(false)
  return (
    <div>
      <div className="flex h-28 flex-col items-center justify-center gap-1 text-center">
        <FileText size={26} className="text-slate-300" strokeWidth={1.5} />
        <p className="text-sm font-medium text-slate-500">No positions found</p>
      </div>
      <p className="mt-2 text-center text-[11px] text-slate-400">
        Prices last updated at {now}. (Prices are auto-refreshed every 30 seconds)
      </p>
      <div className="mt-3 border-t border-slate-100 pt-2">
        <button
          onClick={() => setShowInfo((s) => !s)}
          className="flex w-full items-center justify-between text-[11px] font-semibold text-slate-500"
        >
          Important info
          <span>{showInfo ? '−' : '+'}</span>
        </button>
        {showInfo && (
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            Live broker positions appear here when a broker with an active session is connected. This is a
            simulation surface — no orders are placed from the Strategy Builder.
          </p>
        )}
      </div>
    </div>
  )
}

function SavedTab({ instrument, onLoad }: { instrument: number; onLoad: (legs: Leg[]) => void }) {
  // Keyed by instrument at the call site, so a lazy initializer is enough — no
  // set-state-in-effect needed. Local edits update the list directly.
  const [items, setItems] = useState<SavedStrategy[]>(() =>
    listSaved().filter((s) => s.instrument === instrument),
  )
  return (
    <StrategyList
      items={items}
      empty="No saved strategies yet. Use the ⋯ menu → Save."
      onLoad={onLoad}
      onDelete={(id) => {
        deleteSaved(id)
        setItems((prev) => prev.filter((s) => s.id !== id))
      }}
    />
  )
}

function DraftsTab({ instrument, onLoad }: { instrument: number; onLoad: (legs: Leg[]) => void }) {
  const [items, setItems] = useState<SavedStrategy[]>(() =>
    listDrafts().filter((s) => s.instrument === instrument),
  )
  return (
    <StrategyList
      items={items}
      empty="No draft portfolios. Use ‘Add to Drafts’ to park a work-in-progress."
      onLoad={onLoad}
      onDelete={(id) => {
        deleteDraft(id)
        setItems((prev) => prev.filter((s) => s.id !== id))
      }}
    />
  )
}

function StrategyList({
  items,
  empty,
  onLoad,
  onDelete,
}: {
  items: SavedStrategy[]
  empty: string
  onLoad: (legs: Leg[]) => void
  onDelete: (id: string) => void
}) {
  if (!items.length) return <p className="py-6 text-center text-xs text-slate-400">{empty}</p>
  return (
    <div className="space-y-1.5">
      {items.map((s) => (
        <div key={s.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
          <button onClick={() => onLoad(s.legs)} className="flex-1 text-left">
            <div className="text-xs font-semibold text-slate-700">{s.name}</div>
            <div className="text-[10px] text-slate-400">
              {s.legs.length} legs · {new Date(s.savedAt).toLocaleDateString('en-IN')}
            </div>
          </button>
          <button onClick={() => onDelete(s.id)} className="text-slate-400 hover:text-rose-500">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
