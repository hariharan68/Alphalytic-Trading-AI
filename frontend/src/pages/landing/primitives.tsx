import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

/**
 * Reveals children once they scroll into view. One observer per element,
 * disconnected after the first intersection so it never re-runs.
 */
export function Reveal({
  children,
  delay = 0,
  className = '',
}: {
  children: ReactNode
  delay?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true)
          io.disconnect()
        }
      },
      { rootMargin: '0px 0px -12% 0px', threshold: 0.08 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={`lp-reveal ${shown ? 'is-visible' : ''} ${className}`}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  )
}

/** Centered eyebrow + title + subtitle used at the top of every section. */
export function SectionHeading({
  eyebrow,
  title,
  subtitle,
  align = 'center',
}: {
  eyebrow: string
  title: ReactNode
  subtitle?: string
  align?: 'center' | 'left'
}) {
  const centered = align === 'center'
  return (
    <Reveal>
      <div className={centered ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl'}>
        <p className="lp-eyebrow">{eyebrow}</p>
        <h2 className="mt-3 text-3xl font-bold leading-tight sm:text-4xl">{title}</h2>
        {subtitle && (
          <p className="mt-4 text-[15px] leading-relaxed text-[var(--lp-muted)]">{subtitle}</p>
        )}
      </div>
    </Reveal>
  )
}

/** Thin uppercase mono pill — used for badges and status chips. */
export function Pill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'accent' | 'up'
}) {
  const tones = {
    neutral: 'border-white/12 bg-white/5 text-[var(--lp-muted)]',
    accent: 'border-[#e2562a]/35 bg-[#e2562a]/10 text-[#f0763f]',
    up: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  }
  return (
    <span
      className={`lp-mono inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider ${tones[tone]}`}
    >
      {children}
    </span>
  )
}
