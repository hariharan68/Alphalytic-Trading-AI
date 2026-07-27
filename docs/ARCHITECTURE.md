# Architecture

## 3-Tier Overview

```
┌─────────────────────────────────────────────────────────────┐
│  FRONTEND  (React 19 / Vite)                                │
│  localhost:5173                                             │
│                                                             │
│  Pages: Dashboard · Advanced Dashboard · Options ·          │
│         Options Lab · Future Lab · Analyse · Option Chain ·  │
│         Smart Money · Institutional · All-in-One · Copilot · │
│         Settings                                            │
│  Charts: Apache ECharts (echarts-for-react/esm/core)        │
│  Themes: classic · warm · dark · terminal (CSS-var remap)   │
│  State: Zustand (authStore) · useTheme · usePreferences     │
│  HTTP:  Axios → /api/v1/* via proxy to :8000                │
└────────────────────────┬────────────────────────────────────┘
                         │ HTTP/JSON  (Bearer JWT)
┌────────────────────────▼────────────────────────────────────┐
│  BACKEND  (FastAPI / Uvicorn)                               │
│  localhost:8000                                             │
│                                                             │
│  Router → Service → Engine → Provider                       │
│  Resilient cache facade (Redis-ready, in-process fallback)  │
│  Background ingestion + signal-scoring loops                │
│  Swagger UI at /api/docs · ReDoc at /api/redoc              │
└────────────────────────┬────────────────────────────────────┘
                         │ SQLAlchemy async (asyncpg)
┌────────────────────────▼────────────────────────────────────┐
│  DATABASE  (PostgreSQL 16+)                                 │
│  User + password auth (credentials in .env)                 │
│  Default host: localhost:5432                               │
│  Database: StrikfinDB                                       │
└─────────────────────────────────────────────────────────────┘
```

---

## Backend Layer Responsibilities

### Router (`app/api/v1/routers/`)

- Receives HTTP request; validates path/query parameters using FastAPI type annotations.
- Instantiates the appropriate Service and delegates all work to it.
- Returns the Service's Pydantic schema directly.
- **Must not** contain business logic, raw SQL, or direct engine calls.
- **Must not** import from other routers.

### Service (`app/services/`)

- Orchestrates the full data pipeline: fetch from provider → compute via engine → persist to DB → return schema.
- Owns the transaction boundary (`await db.commit()`).
- Converts between raw provider dicts and typed engine dataclasses.
- **Must not** be called by another service.
- **Must not** contain pure math (move that to an engine).

### Engine (`app/engines/`)

- Pure Python functions and dataclasses.
- **Zero** imports from `app.db`, `app.api`, `app.ingestion`, or any network library.
- All inputs are plain scalars, lists, or dataclasses; all outputs are plain scalars, tuples, or dataclasses.
- Must be independently unit-testable without a database or network.
- Current engines: `options_math` (PCR, max-pain, OI walls, Black-76 greeks/IV, ATM-IV, IV-percentile, net-GEX, gamma-flip, writing posture, ATR/ADX/realized-vol), `synthesizer` (multi-factor bias signal), `short_covering` (post-noon recovery detector), `outcome` (signal-outcome R-multiple evaluation).
  > The earlier standalone `regime` engine/service/router has been removed; bias classification now lives in `synthesizer` and is surfaced through the `/signals` endpoints.

> **Client-side compute (Gamma Exposure).** The Options Lab GEX tool inverts the usual layer split: the backend ships **raw inputs** (`GET /options-lab/gex-series/{id}` → per-snapshot call/put OI + IV arrays, spot, `expiry_ts`, `risk_free`, `lot_size`) and **all GEX math runs in the browser** in the pure, unit-tested module `frontend/src/lib/gex.ts` (Black-Scholes gamma, per-strike dealer GEX, Call/Put walls, Net-GEX-Cross, zero-gamma flip, regime). It uses the industry-standard per-1%-move scaling `gamma·OI·lot·spot²·0.01` (matching StockMojo) — intentionally distinct from the backend `options_math.net_gex`. This keeps the scrubbable snapshot slider instant (no per-frame API calls).

