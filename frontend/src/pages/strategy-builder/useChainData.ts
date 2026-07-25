// Broker-data wiring for the Strategy Builder. Combines the live option chain,
// options metrics, index snapshot, futures, and the OI-Lab view (for expiry +
// per-strike OI overlay) with the instrument catalog (lot size / strike step)
// into one strongly-typed model the builder + analytics consume. Auto-refreshes
// on the standard 30s cadence (README §6.10) and exposes the last-updated time.

import { useMemo } from 'react'
import {
  getFutures,
  getOILabView,
  getOptionsChain,
  getOptionsMetrics,
  getSnapshot,
} from '../../api/endpoints'
import type {
  FuturesSnapshot,
  IndexSnapshot,
  InstrumentId,
  OILabView,
  OptionChainRow,
  OptionsMetrics,
} from '../../api/endpoints'
import { useFetch } from '../../lib/useFetch'
import { useInstrumentMeta } from '../../lib/useInstruments'
import { yearsBetween, DEFAULT_RISK_FREE, type OptType } from '../../lib/strategy'

const REFRESH_MS = 30_000

export interface StrikeQuote {
  strike: number
  ceLtp: number | null
  peLtp: number | null
  ceOi: number | null
  peOi: number | null
  ceOiChg: number | null
  peOiChg: number | null
  iv: number | null
}

export interface ChainData {
  instrument: InstrumentId
  loading: boolean
  refreshing: boolean
  error: string | null
  refetch: () => void
  lastUpdated: Date | null

  spot: number
  prevClose: number | null
  changePct: number
  futures: number | null
  futuresChangePct: number
  vix: number | null
  atmStrike: number
  atmIv: number
  maxPain: number | null
  pcr: number | null
  lotSize: number
  strikeStep: number
  riskFree: number

  /** Nearest expiry ISO date (yyyy-mm-dd), then synthetic next for calendars. */
  expiries: string[]
  /** Calendar years to the nearest expiry (15:30 IST). */
  tYears: number

  strikes: number[]
  quoteAt: (strike: number, type: OptType) => { price: number; iv: number | null }
  /** Per-strike OI (for the payoff-chart overlay), sorted ascending. */
  strikeQuotes: StrikeQuote[]
}

/** Nearest listed strike to a price. */
function nearestStrike(strikes: number[], price: number): number {
  if (!strikes.length) return Math.round(price / 50) * 50
  return strikes.reduce((b, s) => (Math.abs(s - price) < Math.abs(b - price) ? s : b), strikes[0])
}

