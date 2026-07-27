import { Link } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import {
  Activity,
  ArrowRight,
  BarChart3,
  Brain,
  CandlestickChart,
  Check,
  ChevronDown,
  Clock,
  Cpu,
  Database,
  FlaskConical,
  Gauge,
  Landmark,
  Layers,
  LineChart,
  Plug,
  Radar,
  Scale,
  ShieldCheck,
  Sigma,
  Sparkles,
  Target,
} from 'lucide-react'
import { Pill, Reveal, SectionHeading } from './primitives'

/* ═══════════════════════════════════════════════════════════════
   MODULES — the actual application surfaces, one card each.
   ═══════════════════════════════════════════════════════════════ */

interface Module {
  Icon: LucideIcon
  title: string
  desc: string
  points: string[]
  /** Renders with the terracotta treatment — the flagship module. */
  featured?: boolean
}

const MODULES: Module[] = [
  {
    Icon: FlaskConical,
    title: 'Options Lab',
    desc: 'Five deep-dive tools over the live chain — dealer gamma, the pin, sentiment and flow. The analytical heart of Strikfin.',
    points: ['Gamma Exposure', 'Max Pain', 'Put-Call Ratio', 'Open Interest', 'Multi OI & Volume'],
    featured: true,
  },
  {
    Icon: Gauge,
    title: 'Live Dashboard',
    desc: 'Spot, futures, India VIX, PCR and chain metrics for NIFTY, SENSEX and BANKNIFTY — refreshed continuously through the session.',
    points: ['Index + futures', 'Regime detection'],
  },
  {
    Icon: Layers,
    title: 'Strategy Builder',
    desc: 'Build multi-leg positions from the live chain and see the payoff, breakevens and Greeks update as you go.',
    points: ['Ready-made templates', 'Payoff & P/L curve'],
  },
  {
    Icon: CandlestickChart,
    title: 'Future Lab',
    desc: 'Price versus open interest on the tradable current-month future — the build-up view that separates a real trend from a squeeze.',
    points: ['Price vs OI', 'Long / short build-up'],
  },
  {
    Icon: Landmark,
    title: 'Institutional Flow',
    desc: 'Track FII/DII positioning and smart-money footprints alongside the derivatives picture.',
    points: ['FII/DII activity', 'Smart-money radar'],
  },
  {
    Icon: Brain,
    title: 'AI Copilot',
    desc: 'Ask questions in plain English and get a grounded read of the current chain — every answer carries a machine-generated disclosure.',
    points: ['Context-aware', 'Disclosed by design'],
  },
]

export function ModulesSection() {
  return (
    <section id="platform" className="relative mx-auto max-w-[1200px] px-5 py-24 sm:py-28">
      <SectionHeading
        eyebrow="The platform"
        title={
          <>
            Everything you need to read
            <br className="hidden sm:block" /> the <span className="lp-gradient-text">derivatives tape</span>
          </>
        }
        subtitle="Strikfin is not a chart with indicators bolted on. Each module answers a specific question a derivatives trader asks during the session — and they all share one live data spine."
      />

      <div className="mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {MODULES.map((m, i) => (
          <Reveal key={m.title} delay={i * 60} className="h-full">
            <div
              className={`lp-card relative flex h-full flex-col overflow-hidden p-6 ${
                m.featured ? 'border-[#e2562a]/40 bg-gradient-to-b from-[#1b1310] to-[#0d0f14]' : ''
              }`}
            >
              <span className="lp-topline" />
              <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#e2562a]/25 bg-[#e2562a]/10 text-[#f0763f]">
                <m.Icon size={20} />
              </span>
              <h3 className="mt-5 text-lg font-semibold">{m.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--lp-muted)]">{m.desc}</p>
              {/* mt-auto pins the tag row to the card base so every card lines up */}
              <div className="mt-auto flex flex-wrap gap-2 pt-5">
                {m.points.map((p) => (
                  <Pill key={p}>{p}</Pill>
                ))}
              </div>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  )
}

/* ═══════════════════════════════════════════════════════════════
   OPTIONS LAB — the five tools, in detail.
   ═══════════════════════════════════════════════════════════════ */