### Provider (`app/ingestion/providers/`)

- Retrieves raw market data from an external source or generates mock data.
- Returns plain `dict` or `list[dict]` — no Pydantic, no SQLAlchemy.
- Selected at **runtime** by `app/market_data/vendor_state.get_active_vendor()` (mock / fyers / nuvama / kite), switchable without restart — not the import-time `settings.MARKET_DATA_VENDOR` (that is only the bootstrap default).
- **Must not** contain business logic or computation.

### DB Models (`app/db/models.py`)

- SQLAlchemy ORM table definitions only.
- All market tables are **append-only** — no UPDATE statements.
- The auth/config tables (`users`, `refresh_tokens`, `email_tokens`, `user_preferences`, `broker_connections`, `audit_logs`) and the multi-tenant plane (`organizations`, `memberships`, `roles`, `permissions`, `role_permissions`, `api_keys`, `plans`, `subscriptions`) are mutable.
- **Must not** contain domain logic.

> **Datetimes are naive UTC by design** — columns are `TIMESTAMP` (not `TIMESTAMPTZ`). Attach `timezone.utc` on read, strip on compare. IST is a fixed `timezone(timedelta(hours=5, minutes=30))`, never `ZoneInfo` (no IANA tzdata on the Windows dev box).

> **Migrations are live.** `alembic/versions/` now holds the real history (baseline `5a2843c19f71` → instrument columns → `broker_connections` → multi-tenant tables → user-profile/preferences `20afea002e7e`). `docs/postgres_db_creation.sql` is a standalone recreate kept in sync for reference, but **Alembic is the source of truth**.

### Schemas (`app/domain/schemas.py`)

- Pydantic v2 models for request validation and response serialization.
- No DB imports — pure data shapes.

---

## Provider Abstraction

The `app/ingestion/providers/__init__.py` module is the single dispatch point for all market-data access. Every function in it checks the **runtime** active vendor (`vendor_state.get_active_vendor()`) and lazily imports the correct provider:

```
# Switching brokers is a runtime action (no restart, no env change):
POST /market-data/source {"vendor":"fyers"}   # platform-admin only
# or Settings → Broker Connect. Persisted in broker_connections; the .env
# MARKET_DATA_VENDOR is only the first-boot default.
```

**Multi-broker (Fyers ↔ Nuvama ↔ Kite).** The active vendor is runtime state
(`vendor_state`, mirrored by the `broker_connections.meta.is_active_source` flag).
Choosing a broker deactivates the others (keeping their tokens for instant
switch-back) and reroutes all live data. Nuvama (`nuvama_provider`, `APIConnect`
SDK) and Kite (`kite_provider`, `kiteconnect` SDK) mirror the Fyers provider's
dict shapes, cache, and last-good/mock-fallback discipline (Kite uses an
`unavailable` sentinel instead of mock). The **market-data feed is a single
shared platform connection** — all tenants read it (per-user broker tokens are a
future phase). See `developementdocs/` for the runtime-switch design.

| Function | Mock | Fyers |
|---|---|---|
| `get_spot(instrument_id)` | Deterministic random data | Fyers quotes API |
| `get_option_chain(instrument_id)` | Generated synthetic chain | Fyers optionchain API (IV + greeks recovered locally via Black-76) |
| `get_futures(instrument_id)` | Synthetic futures | Rides the batched spot refresh (pre-filled `("futures", id)` cache) — never its own `quotes()` call |
| `get_history(instrument_id, days, resolution)` | Synthetic OHLC candles | Fyers history API (powers ATR/ADX/realized-vol) |
| `get_news_headlines(limit)` | Static fixture list | Mock only (no Fyers news feed) |
| `get_institutional_activity(date)` | Static fixture data | Mock only (no Fyers flow data) |

> The Fyers provider keeps a short in-process TTL cache (`_serve`) so a single dashboard fan-out collapses to one real Fyers call per instrument and never trips the API rate limit; on a live error it serves the last-good live value rather than reverting to mock.

