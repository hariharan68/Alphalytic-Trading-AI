# Data Architecture — one-page trace

How a real number gets from the broker to a chart. Two paths: the **persisted
REST path** (history-backed tools) and the **live WebSocket path** (dashboard
tiles). Both read through the same provider + cache layer.

---

## 1. Persisted path — broker → Postgres → REST → chart

```
Fyers (broker)
     │  live REST calls: quotes (batched), option chain
     ▼
app/ingestion/providers/fyers_provider.py   ← vendor-specific client
     │  (selected via MARKET_DATA_VENDOR=fyers in .env,
     │   routed through providers/__init__.py so it's swappable)
     │  short TTL cache + last-good fallback; one batched quotes() call
     │  covers all spots + India VIX + current-month futures
     ▼
app/ingestion/scheduler.py   — background asyncio loop, runs inside FastAPI's lifespan
     │  gated to 09:15–15:30 IST when INGEST_MARKET_HOURS_ONLY=true
     │
     ├─ every INGEST_INTERVAL_SECONDS (default 60s): _snapshot_index()
     │      → writes ONE row to IndexLiveData (spot price tick + VIX)
     │
     └─ every ~5 min: _snapshot_options()
            → OptionsService.get_latest_metrics(persist=True)
            → writes ONE OptionChainSnapshot + ~120-170 OptionChainRow
              (one row per strike×CE/PE) to Postgres
            → the snapshot freezes future_price and lot_size as captured
     ▼
PostgreSQL  (option_chain_snapshots, option_chain_rows, index_live_data)
     ▼
app/services/options_lab_service.py → get_oi_series() / get_pcr_series() / get_gex_series()
     │  reads snapshots for the trading session, groups by strike,
     │  ranks by OI/volume, prepends the synthetic 09:15 open when the
     │  session started late, appends the 15:30 close
     ▼
GET /api/v1/options-lab/oi-series/{id}     (REST; cached, CACHE_TTL_OI)
     ▼
frontend/src/api/endpoints.ts → getOILabSeries()
     ▼
frontend/src/lib/useFetch.ts   — polls this endpoint every 15s (intervalMs)
     ▼
MultiOiVolumeTool.tsx → MultiLineChart.tsx  (Apache ECharts, never remounted —
     updates go through setOption(..., { replaceMerge: ['series'] }) so
     dataZoom windows and legend selections survive each poll)
```

> **Snapshots only accrue while the backend is running**, so a mid-session start
> leaves a morning gap. The services reconstruct the 09:15 open from the
> day-over-day `oi_change` (`open_oi = oi − oi_change`) rather than anchoring the
> chart to a late first snapshot.

---

## 2. Live path — broker → WebSocket → tile

```
providers (same cached facade as above)
     ▼
app/websocket/snapshots.py → fetch_channel_payload("quote:1")
     ▼
app/websocket/publisher.py — background loop, every WS_PUBLISH_INTERVAL_SECONDS
     │  (default 3s). Only polls channels that currently have subscribers.
     ▼
app/websocket/manager.py → broadcast to that channel's sockets
     ▼
WS /api/v1/ws?token=<jwt>          channels: quote:{id} · oi:{id}
     ▼
frontend/src/lib/liveFeed.ts   — ONE shared socket for the whole app
     ▼
frontend/src/lib/useLiveQuotes.ts  — subscribes a set of instrument ids
     ▼
DashboardPage.tsx tiles (NIFTY 50 · SENSEX · BANK NIFTY · India VIX)
```

Because the publisher reads the **cached** facade, the WebSocket adds no extra
broker calls — it cannot contribute to a Fyers rate-limit trip. It is fan-out
over polling, not a broker stream; swapping in a true Fyers stream later means
feeding `manager.broadcast(...)` from the stream callback, with no route,
manager, or frontend change.

---

## 3. Client-side math

Two Options Lab tools deliberately invert the usual split — the backend ships
**raw inputs**, the browser does the math:

| Tool | Endpoint (raw inputs) | Math module |
|---|---|---|
| Gamma Exposure | `GET /options-lab/gex-series/{id}` | `frontend/src/lib/gex.ts` |
| Max Pain | `GET /options-lab/oi/{id}` (reused) | `frontend/src/lib/maxpain.ts` |

This keeps the snapshot slider instant — scrubbing recomputes locally instead of
firing an API call per frame. Both modules are pure and unit-tested (32 of the
37 vitest tests).