const TOOLS: { Icon: LucideIcon; name: string; tag: string; desc: string }[] = [
  {
    Icon: Sigma,
    name: 'Gamma Exposure',
    tag: 'GEX',
    desc: 'Per-strike dealer gamma with Call Wall, Put Wall and the true zero-gamma flip level — solved from live implied vol, not a static table.',
  },
  {
    Icon: Target,
    name: 'Max Pain',
    tag: 'PIN',
    desc: 'The full pain curve across every candidate settlement, so you see how sharply the pin is defended — not just the single strike.',
  },
  {
    Icon: Scale,
    name: 'Put-Call Ratio',
    tag: 'PCR',
    desc: 'Intraday PCR, OI change and total OI as three aligned time series, overlaid on the tradable futures price.',
  },
  {
    Icon: BarChart3,
    name: 'Open Interest',
    tag: 'OI',
    desc: 'Grouped call/put OI with added-versus-lost encoding, spot and max-pain markers, and a scrubber back to the 09:15 open.',
  },
  {
    Icon: LineChart,
    name: 'Multi OI & Volume',
    tag: 'FLOW',
    desc: 'Track several strikes at once through the session — OI, volume and call-versus-put, against the current-month future.',
  },
]

export function ToolsSection() {
  return (
    <section id="tools" className="relative border-y border-white/6 bg-[var(--lp-bg-2)]">
      <div className="mx-auto max-w-[1200px] px-5 py-24 sm:py-28">
        <SectionHeading
          eyebrow="Options Lab"
          title={
            <>
              Five tools that read the <span className="lp-gradient-text">option chain</span>
            </>
          }
          subtitle="Every tool is built on the same session-anchored snapshot history, so numbers agree across screens — and each one reconstructs the 09:15 open, even if you opened the app at noon."
        />

        <div className="mt-14 space-y-3">
          {TOOLS.map((t, i) => (
            <Reveal key={t.name} delay={i * 50}>
              <div className="lp-card group relative flex flex-col gap-4 overflow-hidden p-5 sm:flex-row sm:items-center sm:gap-6 sm:p-6">
                <span className="lp-topline" />
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-[#f0763f] transition-colors group-hover:border-[#e2562a]/40 group-hover:bg-[#e2562a]/10">
                  <t.Icon size={21} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-base font-semibold">{t.name}</h3>
                    <span className="lp-mono rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[9px] font-medium tracking-wider text-[var(--lp-dim)]">
                      {t.tag}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--lp-muted)]">{t.desc}</p>
                </div>
                <ArrowRight
                  size={18}
                  className="hidden shrink-0 text-[var(--lp-dim)] transition-all group-hover:translate-x-1 group-hover:text-[#f0763f] sm:block"
                />
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ═══════════════════════════════════════════════════════════════
   BROKERS + ENGINE
   ═══════════════════════════════════════════════════════════════ */

const BROKERS = [
  { name: 'Fyers', note: 'API v3 · batched quotes' },
  { name: 'Zerodha Kite', note: 'Kite Connect · bulk quote' },
  { name: 'Nuvama', note: 'APIConnect · contract master' },
]

const ENGINE = [
  {
    Icon: Plug,
    title: 'Switch brokers without a restart',
    desc: 'Pick your data source in Settings and every screen reroutes instantly. Disconnecting keeps the token so you can switch straight back.',
  },
  {
    Icon: Clock,
    title: 'A session that remembers',
    desc: 'Index snapshots each minute and full option-chain snapshots through the session build the history the charts replay — with the 09:15 open reconstructed from day-over-day OI.',
  },
  {
    Icon: Cpu,
    title: 'Implied vol, solved properly',
    desc: 'Vendors ship no IV for Indian chains, so Strikfin inverts Black-76 against a forward derived from put-call parity at the strike nearest spot. Unrecoverable IV reads as “—”, never a fake zero.',
  },
  {
    Icon: Database,
    title: 'Built to survive a bad feed',
    desc: 'TTL caches, last-good fallback and per-vendor rate-limit guards. When a quote endpoint throttles, spot and futures are recovered from the option chain instead of going stale.',
  },
]

export function EngineSection() {
  return (
    <section id="engine" className="relative mx-auto max-w-[1200px] px-5 py-24 sm:py-28">
      <div className="grid gap-14 lg:grid-cols-2 lg:gap-16">
        <div>
          <SectionHeading
            align="left"
            eyebrow="Under the hood"
            title={
              <>
                Your broker. Your data.
                <br />
                <span className="lp-gradient-text">One terminal.</span>
              </>
            }
            subtitle="Connect the broker you already trade with. Strikfin reads market data through your own API session — keys are encrypted at rest and never leave your deployment."
          />

          <Reveal delay={120}>
            <div className="mt-8 space-y-2.5">
              {BROKERS.map((b) => (
                <div
                  key={b.name}
                  className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.03] px-4 py-3 transition-colors hover:border-[#e2562a]/30"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#e2562a]/12 text-[11px] font-bold text-[#f0763f]">
                    {b.name[0]}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">{b.name}</div>
                    <div className="lp-mono truncate text-[10px] text-[var(--lp-dim)]">{b.note}</div>
                  </div>
                  <Pill tone="up">
                    <Check size={9} /> Supported
                  </Pill>
                </div>
              ))}
            </div>
          </Reveal>
        </div>

        <div className="space-y-4">
          {ENGINE.map((e, i) => (
            <Reveal key={e.title} delay={i * 70}>
              <div className="lp-card relative overflow-hidden p-5">
                <span className="lp-topline" />
                <div className="flex items-start gap-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#f0763f]">
                    <e.Icon size={18} />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold">{e.title}</h3>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--lp-muted)]">
                      {e.desc}
                    </p>
                  </div>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ═══════════════════════════════════════════════════════════════
   HOW IT WORKS
   ═══════════════════════════════════════════════════════════════ */

const STEPS = [
  {
    Icon: Plug,
    title: 'Connect your broker',
    desc: 'Create an app with Fyers, Zerodha or Nuvama, paste the keys into Settings and authorise. The guided wizard hands you the redirect URI to copy across.',
  },
  {
    Icon: Activity,
    title: 'Strikfin starts listening',
    desc: 'From the opening bell, index and option-chain snapshots accrue automatically — building the intraday history every chart replays.',
  },
  {
    Icon: Radar,
    title: 'Trade the read, not the noise',
    desc: 'Walk the session on the scrubber, find where dealer gamma flips, see which strikes are being defended, then size the structure in Strategy Builder.',
  },
]

export function HowItWorksSection() {
  return (
    <section className="relative border-y border-white/6 bg-[var(--lp-bg-2)]">
      <div className="mx-auto max-w-[1200px] px-5 py-24 sm:py-28">
        <SectionHeading
          eyebrow="Getting started"
          title="Live in about five minutes"
          subtitle="No data vendor contract, no spreadsheet exports, no scraping. Bring the broker account you already have."
        />

        <div className="relative mt-14 grid gap-6 md:grid-cols-3">
          {/* connecting rule behind the steps */}
          <div className="pointer-events-none absolute left-0 right-0 top-[34px] hidden h-px bg-gradient-to-r from-transparent via-[#e2562a]/30 to-transparent md:block" />
          {STEPS.map((s, i) => (
            <Reveal key={s.title} delay={i * 110}>
              <div className="relative text-center md:text-left">
                <div className="mx-auto flex h-[68px] w-[68px] items-center justify-center rounded-2xl border border-[#e2562a]/25 bg-[var(--lp-bg-2)] text-[#f0763f] shadow-[0_0_40px_-16px_rgba(226,86,42,.8)] md:mx-0">
                  <s.Icon size={26} />
                </div>
                <div className="lp-mono mt-5 text-[11px] tracking-widest text-[var(--lp-dim)]">
                  STEP {String(i + 1).padStart(2, '0')}
                </div>
                <h3 className="mt-1.5 text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--lp-muted)]">{s.desc}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ═══════════════════════════════════════════════════════════════
   PRICING — mirrors the seeded `plans` table (price_inr in paise).
   ═══════════════════════════════════════════════════════════════ */

const PLANS = [
  {
    key: 'free',
    name: 'Free',
    price: '₹0',
    cadence: 'forever',
    blurb: 'Explore the terminal and learn the tools on delayed data.',
    features: ['1 watchlist', '3 alerts', 'Delayed market data', 'Core Options Lab tools', 'AI Copilot (limited)'],
    cta: 'Start free',
    featured: false,
  },
  {
    key: 'pro',
    name: 'Pro',
    price: '₹499',
    cadence: 'per month',
    blurb: 'For the active retail derivatives trader running the full session.',
    features: [
      'Live broker data',
      '25 watchlists · 100 alerts',
      'All five Options Lab tools',
      'Strategy Builder + Future Lab',
      'Full intraday snapshot history',
      '2 API keys',
    ],
    cta: 'Go Pro',
    featured: true,
  },
  {
    key: 'desk',
    name: 'Desk',
    price: '₹2,499',
    cadence: 'per month',
    blurb: 'For prop desks and teams sharing one analytical surface.',
    features: [
      'Everything in Pro',
      '200 watchlists · 1,000 alerts',
      'Team workspaces & roles',
      '10 API keys',
      'Priority support',
    ],
    cta: 'Choose Desk',
    featured: false,
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    price: 'Custom',
    cadence: 'talk to us',
    blurb: 'Self-hosted deployment with your own data and controls.',
    features: [
      'Unlimited everything',
      'Self-hosted / private cloud',
      'SSO & audit logging',
      'Custom broker integrations',
      'Dedicated onboarding',
    ],
    cta: 'Contact sales',
    featured: false,
  },
]

export function PricingSection() {
  return (
    <section id="pricing" className="relative mx-auto max-w-[1200px] px-5 py-24 sm:py-28">
      <SectionHeading
        eyebrow="Pricing"
        title="Priced like a tool, not a terminal lease"
        subtitle="Start free. Upgrade when live data earns its keep. Cancel whenever — no lock-in, no annual contract."
      />

      <div className="mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
        {PLANS.map((p, i) => (
          <Reveal key={p.key} delay={i * 70}>
            <div
              className={`relative flex h-full flex-col overflow-hidden rounded-2xl p-6 transition-transform duration-300 hover:-translate-y-1 ${
                p.featured
                  ? 'border border-[#e2562a]/50 bg-gradient-to-b from-[#1c1310] to-[#0d0f14] shadow-[0_24px_60px_-30px_rgba(226,86,42,.9)]'
                  : 'lp-card'
              }`}
            >
              {p.featured && (
                <span className="lp-mono absolute right-4 top-4 rounded-full bg-[#e2562a] px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wider text-white">
                  Popular
                </span>
              )}
              <h3 className="text-base font-semibold">{p.name}</h3>
              <div className="mt-4 flex items-baseline gap-1.5">
                <span className="lp-head text-4xl font-bold">{p.price}</span>
                <span className="text-xs text-[var(--lp-dim)]">{p.cadence}</span>
              </div>
              <p className="mt-3 text-[13px] leading-relaxed text-[var(--lp-muted)]">{p.blurb}</p>

              <ul className="mt-6 flex-1 space-y-2.5">
                {p.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5 text-[13px] text-[var(--lp-muted)]">
                    <Check size={14} className="mt-0.5 shrink-0 text-[#f0763f]" />
                    {f}
                  </li>
                ))}
              </ul>

              <Link
                to="/login"
                className={`lp-btn mt-7 w-full px-4 py-2.5 ${
                  p.featured ? 'lp-btn-primary' : 'lp-btn-ghost'
                }`}
              >
                {p.cta}
              </Link>
            </div>
          </Reveal>
        ))}
      </div>

      <Reveal delay={200}>
        <p className="mt-8 text-center text-xs text-[var(--lp-dim)]">
          Prices in INR, exclusive of applicable taxes. A broker account is required for live market data.
        </p>
      </Reveal>
    </section>
  )
}

/* ═══════════════════════════════════════════════════════════════
   FAQ
   ═══════════════════════════════════════════════════════════════ */

const FAQS = [
  {
    q: 'Is Strikfin a broker, or does it place trades?',
    a: 'No. Strikfin is an analytics terminal. It reads market data through your broker API session to build the charts and metrics — it does not place, modify or cancel orders, and it never touches your funds.',
  },
  {
    q: 'Which instruments are covered?',
    a: 'NIFTY 50, SENSEX and BANKNIFTY today, including their weekly and monthly option chains and current-month futures. The instrument master is data-driven, so new indices can be added without a code change.',
  },
  {
    q: 'What happens to my broker API keys?',
    a: 'They are encrypted at rest with a split key and are write-only from the interface — once saved, a secret is never returned to the browser, rendered or logged. You can revoke a broker at any time, which wipes the stored token entirely.',
  },
  {
    q: 'I opened the app at 1pm. Do I lose the morning?',
    a: 'No. Snapshots only accrue while the backend is running, so Strikfin reconstructs the 09:15 open from day-over-day OI change and prepends it. Your OI and PCR charts still start at the bell.',
  },
  {
    q: 'Does the AI Copilot give trading advice?',
    a: 'It does not, and it is not permitted to. Copilot explains what the current chain data shows, and every response carries a server-enforced disclosure that it is machine-generated and not investment advice.',
  },
  {
    q: 'Can I self-host it?',
    a: 'Yes — the Enterprise tier ships as Docker images with a compose file, migrations and backup/restore runbooks, so the whole stack runs inside your own infrastructure with your own database.',
  },
]

export function FaqSection() {
  return (
    <section id="faq" className="relative border-t border-white/6 bg-[var(--lp-bg-2)]">
      <div className="mx-auto max-w-[820px] px-5 py-24 sm:py-28">
        <SectionHeading
          eyebrow="FAQ"
          title="Questions, answered"
          subtitle="If something is still unclear, the docs go a lot deeper — or just ask us."
        />

        <div className="mt-12 space-y-3">
          {FAQS.map((f, i) => (
            <Reveal key={f.q} delay={i * 45}>
              <details className="lp-faq lp-card overflow-hidden">
                <summary className="flex items-center justify-between gap-4 p-5">
                  <span className="lp-head text-[15px] font-semibold">{f.q}</span>
                  <ChevronDown
                    size={17}
                    className="lp-faq-chevron shrink-0 text-[var(--lp-dim)]"
                  />
                </summary>
                <p className="px-5 pb-5 text-sm leading-relaxed text-[var(--lp-muted)]">{f.a}</p>
              </details>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ═══════════════════════════════════════════════════════════════
   FINAL CTA
   ═══════════════════════════════════════════════════════════════ */

export function CtaSection() {
  return (
    <section className="relative overflow-hidden px-5 py-24 sm:py-32">
      <div
        className="lp-aurora"
        style={{ width: 560, height: 360, left: '50%', top: '10%', marginLeft: -280, background: '#e2562a', opacity: 0.2 }}
      />
      <Reveal>
        <div className="relative mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#e2562a]/30 bg-[#e2562a]/10 px-3 py-1.5">
            <Sparkles size={13} className="text-[#f0763f]" />
            <span className="lp-mono text-[10px] uppercase tracking-widest text-[#f0763f]">
              Free to start
            </span>
          </span>
          <h2 className="mt-6 text-4xl font-bold leading-tight sm:text-5xl">
            Stop guessing where the <span className="lp-gradient-text">market is pinned</span>
          </h2>
          <p className="mx-auto mt-5 max-w-lg text-[15px] leading-relaxed text-[var(--lp-muted)]">
            Create an account, connect your broker, and see the session the way the option chain
            actually describes it.
          </p>
          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link to="/login" className="lp-btn lp-btn-primary w-full px-7 py-3.5 sm:w-auto">
              Get started free <ArrowRight size={16} />
            </Link>
            <a href="#platform" className="lp-btn lp-btn-ghost w-full px-7 py-3.5 sm:w-auto">
              Explore the platform
            </a>
          </div>
          <p className="mt-6 flex items-center justify-center gap-2 text-xs text-[var(--lp-dim)]">
            <ShieldCheck size={13} />
            No card required · Your broker keys stay encrypted and revocable
          </p>
        </div>
      </Reveal>
    </section>
  )
}