> **`quotes()` throttle hardening.** All spot symbols + India VIX + current-month FUT symbols are fetched in **one batched `quotes()` call** (`_refresh_all_spots`, guarded once per 35 s by `_last_spot_refresh` + a threading lock). `get_futures` reads the pre-filled cache instead of firing its own call. When `quotes()` is rate-limited (HTTP 429), a **chain-derive fallback** (`_spot_and_fut_from_chain`) recovers the live spot (`ltp`) and near-month futures (`fp`) from the un-throttled option-chain API, tagged `source="fyers_chain"`. Only a genuine failure falls through to `mock_provider` (tell: `source == "mock_fallback"`, and the scheduler persists zero rows that session).

> **Note:** News headlines and FII/DII institutional activity are always sourced from the mock provider regardless of `MARKET_DATA_VENDOR`. Production integration with a news API or NSDL data feed is a planned roadmap item.

---

## Authentication Flow

```
POST /auth/login
  → AuthService validates credentials
  → Issues short-lived JWT access token (default 60 min)
  → Issues long-lived refresh token (default 30 days), stored HASHED in DB
  → Client stores refresh token in localStorage

Every protected request:
  → Authorization: Bearer <access_token>
  → deps.get_current_user_id() decodes JWT, returns user_id

Token rotation (single-use):
  POST /auth/refresh
  → Validates refresh token hash in DB
  → Revokes the old refresh token (sets revoked_at)
  → Issues a new access + refresh token pair
```

> **Refresh tokens are single-use.** Because the access token lives only in
> memory, every reload rebuilds the session from the stored refresh token. The
> frontend coalesces all refreshes through one in-flight promise
> (`refreshAccessTokenOnce` in `api/client.ts`; `restoreSession` in
> `lib/session.ts`) so concurrent callers — multiple 401s, the boot-time restore,
> or React StrictMode's double-invoked effects — share a single rotation instead
> of racing it (a race would 401 the second caller and bounce the user to login).

### Account lifecycle (email verification + password reset)

- **Register** creates an unverified user and emails a verification link
  (`email_tokens`, single-use SHA-256-hashed). `EMAIL_VERIFICATION_REQUIRED`
  (default off) controls whether unverified users can log in.
- **Password reset**: `POST /auth/forgot-password` (always 200, no account
  enumeration) → emailed link → `POST /auth/reset-password` sets the new hash and
  **revokes every refresh token** (logs out all sessions).
- Email is sent via SMTP when configured, else the link is logged; in dev without
  SMTP the API returns it as `dev_link`. Transport: `services/email_service.py`.
- Auth endpoints are rate-limited (`core/rate_limit.py`) — Redis-backed
  fixed-window shared across workers, with an in-process fallback + circuit
  breaker, keyed on the real client IP (`X-Forwarded-For` only when
  `TRUST_PROXY_HEADERS=true`).

---

## Tenant Isolation & Authorization

- **App-layer scoping is primary**: user/org queries filter by `user_id` / the
  server-resolved active org (`ctx.tenant_id`), never a client-supplied id.
- **RLS is defense-in-depth** (migration `c3f1a9b7e2d4`): policies on the
  user-owned tables (`broker_connections`, `refresh_tokens`, `user_preferences`,
  `audit_logs`) key on the `app.user_id` session var set per request in
  `get_tenant_context`; the org plane keys on `app.tenant_id`. Inert until the app
  runs under the non-superuser `strikfin_app` role — see
  `developementdocs/RLS_DEPLOYMENT.md`.
- **RBAC**: `require_permission` / `require_role` (org roles) and
  `require_platform_admin` (`PLATFORM_ADMIN_USER_IDS`) for shared-feed / broker
  operations. The market-data source is a shared platform concern, so switching /
  revoking it and changing broker credentials are platform-admin only.

---

## Compliance

- **SEBI disclaimer on every analytics surface** — one `<Disclosure/>` bar in the
  frontend `AppLayout` covers all authenticated pages; the Copilot keeps an extra
  AI-specific note.
