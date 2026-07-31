# Strikfin

Strikfin is an institutional-grade market intelligence terminal for India's benchmark indices — **NIFTY 50, SENSEX, and BANK NIFTY** — that fuses options open-interest analytics, an Options Lab (five tools: Open Interest, Multi OI & Volume, Put-Call Ratio, Max Pain, Gamma Exposure), a multi-factor AI bias signal with outcome scoring, smart-money signal detection, FII/DII flow interpretation, news sentiment scoring, and an AI-grounded copilot into a single, real-time dashboard. Live quotes and OI stream over a multiplexed **WebSocket** (`/api/v1/ws`) rather than per-card polling. Charts run on Apache ECharts; the UI ships four themes (classic / warm / dark / terminal) and DB-backed per-user settings. All outputs carry a mandatory SEBI-aligned disclosure label; the platform is explicitly positioned as market intelligence, not investment advice.

> **Instruments are data, not code.** The set above lives in the DB-driven instrument master (`app/instruments/seed.py`, upserted on every startup) — adding an index or applying a SEBI lot-size change is a row edit and a restart, never a migration.

> **Multi-tenant ready.** A tenancy plane (organizations, roles/permissions, memberships, API keys, plans, subscriptions) and per-broker connections back a SaaS deployment path — see [SAAS_MIGRATION_NOTES.md](SAAS_MIGRATION_NOTES.md).

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Backend framework** | FastAPI 0.115.5 + Uvicorn 0.32.1 |
| **Database** | PostgreSQL 16+ (user/password auth) |
| **Cache** | Resilient facade — in-process by default, optional Redis (`redis-py`) with fail-fast + circuit-breaker fallback |
| **ORM** | SQLAlchemy 2.0 async + asyncpg |
| **Migrations** | Alembic 1.14 |
| **Auth** | JWT (python-jose) + bcrypt password hashing |
| **LLM (optional)** | OpenAI `gpt-4o-mini` or Anthropic `claude-sonnet-4-6` |
| **Market data** | Fyers API v3 (live) or built-in mock provider |
| **Real-time** | Native FastAPI WebSocket (`/api/v1/ws`) — server-side fan-out over the cached data facade |
| **Frontend framework** | React 19 + Vite 8 |
| **Routing** | React Router 7 |
| **State management** | Zustand 5 |
| **HTTP client** | Axios 1 |
| **Charts** | Apache ECharts (`echarts` + `echarts-for-react/esm/core`) |
| **Styling** | Tailwind CSS 4 (4-theme CSS-variable remap on `<html>`) |
| **Frontend tests** | Vitest 3 |
| **Language** | TypeScript 6 (frontend) · Python 3.11 (backend) |
| **Backend tooling** | uv (dependency + Python-version management; pinned to 3.11) |

---

## Quick Start

### Prerequisites

