import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import {
  ArrowRight,
  Menu,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'
import { useAuthStore } from '../../stores/authStore'
import { TerminalMockup } from './TerminalMockup'
import {
  CtaSection,
  EngineSection,
  FaqSection,
  HowItWorksSection,
  ModulesSection,
  PricingSection,
  ToolsSection,
} from './sections'
import { Reveal } from './primitives'
import './landing.css'

const NAV = [
  { label: 'Platform', href: '#platform' },
  { label: 'Options Lab', href: '#tools' },
  { label: 'Engine', href: '#engine' },
  { label: 'Pricing', href: '#pricing' },
  { label: 'FAQ', href: '#faq' },
]

/* Illustrative marquee row. The landing page is public and unauthenticated,
   so it never calls the market-data API — these are sample instruments. */
const TICKER = [
  { sym: 'NIFTY 50', val: '24,325.40', chg: '+0.59%', up: true },
  { sym: 'SENSEX', val: '79,842.15', chg: '+0.44%', up: true },
  { sym: 'BANKNIFTY', val: '52,118.75', chg: '−0.21%', up: false },
  { sym: 'INDIA VIX', val: '13.42', chg: '−2.85%', up: false },
  { sym: 'NIFTY FUT', val: '24,371.05', chg: '+0.61%', up: true },
  { sym: 'PCR', val: '1.08', chg: '+0.12', up: true },
  { sym: 'MAX PAIN', val: '24,250', chg: 'pinned', up: false },
  { sym: 'NET GEX', val: '−62.4 L Cr', chg: 'short γ', up: false },
]

const STATS = [
  { value: '3', label: 'Indices covered', note: 'NIFTY · SENSEX · BANKNIFTY' },
  { value: '3', label: 'Brokers supported', note: 'Fyers · Zerodha · Nuvama' },
  { value: '60s', label: 'Index snapshot cadence', note: 'through the full session' },
  { value: '09:15', label: 'History reconstructed', note: 'even on a late start' },
]

export function LandingPage() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Signed-in visitors land straight in the terminal.
  if (isAuthenticated) return <Navigate to="/dashboard" replace />

  return (
    <div className="stk-landing min-h-screen">
      {/* ══════════════════════════════════════════════════════════
          NAVIGATION
         ══════════════════════════════════════════════════════════ */}
      <header
        className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
          scrolled ? 'border-b border-white/8 bg-[#08090c]/85 backdrop-blur-xl' : ''
        }`}
      >
        <nav className="mx-auto flex h-16 max-w-[1200px] items-center gap-8 px-5">
          <a href="#top" className="flex shrink-0 items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#e2562a] text-white shadow-[0_6px_20px_-8px_rgba(226,86,42,.9)]">
              <Zap size={17} fill="currentColor" />
            </span>
            <span className="lp-head text-[17px] font-bold tracking-tight">Strikfin</span>
          </a>

          <div className="hidden items-center gap-7 md:flex">
            {NAV.map((n) => (
              <a
                key={n.href}
                href={n.href}
                className="text-[13px] font-medium text-[var(--lp-muted)] transition-colors hover:text-white"
              >
                {n.label}
              </a>
            ))}
          </div>

          <div className="ml-auto hidden items-center gap-2.5 md:flex">
            <Link
              to="/login"
              className="rounded-lg px-3.5 py-2 text-[13px] font-semibold text-[var(--lp-muted)] transition-colors hover:text-white"
            >
              Sign in
            </Link>
            <Link to="/login" className="lp-btn lp-btn-primary px-4 py-2">
              Get started <ArrowRight size={14} />
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            className="ml-auto rounded-lg border border-white/10 bg-white/5 p-2 md:hidden"
          >
            {menuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </nav>

        {/* Mobile drawer */}
        {menuOpen && (
          <div className="border-t border-white/8 bg-[#08090c]/97 px-5 py-4 backdrop-blur-xl md:hidden">
            <div className="flex flex-col gap-1">
              {NAV.map((n) => (
                <a
                  key={n.href}
                  href={n.href}
                  onClick={() => setMenuOpen(false)}
                  className="rounded-lg px-2 py-2.5 text-sm font-medium text-[var(--lp-muted)] transition-colors hover:bg-white/5 hover:text-white"
                >
                  {n.label}
                </a>
              ))}
            </div>
            <div className="mt-4 flex flex-col gap-2.5 border-t border-white/8 pt-4">
              <Link to="/login" className="lp-btn lp-btn-ghost w-full py-2.5">
                Sign in
              </Link>
              <Link to="/login" className="lp-btn lp-btn-primary w-full py-2.5">
                Get started free
              </Link>
            </div>
          </div>
        )}
      </header>

      {/* ══════════════════════════════════════════════════════════
          HERO
         ══════════════════════════════════════════════════════════ */}
      <section id="top" className="lp-noise relative overflow-hidden pt-32 sm:pt-40">
        <div className="lp-grid-bg" />
        <div
          className="lp-aurora"
          style={{ width: 620, height: 420, left: '50%', top: -140, marginLeft: -310, background: '#e2562a' }}
        />
        <div
          className="lp-aurora"
          style={{ width: 420, height: 380, right: -120, top: 120, background: '#8b2f14', opacity: 0.35 }}
        />

        <div className="relative mx-auto max-w-[1200px] px-5">
          <div className="mx-auto max-w-3xl text-center">
            <Reveal>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 backdrop-blur">
                <Sparkles size={12} className="text-[#f0763f]" />
                <span className="lp-mono text-[10px] uppercase tracking-[0.14em] text-[var(--lp-muted)]">
                  NIFTY · SENSEX · BANKNIFTY — live options intelligence
                </span>
              </span>
            </Reveal>

            <Reveal delay={80}>
              <h1 className="mt-7 text-[40px] font-bold leading-[1.08] tracking-tight sm:text-6xl lg:text-[68px]">
                Read the option chain
                <br />
                like a <span className="lp-gradient-text">market maker</span>
              </h1>
            </Reveal>

            <Reveal delay={160}>
              <p className="mx-auto mt-6 max-w-xl text-[16px] leading-relaxed text-[var(--lp-muted)] sm:text-[17px]">
                Strikfin turns your broker feed into a working derivatives terminal — dealer gamma,
                max pain, PCR and OI build-up, computed live and replayable from the opening bell.
              </p>
            </Reveal>

            <Reveal delay={240}>
              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link to="/login" className="lp-btn lp-btn-primary w-full px-7 py-3.5 sm:w-auto">
                  Start free <ArrowRight size={16} />
                </Link>
                <a href="#tools" className="lp-btn lp-btn-ghost w-full px-7 py-3.5 sm:w-auto">
                  See the tools
                </a>
              </div>
            </Reveal>

            <Reveal delay={300}>
              <p className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-[var(--lp-dim)]">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck size={13} /> No card required
                </span>
                <span className="hidden sm:inline">·</span>
                <span>Bring your own broker</span>
                <span className="hidden sm:inline">·</span>
                <span>Self-host on Enterprise</span>
              </p>
            </Reveal>
          </div>

          {/* Product shot with floating stat cards */}
          <Reveal delay={340}>
            <div className="relative mx-auto mt-16 max-w-4xl pb-4">
              <TerminalMockup />

              {/* Detached stat cards — anchored outside the terminal's corners so
                  they never overlap its own content at any breakpoint. */}
              <div className="lp-float lp-glass absolute -left-10 top-20 hidden rounded-xl px-3.5 py-2.5 shadow-2xl xl:block 2xl:-left-20">
                <div className="text-[10px] text-[var(--lp-dim)]">Gamma Flip</div>
                <div className="lp-mono text-sm font-semibold text-cyan-300">24,388</div>
              </div>

              <div className="lp-float-slow lp-glass absolute -bottom-2 -right-10 hidden rounded-xl px-3.5 py-2.5 shadow-2xl xl:block 2xl:-right-20">
                <div className="text-[10px] text-[var(--lp-dim)]">PCR (chain)</div>
                <div className="lp-mono text-sm font-semibold text-emerald-300">1.08 ▲</div>
              </div>
            </div>
          </Reveal>
        </div>

        {/* Ticker marquee */}
        <div className="lp-marquee-wrap lp-fade-x relative mt-10 border-y border-white/6 bg-white/[0.02] py-3">
          <div className="lp-marquee">
            {[0, 1].map((dup) => (
              <div key={dup} className="flex shrink-0" aria-hidden={dup === 1}>
                {TICKER.map((t) => (
                  <div key={`${dup}-${t.sym}`} className="flex items-center gap-2.5 px-6">
                    <span className="lp-mono text-[11px] font-medium tracking-wide text-[var(--lp-dim)]">
                      {t.sym}
                    </span>
                    <span className="lp-mono text-[12px] font-semibold text-[var(--lp-text)]">
                      {t.val}
                    </span>
                    <span
                      className={`lp-mono text-[11px] font-medium ${
                        t.up ? 'text-[var(--lp-up)]' : 'text-[var(--lp-down)]'
                      }`}
                    >
                      {t.chg}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════════════════════════
          STATS
         ══════════════════════════════════════════════════════════ */}
      <section className="relative mx-auto max-w-[1200px] px-5 py-16">
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 lg:grid-cols-4">
          {STATS.map((s, i) => (
            <Reveal key={s.label} delay={i * 70}>
              <div className="text-center lg:text-left">
                <div className="lp-head text-3xl font-bold text-[#f0763f] sm:text-4xl">{s.value}</div>
                <div className="mt-1.5 text-sm font-semibold">{s.label}</div>
                <div className="lp-mono mt-1 text-[10px] text-[var(--lp-dim)]">{s.note}</div>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ══════════════════════════════════════════════════════════
          CONTENT SECTIONS
         ══════════════════════════════════════════════════════════ */}
      <ModulesSection />
      <ToolsSection />
      <EngineSection />
      <HowItWorksSection />
      <PricingSection />
      <FaqSection />
      <CtaSection />

      {/* ══════════════════════════════════════════════════════════
          FOOTER
         ══════════════════════════════════════════════════════════ */}
      <footer className="relative border-t border-white/8 bg-[var(--lp-bg-2)]">
        <div className="mx-auto max-w-[1200px] px-5 py-14">
          <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#e2562a] text-white">
                  <Zap size={17} fill="currentColor" />
                </span>
                <span className="lp-head text-[17px] font-bold tracking-tight">Strikfin</span>
              </div>
              <p className="mt-4 max-w-xs text-[13px] leading-relaxed text-[var(--lp-muted)]">
                A trading-intelligence terminal for Indian index derivatives. Built for traders who
                want the reasoning, not just the number.
              </p>
            </div>

            <FooterCol
              title="Product"
              links={[
                { label: 'Platform', href: '#platform' },
                { label: 'Options Lab', href: '#tools' },
                { label: 'Engine', href: '#engine' },
                { label: 'Pricing', href: '#pricing' },
              ]}
            />
            <FooterCol
              title="Company"
              links={[
                { label: 'FAQ', href: '#faq' },
                { label: 'Contact', href: 'mailto:hello@strikfin.dev' },
              ]}
            />
            <div>
              <h4 className="lp-mono text-[10px] uppercase tracking-widest text-[var(--lp-dim)]">
                Account
              </h4>
              <div className="mt-4 flex flex-col gap-2.5">
                <Link
                  to="/login"
                  className="text-[13px] text-[var(--lp-muted)] transition-colors hover:text-white"
                >
                  Sign in
                </Link>
                <Link
                  to="/login"
                  className="text-[13px] text-[var(--lp-muted)] transition-colors hover:text-white"
                >
                  Create account
                </Link>
              </div>
            </div>
          </div>

          {/* SEBI compliance — the same disclaimer the app renders on every surface. */}
          <div className="mt-12 rounded-xl border border-white/8 bg-white/[0.02] p-4">
            <p className="text-[11px] leading-relaxed text-[var(--lp-dim)]">
              <span className="font-semibold text-[var(--lp-muted)]">Disclaimer — </span>
              For educational and informational purposes only. Strikfin is not a SEBI-registered
              investment adviser. Nothing here is investment advice, a recommendation, or a
              solicitation to buy or sell any security. Levels and signals are illustrative and
              derived from automated models that may be delayed or inaccurate. Figures shown on this
              page are sample data, not a live feed. Markets carry risk — consult a registered
              financial adviser before trading.
            </p>
          </div>

          <div className="mt-8 flex flex-col items-center justify-between gap-3 border-t border-white/8 pt-6 sm:flex-row">
            <p className="lp-mono text-[11px] text-[var(--lp-dim)]">
              © {new Date().getFullYear()} Strikfin. All rights reserved.
            </p>
            <p className="lp-mono text-[11px] text-[var(--lp-dim)]">Made for Indian index traders</p>
          </div>
        </div>
      </footer>
    </div>
  )
}

function FooterCol({
  title,
  links,
}: {
  title: string
  links: { label: string; href: string }[]
}) {
  return (
    <div>
      <h4 className="lp-mono text-[10px] uppercase tracking-widest text-[var(--lp-dim)]">{title}</h4>
      <div className="mt-4 flex flex-col gap-2.5">
        {links.map((l) => (
          <a
            key={l.label}
            href={l.href}
            className="text-[13px] text-[var(--lp-muted)] transition-colors hover:text-white"
          >
            {l.label}
          </a>
        ))}
      </div>
    </div>
  )
}
