# Roadmap

## Known TODOs from Codebase

Items explicitly noted in source code comments or docstrings as production gaps or future work:

### Data & Providers

- **FinBERT sentiment inference** — `routers/sentiment.py`: "In production this is replaced by FinBERT inference." The mock MD5 scorer is a deterministic placeholder.
- **LLM sentiment escalation** — `routers/sentiment.py`: "Escalate ambiguous / high-impact items to LLM." Step 4 of the production sentiment pipeline is not yet implemented.
- **VIX percentile from real 52-week history** — `engines/options_math.iv_percentile` / the signal pipeline use a linear approximation in place of a true rolling-window percentile.
- **Real FII rolling 5d/20d figures** — `routers/institutional.py`: "Mock rolling figures (real: queried from DB)." Currently approximated with random multipliers on the daily value.
- **Final NSDL/CDSL institutional data** — `routers/institutional.py`: All institutional data is currently marked `is_provisional=True`. NSDL/CDSL integration for final EOD figures is not implemented.
- **IV percentile from rolling 1-year IV history** — `engines/options_math.py`: "Production: percentile of current IV vs trailing 1-year IV series." Currently a linear proxy within [10, 25] band.
- **News API / RSS feed integration** — `providers/__init__.py`: News headlines and FII/DII data are mock-only; Fyers does not provide these. A real news ingestion pipeline is needed.
- **Extend caching to index snapshots** — the resilient cache facade (`core/cache.py`) is live and backs the options + options-lab read endpoints; `/index/*` endpoints are not cached yet and could be added the same router-level way.
- **Return_5d and range_compression from price history** — `services/signal_service.py`: "return_5d / range_compression need history not present in a single snapshot, so they default to honest neutral values." A rolling price history store is needed.
- **`ck_ocr_iv` constraint vs. IV=0 rows (RESOLVED)** — `option_chain_rows.ck_ocr_iv` allows `iv IS NULL OR iv > 0`. The Fyers provider now returns `None` for unrecoverable IV (recovered via Black-76 put-call parity), and the ingestion path never persists `iv = 0` — it stores `NULL`, so snapshots no longer fail with `CheckViolationError`.

### Compliance

