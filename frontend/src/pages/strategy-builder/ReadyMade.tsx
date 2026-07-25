// Ready-made strategy templates tab (README §2.3). Single-select sentiment
// pills, an expiry label, and a responsive grid of template cards each showing a
// mini payoff silhouette. Clicking a card briefly shows a loading state, then
// builds concrete legs anchored to the live ATM/strike-step and hands them up.

import { useState } from 'react'
import { BookOpen, Loader2 } from 'lucide-react'
import { cn, fmtExpiry } from '../../lib/format'
import type { Leg } from '../../lib/strategy'
import {
  buildTemplateLegs,
  miniPayoff,
  templatesBySentiment,
  type Sentiment,
  type StrategyTemplate,
} from '../../lib/strategyTemplates'
import { callPutColors, usePreferences } from '../../lib/usePreferences'
import type { ChainData } from './useChainData'

const SENTIMENTS: Sentiment[] = ['Bullish', 'Bearish', 'Neutral', 'Others']

export function ReadyMade({ data, onLoad }: { data: ChainData; onLoad: (legs: Leg[]) => void }) {
  const [sentiment, setSentiment] = useState<Sentiment>('Bullish')
  const [loadingName, setLoadingName] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const templates = templatesBySentiment(sentiment)
  const ready = data.strikes.length > 0 && data.expiries.length > 0

  const load = (t: StrategyTemplate) => {
    if (!ready) return
    setLoadingName(t.name)
    setSelected(t.name)
    // Brief loading state so the transition reads as an action (README §2.3).
    window.setTimeout(() => {
      const legs = buildTemplateLegs(t, {
        atmStrike: data.atmStrike,
        strikeStep: data.strikeStep,
        expiries: data.expiries,
        lookup: data.quoteAt,
      })
      onLoad(legs)
      setLoadingName(null)
    }, 180)
  }

  return (
    <div>
      {/* Helper + learn link */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs text-slate-500">Please click on a ready-made strategy to load it.</p>
        <a
          href="https://zerodha.com/varsity/module/option-strategies/"
          target="_blank"
          rel="noreferrer"
          className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-primary-600 hover:text-primary-700"
        >
          <BookOpen size={14} /> Learn Options Strategies
        </a>
      </div>

      {/* Filters + expiry */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {SENTIMENTS.map((s) => (
          <button
            key={s}
            onClick={() => setSentiment(s)}
            className={cn(
              'press rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
              sentiment === s
                ? 'border-primary-600 bg-primary-600 text-white'
                : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700',
            )}
          >
            {s}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-600">
          <span className="text-slate-400">Expiry</span>
          <span className="font-semibold">{fmtExpiry(data.expiries[0] ?? null).replace(/ \(.*\)$/, '')}</span>
        </span>
      </div>

      {/* Template grid */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
        {templates.map((t) => (
          <button
            key={t.name}
            onClick={() => load(t)}
            disabled={!ready}
            className={cn(
              'group relative flex flex-col items-stretch rounded-lg border bg-white p-2.5 text-left transition-all',
              selected === t.name
                ? 'border-primary-500 ring-1 ring-primary-500/40'
                : 'border-slate-200 hover:border-primary-300 hover:shadow-sm',
              !ready && 'cursor-not-allowed opacity-60',
            )}
          >
            <MiniPayoffChart template={t} />
            <span className="mt-1.5 truncate text-[11px] font-semibold text-slate-700">{t.name}</span>
            {loadingName === t.name && (
              <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-white/70">
                <Loader2 size={18} className="animate-spin text-primary-600" />
              </span>
            )}
          </button>
        ))}
      </div>
      {!ready && (
        <p className="mt-3 text-center text-xs text-slate-400">Waiting for live chain data to anchor strikes…</p>
      )}
    </div>
  )
}

function MiniPayoffChart({ template }: { template: StrategyTemplate }) {
  const { callPutScheme } = usePreferences()
  const { call: green, put: red } = callPutColors(callPutScheme)
  const { points, zeroY } = miniPayoff(template)

  // Split into profit (green) and loss (red) area strips around the zero line.
  // Each returned polygon hugs the payoff line on one side and the baseline on
  // the other, so it fills only where P&L is positive (profit) or negative.
  const areaPath = (profit: boolean): string[] => {
    const segs: string[] = []
    let cur: string[] = []
    const flush = () => {
      if (cur.length > 1) {
        const xs = cur.map((s) => s.split(',')[0])
        segs.push([`${xs[0]},${zeroY}`, ...cur, `${xs[xs.length - 1]},${zeroY}`].join(' '))
      }
      cur = []
    }
    points.forEach((p) => {
      if (profit ? p.pnl >= 0 : p.pnl < 0) cur.push(`${p.x},${p.y}`)
      else flush()
    })
    flush()
    return segs
  }
  const line = points.map((p) => `${p.x},${p.y}`).join(' ')

  return (
    <svg viewBox="0 0 100 60" preserveAspectRatio="none" className="h-11 w-full">
      {/* Dashed baseline */}
      <line x1="0" y1={zeroY * 0.6} x2="100" y2={zeroY * 0.6} stroke="var(--color-slate-300)" strokeWidth="0.6" strokeDasharray="2 2" />
      {/* Profit / loss fills */}
      {areaPath(true).map((seg, i) => (
        <polygon key={`p${i}`} points={seg} fill={green} opacity="0.18" transform="scale(1,0.6)" />
      ))}
      {areaPath(false).map((seg, i) => (
        <polygon key={`l${i}`} points={seg} fill={red} opacity="0.18" transform="scale(1,0.6)" />
      ))}
      {/* Payoff line */}
      <polyline points={line} fill="none" stroke="var(--color-slate-500)" strokeWidth="1.2" transform="scale(1,0.6)" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