- **AI disclosure is enforced server-side** — `copilot._ensure_disclosure`
  appends the disclosure to every answer (OpenAI / Anthropic / rule-based), never
  relying on the model.
- **Audit log** (`services/audit_service.py`, append-only `audit_logs`) records
  auth events **and** broker/credential/source changes (connect, disconnect,
  switch, revoke, credentials set/delete) with actor user id + IP.

---

## Observability (`core/logging.py`, `core/metrics.py`, `core/middleware.py`)

- **Structured logs**: every line carries `req=<request-id> user=<user-id>` from
  contextvars set by `RequestContextMiddleware` (which also times each request,
  emits an access log, and echoes `X-Request-ID`). Text or JSON (`LOG_JSON`).
- **Metrics** (in-process registry): `market_data_fallback_total{source}` (broker
  429/throttle proxy), `ws_active_connections` + connect/disconnect counters,
  `ingest_last_tick_epoch` heartbeat, HTTP request/error counters. Exposed at
  `GET /metrics` (platform-admin).
- **Health**: `GET /health` (liveness), `/health/ready` (DB + Redis; 503 if DB
  down), `/health/detailed` (platform-admin — vendor, ingestion tick age, WS
  counts).

---

## Deployment (`docker-compose.yml`, `*/Dockerfile`, `.github/workflows/ci.yml`)

- **Docker**: backend (uv/Python 3.11) + frontend (Vite build → nginx that also
  proxies `/api`+WS+`/health`) + Postgres + Redis, one `docker compose up --build`.
- **Migrations decoupled from app boot** (production): the entrypoint runs
  `alembic upgrade head` when `RUN_MIGRATIONS=true`, or a one-off job for
  multi-replica. Dev still auto-migrates on startup.
- **CI**: GitHub Actions runs pytest + `alembic upgrade head` on a real Postgres
  service, plus frontend typecheck/build/vitest.
- Runbooks: `developementdocs/DEPLOYMENT.md`, `BACKUP_DR.md` (pg_dump + PITR),
  `BROKER_REAUTH_RUNBOOK.md`.

---

## Data Flow: A Single Request (e.g. GET /options/1/metrics)

```
HTTP GET /api/v1/options/1/metrics
  ↓
routers/options.py: options_metrics(instrument_id=1)
  ↓ cache.get_json("opt:metrics:1")           ← resilient cache (see below)
  │   hit  → return cached dict
  │   miss ↓
  OptionsService.get_latest_metrics(1, persist=False)
  ↓ calls
  providers.get_spot(1)          → spot dict
  providers.get_option_chain(1)  → chain dict with rows[]
  ↓ computes (engines/options_math.py)
  pcr_oi · max_pain · oi_walls · atm_strike · atm_iv ·
  iv_percentile · net_gex · gamma_flip · writing_posture
  ↓ builds
  OptionsMetrics Pydantic schema
  ↓ cache.set_json("opt:metrics:1", data, ttl=CACHE_TTL_METRICS)
  ↓ returns JSON response
```

Read endpoints are cached at the **router** and pass `persist=False`; the only
writer of history rows is the background scheduler (`persist=True`). This keeps
a dashboard poll from triggering per-request INSERTs.

---

## Caching Layer (`app/core/cache.py`)

A single resilient facade (`cache.get_json` / `cache.set_json` / `make_key`)
backs every hot read endpoint (`/options/{id}/metrics`, `/options/{id}/chain`,
`/options-lab/oi/{id}`, `/options-lab/oi-series/{id}`, `/options-lab/gex-series/{id}`).

- **Redis-ready, zero code change.** Leave `REDIS_URL` empty for the built-in
  in-process TTL cache; set it for a shared Redis cache across workers.
- **Correct in every Redis state.** The Redis client is configured to fail fast
  (sub-second connect timeout, no retries). On any Redis error a circuit breaker
  trips and the facade serves from the in-process cache for `REDIS_COOLDOWN`
  (30 s) before re-probing — a down/slow Redis can never add latency to a
  request. Every write is also mirrored to the in-process cache, so the fallback
  is always warm. Running Redis is an optimization, not a dependency.
