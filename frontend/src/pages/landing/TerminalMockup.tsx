import { useEffect, useState } from 'react'
import { Activity, TrendingUp } from 'lucide-react'

/* A representative NIFTY intraday path (09:15 → 15:30), normalised 0-1.
   Static by design — the landing page is public and unauthenticated, so it
   never calls the market-data API. This is illustrative product chrome. */
const PATH = [
  0.42, 0.38, 0.46, 0.44, 0.52, 0.58, 0.54, 0.61, 0.68, 0.64, 0.71, 0.66, 0.6,
  0.55, 0.62, 0.7, 0.76, 0.72, 0.79, 0.85, 0.81, 0.88, 0.83, 0.9, 0.94,
]

/* Per-strike call/put OI for the mini bar row, in arbitrary units. */
const OI_BARS = [
  { k: '24100', call: 0.38, put: 0.86 },
  { k: '24150', call: 0.44, put: 0.72 },
  { k: '24200', call: 0.52, put: 0.94 },
  { k: '24250', call: 0.68, put: 0.61 },
  { k: '24300', call: 0.83, put: 0.48 },
  { k: '24350', call: 1.0, put: 0.36 },
  { k: '24400', call: 0.74, put: 0.28 },
  { k: '24450', call: 0.58, put: 0.19 },
]

const LEVELS = [
  { label: 'Call Wall', value: '24,350', tone: 'text-rose-300' },
  { label: 'Put Wall', value: '24,200', tone: 'text-emerald-300' },
  { label: 'Gamma Flip', value: '24,388', tone: 'text-cyan-300' },
  { label: 'Max Pain', value: '24,250', tone: 'text-amber-300' },
]

const W = 560
const H = 210

function buildLine(pts: number[]) {
  const step = W / (pts.length - 1)
  return pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(i * step).toFixed(1)} ${(H - p * H * 0.86 - 12).toFixed(1)}`)
    .join(' ')
}

/**
 * The hero product shot: a stylised Strikfin terminal. Pure SVG/CSS so it is
 * crisp at any size, themable with the landing tokens, and costs no network.
 */
export function TerminalMockup() {
  const line = buildLine(PATH)
  const area = `${line} L ${W} ${H} L 0 ${H} Z`

  // Gentle ticking spot price so the shot feels alive without any data source.
  const [spot, setSpot] = useState(24325.4)
  useEffect(() => {
    const t = setInterval(() => {
      setSpot((s) => {
        const next = s + (Math.random() - 0.45) * 6
        return Math.min(24420, Math.max(24240, next))
      })
    }, 2200)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="lp-term relative">
      {/* ── Title bar ─────────────────────────────────────────── */}
      <div className="flex items-center gap-3 border-b border-white/8 bg-white/[0.03] px-4 py-3">
        <div className="flex gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        </div>
        <div className="lp-mono truncate text-[11px] text-[var(--lp-dim)]">
          strikfin / options-lab — gamma-exposure
        </div>
        <div className="ml-auto flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5">
          <span className="lp-blink h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span className="lp-mono text-[10px] font-medium tracking-wider text-emerald-300">LIVE</span>
        </div>
      </div>

      {/* ── Instrument row ────────────────────────────────────── */}
      <div className="flex items-center gap-4 border-b border-white/8 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="lp-mono rounded-md bg-[#e2562a] px-1.5 py-0.5 text-[10px] font-semibold text-white">
            50
          </span>
          <span className="text-sm font-semibold">NIFTY</span>
        </div>
        <div className="lp-mono text-lg font-semibold tabular-nums">
          {spot.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </div>
        <div className="lp-mono flex items-center gap-1 text-xs font-medium text-emerald-400">
          <TrendingUp size={13} />
          +142.85 (+0.59%)
        </div>
        <div className="ml-auto hidden gap-1.5 sm:flex">
          {['1D', '1W', '1M'].map((r, i) => (
            <span
              key={r}
              className={`lp-mono rounded-md px-2 py-1 text-[10px] ${
                i === 0
                  ? 'bg-white/10 text-white'
                  : 'text-[var(--lp-dim)]'
              }`}
            >
              {r}
            </span>
          ))}
        </div>
      </div>

      {/* ── Body: chart + key levels ──────────────────────────── */}
      <div className="grid gap-0 lg:grid-cols-[1fr_180px]">
        <div className="relative px-4 pb-2 pt-4">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[190px] w-full sm:h-[210px]"
            preserveAspectRatio="none"
            aria-hidden
          >
            <defs>
              <linearGradient id="lp-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#e2562a" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#e2562a" stopOpacity="0" />
              </linearGradient>
            </defs>
            {/* horizontal guides */}
            {[0.2, 0.4, 0.6, 0.8].map((g) => (
              <line
                key={g}
                x1="0"
                x2={W}
                y1={H * g}
                y2={H * g}
                stroke="rgba(255,255,255,.05)"
                strokeWidth="1"
              />
            ))}
            <path d={area} fill="url(#lp-area)" />
            <path
              d={line}
              fill="none"
              stroke="#f0763f"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="lp-draw"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {/* mini per-strike OI row */}
          <div className="mt-1 flex items-end justify-between gap-1 px-0.5">
            {OI_BARS.map((b) => (
              <div key={b.k} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-9 w-full items-end justify-center gap-[2px]">
                  <span
                    className="w-1/2 max-w-[9px] rounded-t-[2px] bg-rose-400/70"
                    style={{ height: `${b.call * 100}%` }}
                  />
                  <span
                    className="w-1/2 max-w-[9px] rounded-t-[2px] bg-emerald-400/70"
                    style={{ height: `${b.put * 100}%` }}
                  />
                </div>
                <span className="lp-mono hidden text-[8px] text-[var(--lp-dim)] sm:block">
                  {b.k}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Key levels sidebar */}
        <div className="border-t border-white/8 px-4 py-4 lg:border-l lg:border-t-0">
          <div className="lp-mono mb-3 flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[var(--lp-dim)]">
            <Activity size={11} />
            Key levels
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
            {LEVELS.map((l) => (
              <div key={l.label} className="rounded-lg border border-white/8 bg-white/[0.03] px-2.5 py-2">
                <div className="text-[10px] text-[var(--lp-dim)]">{l.label}</div>
                <div className={`lp-mono text-sm font-semibold ${l.tone}`}>{l.value}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-lg border border-[#e2562a]/25 bg-[#e2562a]/[0.07] px-2.5 py-2">
            <div className="text-[10px] text-[var(--lp-dim)]">Net GEX</div>
            <div className="lp-mono text-sm font-semibold text-[#f0763f]">−62.4 L Cr</div>
            <div className="mt-0.5 text-[9px] leading-tight text-[var(--lp-muted)]">
              Short gamma · expect trend
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
