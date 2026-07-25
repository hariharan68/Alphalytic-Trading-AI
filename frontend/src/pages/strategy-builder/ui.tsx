// Small shared UI atoms for the Strategy Builder — the compact 3-segment stepper
// (reused for strike / lots / shift / width / hedge / target / IV offset per
// README §5), a circled-? tooltip, a toggle switch, a segmented control, and the
// Buy/Sell side badge. Kept theme-aware with plain slate utilities.

import { useState } from 'react'
import type { ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { cn } from '../../lib/format'
import type { Side } from '../../lib/strategy'

// ── 3-segment stepper ──────────────────────────────────────────────
export function Stepper({
  value,
  onChange,
  step = 1,
  min = -Infinity,
  max = Infinity,
  width = 'w-16',
  format,
  editable = true,
  ariaLabel,
}: {
  value: number
  onChange: (v: number) => void
  step?: number
  min?: number
  max?: number
  width?: string
  format?: (v: number) => string
  editable?: boolean
  ariaLabel?: string
}) {
  const clamp = (v: number) => Math.min(max, Math.max(min, v))
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className="inline-flex items-stretch overflow-hidden rounded-md border border-slate-200">
      <button
        type="button"
        onClick={() => onChange(clamp(value - step))}
        className="press flex w-6 items-center justify-center bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
        aria-label={ariaLabel ? `Decrease ${ariaLabel}` : 'Decrease'}
      >
        <Minus size={12} />
      </button>
      <input
        className={cn('bg-white px-1 text-center text-xs font-semibold tabular-nums text-slate-800 outline-none', width)}
        value={draft ?? (format ? format(value) : String(value))}
        readOnly={!editable}
        inputMode="decimal"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          setDraft(null)
          const n = Number(e.target.value.replace(/[^0-9.-]/g, ''))
          if (Number.isFinite(n)) onChange(clamp(n))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
        aria-label={ariaLabel}
      />
      <button
        type="button"
        onClick={() => onChange(clamp(value + step))}
        className="press flex w-6 items-center justify-center bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
        aria-label={ariaLabel ? `Increase ${ariaLabel}` : 'Increase'}
      >
        <Plus size={12} />
      </button>
    </div>
  )
}

// ── Circled-? tooltip ──────────────────────────────────────────────
export function InfoTip({ text, className }: { text: string; className?: string }) {
  const [show, setShow] = useState(false)
  return (
    <span
      className={cn('relative inline-flex', className)}
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
    >
      <span className="flex h-3.5 w-3.5 cursor-help items-center justify-center rounded-full border border-slate-300 text-[9px] font-bold text-slate-400">
        ?
      </span>
      {show && (
        <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1 w-48 -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-normal leading-snug text-slate-600 shadow-xl shadow-slate-900/10">
          {text}
        </span>
      )}
    </span>
  )
}

// ── Toggle switch ──────────────────────────────────────────────────
export function Toggle({
  checked,
  onChange,
  label,
  size = 'md',
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label?: ReactNode
  size?: 'sm' | 'md'
}) {
  const dim = size === 'sm' ? { w: 'w-8', h: 'h-4', k: 'h-3 w-3', t: 'translate-x-4' } : { w: 'w-9', h: 'h-5', k: 'h-4 w-4', t: 'translate-x-4' }
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex shrink-0 items-center rounded-full transition-colors',
          dim.w,
          dim.h,
          checked ? 'bg-primary-600' : 'bg-slate-300',
        )}
      >
        <span
          className={cn(
            'ml-0.5 inline-block transform rounded-full bg-white shadow transition-transform',
            dim.k,
            checked ? dim.t : 'translate-x-0',
          )}
        />
      </button>
      {label}
    </label>
  )
}

// ── Segmented control ──────────────────────────────────────────────
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  size = 'md',
}: {
  options: { label: string; value: T; disabled?: boolean }[]
  value: T
  onChange: (v: T) => void
  size?: 'sm' | 'md'
}) {
  return (
    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-md font-semibold transition-colors',
            size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-3 py-1 text-xs',
            o.disabled
              ? 'cursor-not-allowed text-slate-300'
              : value === o.value
                ? 'bg-white text-primary-700 shadow-sm'
                : 'text-slate-500 hover:text-slate-700',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ── Buy/Sell badge (toggle) ────────────────────────────────────────
export function SideBadge({
  side,
  onClick,
  size = 'md',
}: {
  side: Side
  onClick?: () => void
  size?: 'sm' | 'md'
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={cn(
        'flex items-center justify-center rounded font-bold text-white transition-transform',
        size === 'sm' ? 'h-5 w-5 text-[11px]' : 'h-6 w-6 text-xs',
        side === 'B' ? 'bg-primary-600' : 'bg-orange-500',
        onClick && 'press hover:brightness-110',
      )}
      title={side === 'B' ? 'Buy' : 'Sell'}
    >
      {side}
    </button>
  )
}