- **Copilot interactions are not audited** — `POST /copilot/ask` writes no `AuditLog` row and persists neither the question, the grounding context, nor the answer. `audit_logs` is written **only** by `auth_service` (register / login / logout). An AI-generated answer therefore cannot be reproduced or reviewed after the fact. Needed before any regulated deployment: capture user, question, context, provider/model, and answer. See [AI_COPILOT_AND_DISCLOSURE.md](AI_COPILOT_AND_DISCLOSURE.md#audit-trail).

### Testing

- **Engine unit test implementations** — the three engine test files (`test_options_math.py`, `test_synthesizer.py`, `test_regime.py`) are still **empty (0 bytes)**. `test_regime.py` is orphaned (the regime engine was removed) and should be deleted or repurposed to cover `short_covering` / `outcome`. The engines are pure Python, so this is the cheapest coverage available.
- **Integration test suite** — No integration tests cover the full HTTP request → DB round trip.
- **WebSocket tests** — no coverage of channel validation, `1008` auth rejection, or publisher fan-out.

> Currently green: **21 backend pytest + 37 frontend vitest**. The populated backend suites are `test_expiry_rules` (9), `test_lot_freeze` (5), `test_pcr_series` (4), `test_options_lab_gex` (3); the client-side GEX and Max Pain math carry 32 of the 37 vitest tests. See [TESTING.md](TESTING.md).

### Infrastructure

- **Alembic (DONE)** — `alembic/env.py` is wired to the app models/URL and `alembic/versions/` holds a real 6-revision history (baseline → instrument columns → `broker_connections` → multi-tenant tables → user-profile/preferences → snapshot `lot_size` + `option_expiry_rule`, head `b7c41f9a2d05`). `uv run alembic upgrade head` builds the schema from scratch; in `APP_ENV=development` the backend runs it automatically at startup. `docs/postgres_db_creation.sql` is a reference recreate kept in sync; Alembic is the source of truth.

---

## Planned Features

<!-- TODO: confirm — add planned features here as they are agreed upon -->

### Recently Shipped

- [x] Resilient cache facade (in-process + optional Redis, fail-fast + circuit breaker) — `core/cache.py`
- [x] Instrument-aware dashboards (NIFTY ⇄ SENSEX) via the dedicated `/options/{id}/*` endpoints
- [x] Dashboard / tool auto-refresh polling (15–30 s `useFetch` intervals)
- [x] Single-use refresh-token coalescing (no reload-logout)
- [x] Removal of the standalone regime engine/service/router (bias folded into the synthesizer)
- [x] **Options Lab migrated to Apache ECharts** (Multi OI & Volume, Open Interest grouped bars, GEX, Max Pain) — axis tooltip, crosshair, legend toggles, zoom; never-remounted instance
- [x] **Price overlays plot current-month FUTURES** (`option_chain_snapshots.future_price`), not index spot
- [x] **IV via Black-76 put-call parity** — fixed CE-row IV showing 0.0%; unrecoverable IV → NULL / "—"
- [x] **Gamma Exposure (GEX) tool** — client-side math (`lib/gex.ts`), `GET /options-lab/gex-series/{id}`, walls / Net-GEX-Cross / zero-gamma flip, per-1%-move scaling matching StockMojo
- [x] **Settings persistence** — `user_preferences` + profile columns, `PATCH /auth/me`, `GET/PUT /me/preferences`, `GET /me/plan`; `usePreferences` store (chart tooltip + call/put scheme consumed)
- [x] **Four-theme system** (classic / warm / dark / terminal) via CSS-variable slate remap
- [x] **Multi-tenant plane** (orgs / roles / permissions / memberships / api_keys / plans / subscriptions) + `broker_connections` + DB-driven `instruments` master
- [x] **Alembic migrations live** (`env.py` wired, real version history) — `ck_ocr_iv` IV=0 bug resolved (persist NULL)
- [x] **Fyers `quotes()` throttle hardening** — one batched refresh + chain-derive fallback (`_spot_and_fut_from_chain`)
- [x] **Put-Call Ratio tool** — `GET /options-lab/pcr-series/{id}`, three stacked charts reusing `MultiLineChart`, client-side timeframe resampling
- [x] **Max Pain tool** — pain curve + sentiment donut, all math client-side in `lib/maxpain.ts` (no new endpoint — reuses `/options-lab/oi/{id}`)
- [x] **Real-time WebSocket layer** — `/api/v1/ws` with `quote:{id}` / `oi:{id}` channels, subscriber-gated publisher, one shared frontend socket (`liveFeed.ts`)
- [x] **Instrument-master lot-size / expiry lifecycle** — per-snapshot frozen `lot_size`, master-driven `option_expiry_rule` (weekly vs monthly), so a SEBI change is a one-row edit
- [x] **BANK NIFTY (instrument 3)** — seeded as data only; the whole Options Lab worked with zero per-tool changes

### Near-Term

- [ ] Unit tests for all engine functions (options_math, synthesizer, short_covering, outcome)
- [ ] VIX 52-week percentile from `index_live_data` rolling window
- [ ] Real 5d/20d FII rolling figures from `institutional_activity` table queries
- [ ] FinBERT inference integration for news sentiment scoring
- [ ] `news_feed` ingestion pipeline (NewsAPI or RSS)

### Medium-Term

- [ ] Extend the cache facade to `index_live_data` / `/index/*` endpoints
- [ ] Real NSDL/CDSL final institutional data integration (post 19:00 IST)
- [ ] Rolling IV history stored in DB for accurate IV percentile
- [ ] Historical price series for `return_5d`, `trend_strength`, and `range_compression` inputs
- [ ] Alert/notification system for AI-bias / signal changes

### Long-Term

- [ ] Full multi-tenant activation (RLS enforcement, per-org data isolation, billing) — the tenancy tables/plane exist; wire enforcement end-to-end
- [ ] Production deployment configuration (Docker, reverse proxy, HTTPS)
- [ ] **True broker streaming** — replace the WS publisher's poll loop with a Fyers streaming callback feeding `manager.broadcast(...)`. The fan-out architecture (route / channels / manager / frontend) is already built for this and would not change; only the source of the tick does.
- [ ] Backtesting harness for the synthesizer bias signal (using `signal_outcomes`)

---

## Known Limitations

| Limitation | Root Cause | Workaround |
|---|---|---|
| Mock data only for news and institutional flows even when `MARKET_DATA_VENDOR=fyers` | Fyers API does not provide news or EOD FII/DII data | Manual data entry or third-party news API integration |
| Fyers tokens expire daily | Fyers OAuth design | Run `/auth/fyers/login` flow or paste token via `/auth/fyers/token` each morning |
| Synthesizer `return_5d` / `range_compression`-style inputs use placeholder values | No rolling price history table | Add an `index_live_data` window query in `SignalService` |
| `atr_20` falls back to `spot × 0.015` | Real ATR **is** computed from broker candles (`options_math.atr` over `get_history`); the 1.5% proxy applies only when that history call is unavailable or fails (`signal_service._atr_or_proxy`) | None needed in the normal path — a live Fyers session yields real ATR |
| Smart-money signals not persisted to `smart_money_signals` table | Router computes and returns without DB write | Add DB persistence in a SmartMoneyService |
| `rolling_5d_fii_net` and `rolling_20d_fii_net` are random approximations | Mock provider, no DB history | Query `institutional_activity` for rolling sums |
| No production deployment docs | Not yet needed | Add Docker and Nginx config when deploying |
| **RLS policies exist but never enforce** | Migration `359a6ec8421d` enables RLS and creates the `_tenant_isolation` policies, and `core/deps.py` sets `app.tenant_id` transaction-locally — but Postgres does not apply RLS to a **superuser**, and the documented default `DB_USER` is `postgres` | Run the app as a non-superuser role without `BYPASSRLS`. Deployment change, not a code change. App-layer scoping is primary regardless |
| Copilot answers are not auditable | `routers/copilot.py` writes no `AuditLog` row; `audit_logs` is written only by `auth_service` | Persist question + context + provider/model + answer per call |

---

## Deployment Plans

<!-- TODO: confirm — document the intended production deployment target here -->

No production deployment configuration exists at this time. The application is currently designed for local single-machine use.

Likely future stack:
- Backend: Uvicorn behind Nginx or Azure App Service
- Database: Managed PostgreSQL (Azure Database for PostgreSQL / Amazon RDS) or self-hosted PostgreSQL
- Frontend: Static build served via Nginx or Azure Static Web Apps
- Environment: Docker Compose for local parity; Azure Container Apps or similar for production