- [uv](https://docs.astral.sh/uv/) (manages Python + dependencies; installs Python 3.11 for you)
- Node.js 20+
- PostgreSQL 16+ (any edition; the community server is fine)
- A Postgres role/password and an empty database (e.g. `StrikfinDB`)

### 1. Clone & install backend

```bash
git clone <repo-url>
cd "Strikfin (ATT)/backend"
uv sync               # creates .venv with Python 3.11 and installs all locked deps
```

### 2. Configure environment

```bash
cp .env.example .env   # in backend/ — or create it manually; see ENVIRONMENT_VARIABLES.md
```

Minimum required `.env`:

```ini
SECRET_KEY=your-random-secret-here
DB_HOST=localhost
DB_PORT=5432
DB_NAME=StrikfinDB
DB_USER=postgres
DB_PASSWORD=your-postgres-password
MARKET_DATA_VENDOR=mock
LLM_PROVIDER=none
```

### 3. Run database migrations

```bash
uv run alembic upgrade head
```

### 4. Start the backend

```bash
uv run app.py        # prints the structured startup banner
```

Interactive API docs: <http://localhost:8000/api/docs>

### 5. Install & start the frontend

```bash
cd ../frontend
npm install
npm run dev
```

Frontend: <http://localhost:5173>

---

## Folder Structure

```
Strikfin (ATT)/
├── backend/                    # run uv from here
│   ├── app/
│   │   ├── api/v1/routers/     # FastAPI endpoint handlers
│   │   ├── brokers/            # Broker adapter boundary + encrypted connections
│   │   ├── core/               # Config, security, deps, cache, rate limit, banner
│   │   ├── db/                 # SQLAlchemy models + session
│   │   ├── domain/             # Pydantic request/response schemas
│   │   ├── engines/            # Pure-Python computation engines
│   │   ├── ingestion/          # Market-data providers (mock / Fyers) + scheduler
│   │   ├── instruments/        # DB-driven instrument master (seed / ref / snapshot)
│   │   ├── market_data/        # Expiry-rule engine + async market-data facade
│   │   ├── services/           # Orchestration layer (provider → engine → DB)
│   │   ├── tenancy/            # Orgs, memberships, roles, API keys
│   │   └── websocket/          # /ws route, channels, manager, publisher
│   ├── tests/unit/engines/     # Engine unit tests (currently empty stubs)
│   ├── tests/unit/services/    # Service unit tests (21 passing)
│   ├── alembic/versions/       # Database migrations (live history)
│   ├── app.py                  # Launcher — `uv run app.py`
│   ├── pyproject.toml          # Dependencies + Python pin (uv)
│   └── uv.lock                 # Locked dependency versions
├── frontend/
│   └── src/
│       ├── api/                # Typed API client + endpoint functions
│       ├── components/         # Reusable UI components
│       ├── pages/              # Page-level React components
│       ├── stores/             # Zustand state stores
│       └── lib/                # Hooks, formatters, live WS feed, pure math
│                               #   (gex.ts / maxpain.ts + __tests__)
└── docs/                       # This documentation set
```

---

## Documentation Index

| File | Contents |
|---|---|
**Core reference**

| File | Contents |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | 3-tier diagram, layering rules, provider abstraction, real-time WS layer |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | Full data dictionary, ER diagram, migration history, views |
| [API_REFERENCE.md](API_REFERENCE.md) | All REST endpoints + the WebSocket protocol, schemas, examples |
| [ENGINES.md](ENGINES.md) | Computation logic, formulas, weights, thresholds |
| [AI_COPILOT_AND_DISCLOSURE.md](AI_COPILOT_AND_DISCLOSURE.md) | Copilot grounding, LLM abstraction, SEBI disclosure |

**Operating the app**

| File | Contents |
|---|---|
| [SETUP.md](SETUP.md) | Step-by-step local setup, common errors |
| [RUNNING.md](RUNNING.md) | Day-to-day run & command reference (uv) |
| [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) | Every env var, purpose, example value |
| [TESTING.md](TESTING.md) | Test coverage, how to run tests, known gaps |
| [Fyers Data Linking.md](Fyers%20Data%20Linking.md) | Connecting the live Fyers feed + the daily token refresh |

**Design notes & history**

| File | Contents |
|---|---|
| [CHANGELOG.md](CHANGELOG.md) | Version history |
| [ROADMAP.md](ROADMAP.md) | Planned features, known limitations |
| [INSTRUMENT_LOTSIZE_EXPIRY_ARCHITECTURE.md](INSTRUMENT_LOTSIZE_EXPIRY_ARCHITECTURE.md) | Lot-size lifecycle + expiry-rule design (why a SEBI change is a one-row edit) |
| [BANKNIFTY_DASHBOARD_AND_MIGRATION_NOTES.md](BANKNIFTY_DASHBOARD_AND_MIGRATION_NOTES.md) | Adding BANK NIFTY; when an instrument needs a migration (it doesn't) |
| [SAAS_MIGRATION_NOTES.md](SAAS_MIGRATION_NOTES.md) | Multi-tenant SaaS migration plan and milestones |
| [Data archi.md](Data%20archi.md) | One-page trace of the live data path, broker → chart |
| [postgres_db_creation.sql](postgres_db_creation.sql) | Standalone from-scratch DB recreate — **reference only**, Alembic is the source of truth |