- TTLs come from `CACHE_TTL_METRICS` / `CACHE_TTL_CHAIN` / `CACHE_TTL_OI`
  (default 30 s, aligned with the UI poll interval).

---

## Background Ingestion & Signal Scoring (`app/ingestion/scheduler.py`)

Two asyncio loops start in the app lifespan when `INGEST_ENABLED=true`:

- **Index loop** — snapshots `index_live_data` every `INGEST_INTERVAL_SECONDS`
  (default 60 s) and persists a full option-chain snapshot roughly every 5 min
  (these power real ATR/ADX/IV-percentile history and the Options Lab intraday
  curves).
- **Scorer loop** — re-scores open AI signals against realised price every
  `SCORER_INTERVAL_SECONDS` (default 900 s) via the `outcome` engine.

Both are gated to NSE/BSE cash hours when `INGEST_MARKET_HOURS_ONLY=true`.

---

## Frontend Route Map

Instrument selection (NIFTY 50 / SENSEX) is held in the `?inst=` query param via
the `useInstrument` hook, so it survives reloads and stays in sync across pages.

| URL path | Page component | Primary API call(s) |
|---|---|---|
| `/` | `LoginPage` | `POST /auth/login`, `POST /auth/register` |
| `/verify-email` | `VerifyEmailPage` | `POST /auth/verify-email` |
| `/forgot-password` | `ForgotPasswordPage` | `POST /auth/forgot-password` |
| `/reset-password` | `ResetPasswordPage` | `POST /auth/reset-password` |
| `/dashboard` | `DashboardPage` | `GET /dashboard` + `GET /options/{id}/metrics` + `GET /options/{id}/chain` |
| `/advanced-dashboard` | `AdvancedDashboardPage` | `GET /dashboard` + `GET /index/{id}/futures` + `GET /options/{id}/metrics` |
| `/options` | `OptionsPage` | `GET /options/{id}/metrics`, `GET /options/{id}/chain` |
| `/option-chain` | `OptionChainPage` | `GET /options/{id}/chain` |
| `/options-lab` | `OptionsLabPage` (tool via `?tool=`) | `GET /options-lab/oi/{id}`, `GET /options-lab/oi-series/{id}`, `GET /options-lab/gex-series/{id}` |
| `/future-lab` | `FutureLabPage` | `GET /index/{id}/futures`, `GET /future-lab/price-oi/{id}` |
| `/analyse` | `AnalysePage` | `GET /sentiment/{id}`, `GET /index/{id}/short-covering` |
| `/all-in-1` | `AllInOnePage` | aggregate of the above |
| `/smart-money` | `SmartMoneyPage` | `GET /smart-money/{id}` |
| `/institutional` | `InstitutionalPage` | `GET /institutional` |
| `/copilot` | `CopilotPage` | `POST /copilot/ask` |
| `/settings` | `SettingsPage` | `GET/PATCH /auth/me`, `GET/PUT /me/preferences`, `GET /me/plan`, `GET /auth/fyers/status` |
| (navbar) | `InstrumentSearch` | `GET /instruments/search` |

> **Options Lab tools** are selected by the `?tool=<slug>` query param on one page:
> `open-interest`, `multi-oi-volume`, `multistrike-oi`, `put-call-ratio`, `max-pain`,
> `gamma-exposure`. Instrument stays in `?inst=`.

> **Settings preferences** are seeded into the `usePreferences` store at login
> (mirrors `useTheme`). Two chart prefs are consumed live: `show_chart_tooltip`
> (ECharts tooltip on/off) and `call_put_scheme` (classic/inverted call-put colours).

> The standalone `/dashboard` aggregate carries options + chain for **both**
> NIFTY and SENSEX (`nifty_options`/`sensex_options`,
> `nifty_option_chain`/`sensex_option_chain`); for guaranteed instrument-aware
> data the dashboards also fetch the dedicated `/options/{id}/*` endpoints keyed
> on the selected instrument.