/** Add `days` to an ISO date (yyyy-mm-dd), returning the same ISO shape. */
function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00+05:30`)
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

export function useChainData(instrument: InstrumentId): ChainData {
  const meta = useInstrumentMeta(instrument)

  const chain = useFetch<OptionChainRow[]>(
    () => getOptionsChain(instrument),
    [instrument],
    { intervalMs: REFRESH_MS },
  )
  const metrics = useFetch<OptionsMetrics>(
    () => getOptionsMetrics(instrument),
    [instrument],
    { intervalMs: REFRESH_MS },
  )
  const snapshot = useFetch<IndexSnapshot>(
    () => getSnapshot(instrument),
    [instrument],
    { intervalMs: REFRESH_MS },
  )
  const futures = useFetch<FuturesSnapshot>(
    () => getFutures(instrument),
    [instrument],
    { intervalMs: REFRESH_MS },
  )
  const oiView = useFetch<OILabView>(
    () => getOILabView(instrument),
    [instrument],
    { intervalMs: REFRESH_MS },
  )

  return useMemo<ChainData>(() => {
    const rows = chain.data ?? []
    const m = metrics.data
    const snap = snapshot.data
    const fut = futures.data
    const oi = oiView.data

    // ── Per-strike quote map from the flat chain rows ──
    const byStrike = new Map<number, StrikeQuote>()
    const get = (k: number): StrikeQuote => {
      let q = byStrike.get(k)
      if (!q) {
        q = { strike: k, ceLtp: null, peLtp: null, ceOi: null, peOi: null, ceOiChg: null, peOiChg: null, iv: null }
        byStrike.set(k, q)
      }
      return q
    }
    for (const r of rows) {
      const q = get(r.strike)
      if (r.type === 'CE') {
        q.ceLtp = r.ltp ?? null
        q.ceOi = r.oi ?? null
        q.ceOiChg = r.oi_change ?? null
      } else {
        q.peLtp = r.ltp ?? null
        q.peOi = r.oi ?? null
        q.peOiChg = r.oi_change ?? null
      }
      if (r.iv != null && r.iv > 0) q.iv = r.iv
    }
    // Merge OI from the OI-Lab view (fuller chain + open-interest history) where
    // the flat chain lacked a strike.
    if (oi) {
      for (const s of oi.strikes) {
        const q = get(s.strike)
        if (q.ceOi == null) q.ceOi = s.call_oi_now
        if (q.peOi == null) q.peOi = s.put_oi_now
        if (q.ceOiChg == null) q.ceOiChg = s.call_oi_chg
        if (q.peOiChg == null) q.peOiChg = s.put_oi_chg
      }
    }

    const strikeQuotes = [...byStrike.values()].sort((a, b) => a.strike - b.strike)
    const strikes = strikeQuotes.map((q) => q.strike)

    const spot = m?.spot ?? snap?.last_price ?? oi?.spot ?? 0
    const atmStrike = m?.atm_strike ?? oi?.atm_strike ?? nearestStrike(strikes, spot)
    const atmIv = m?.atm_iv ?? (byStrike.get(atmStrike)?.iv ?? 0)

    // Strike step: catalog value, else the smallest positive gap in the chain.
    let strikeStep = meta?.strike_step ?? 0
    if (!strikeStep && strikes.length > 1) {
      let min = Infinity
      for (let i = 1; i < strikes.length; i++) min = Math.min(min, strikes[i] - strikes[i - 1])
      strikeStep = Number.isFinite(min) && min > 0 ? min : 50
    }
    if (!strikeStep) strikeStep = 50

    const lotSize = oi?.lot_size ?? meta?.lot_size ?? 50

    const expiryDate = oi?.expiry_date ?? null
    const expiries = expiryDate ? [expiryDate, addDaysISO(expiryDate, 7)] : []
    const nowIso = new Date().toISOString()
    const tYears = expiryDate ? yearsBetween(nowIso, `${expiryDate}T15:30:00+05:30`) : 0

    const quoteAt: ChainData['quoteAt'] = (strike, type) => {
      const q = byStrike.get(strike)
      if (type === 'FUT') return { price: fut?.last_price ?? spot, iv: null }
      if (!q) return { price: 0, iv: atmIv || null }
      const price = type === 'CE' ? q.ceLtp : q.peLtp
      return { price: price ?? 0, iv: q.iv ?? (atmIv || null) }
    }

    const times = [chain.data, metrics.data, snapshot.data, oiView.data].some(Boolean)
      ? new Date()
      : null

    return {
      instrument,
      loading: chain.loading || metrics.loading || snapshot.loading,
      refreshing:
        chain.refreshing || metrics.refreshing || snapshot.refreshing || futures.refreshing || oiView.refreshing,
      error: chain.error || metrics.error || snapshot.error,
      refetch: () => {
        chain.refetch()
        metrics.refetch()
        snapshot.refetch()
        futures.refetch()
        oiView.refetch()
      },
      lastUpdated: times,

      spot,
      prevClose: snap?.prev_close ?? null,
      changePct: snap?.change_pct ?? 0,
      futures: fut?.last_price ?? null,
      futuresChangePct: fut?.change_pct ?? 0,
      vix: snap?.india_vix ?? null,
      atmStrike,
      atmIv,
      maxPain: m?.max_pain ?? oi?.max_pain ?? null,
      pcr: m?.pcr_oi ?? oi?.pcr_oi ?? null,
      lotSize,
      strikeStep,
      riskFree: DEFAULT_RISK_FREE,

      expiries,
      tYears,

      strikes,
      quoteAt,
      strikeQuotes,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    instrument,
    meta,
    chain.data, chain.loading, chain.refreshing, chain.error,
    metrics.data, metrics.loading, metrics.refreshing, metrics.error,
    snapshot.data, snapshot.loading, snapshot.refreshing, snapshot.error,
    futures.data, futures.refreshing,
    oiView.data, oiView.refreshing,
  ])
}
