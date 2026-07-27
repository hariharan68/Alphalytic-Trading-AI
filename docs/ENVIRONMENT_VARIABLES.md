# Environment Variables

All settings are loaded from the `backend/.env` file via `pydantic-settings`. The canonical source of truth is `backend/app/core/config.py`. Every module imports `settings` from there — direct `os.environ` reads are not allowed anywhere else in the codebase.

Case-insensitive. Extra variables in `.env` are silently ignored.

---

## Application

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `APP_NAME` | `Strikfin` | No | No | Display name (used in logs + health endpoint) |
| `APP_VERSION` | `1.0.0` | No | No | Version string shown in the startup banner and OpenAPI |
| `APP_ENV` | `development` | No | No | `development` (auto-creates tables + seeds instruments) or `production` (Alembic-managed) |
| `DEBUG` | `False` | No | No | Enables verbose app logging |
| `SQL_ECHO` | `False` | No | No | Logs every SQL statement. Decoupled from `DEBUG` so app debug logs don't drown in raw SQL |

> **Migrations & `APP_ENV`.** In `development` the app runs `alembic upgrade head`
> on startup for convenience. In `production` it does **not** — migrations are a
> deliberate deploy step (the Docker entrypoint runs them when `RUN_MIGRATIONS=true`,
> or run them as a one-off job). See `developementdocs/DEPLOYMENT.md`.

---

## Logging / Observability

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `LOG_LEVEL` | `INFO` | No | No | `DEBUG`/`INFO`/`WARNING`/`ERROR` (ignored when `DEBUG=true`, which forces DEBUG) |
| `LOG_JSON` | `False` | No | No | `true` → one JSON object per log line (for Loki/ELK); `false` → human text |

Every log line is stamped with `req=<request-id> user=<user-id>` via the
`RequestContextMiddleware` + contextvars (`core/logging.py`, `core/log_context.py`).
Health/metrics endpoints need no env: `GET /health` (liveness), `/health/ready`
(DB+Redis), `/health/detailed` & `/metrics` (platform-admin only).

---

## Auth / JWT

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `SECRET_KEY` | — | **Yes** | **Yes** | HMAC secret for JWT signing. Min 32 random characters. |
| `ALGORITHM` | `HS256` | No | No | JWT signing algorithm |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `60` | No | No | Access token lifetime in minutes |
| `REFRESH_TOKEN_EXPIRE_DAYS` | `30` | No | No | Refresh token lifetime in days |

**Generate a secret key:**
```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

---

## Platform Administration

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `PLATFORM_ADMIN_USER_IDS` | `""` | No | No | CSV of user ids allowed to switch/revoke the **shared** market-data source and change broker credentials. Empty = those endpoints are **locked for everyone** (secure default). |

The active market-data source is a shared platform feed every tenant reads, so
changing it is a platform operation — gated to these ids (see
`require_platform_admin`). The single operator should set their own user id, e.g.
`PLATFORM_ADMIN_USER_IDS=1`.

---

## Auth Lifecycle (email verification / password reset)

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `APP_BASE_URL` | `http://localhost:5173` | No | No | Public **frontend** URL used to build emailed links (`/verify-email?token=…`, `/reset-password?token=…`). No trailing slash. |
| `EMAIL_VERIFICATION_REQUIRED` | `False` | No | No | When `true`, unverified users cannot log in. Keep `false` until email delivery is proven. |
| `EMAIL_VERIFY_TTL_HOURS` | `24` | No | No | Verification link lifetime |
| `PASSWORD_RESET_TTL_MINUTES` | `60` | No | No | Reset link lifetime |

Endpoints: `POST /auth/verify-email`, `/auth/verify-email/resend`,
`/auth/forgot-password`, `/auth/reset-password`. New sign-ups start unverified;
existing users were backfilled verified. In development **without SMTP**, the API
returns the link as `dev_link` so the flow is testable without a mailer (never in
production).

---

## Email (SMTP)

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `SMTP_HOST` | `""` | No | No | Empty (dev) = emails aren't sent, the link is logged. Set to deliver mail. |
| `SMTP_PORT` | `587` | No | No | SMTP port |
| `SMTP_USER` | `""` | No | No | SMTP username (if the server requires auth) |
| `SMTP_PASSWORD` | `""` | No | **Yes** | SMTP password |
| `SMTP_FROM` | `Strikfin <no-reply@strikfin.local>` | No | No | From header |
| `SMTP_STARTTLS` | `True` | No | No | Use STARTTLS |

---

## Database

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `DB_HOST` | `localhost` | No | No | PostgreSQL server host |
| `DB_PORT` | `5432` | No | No | PostgreSQL server port |
| `DB_NAME` | `StrikfinDB` | No | No | Database name |
| `DB_USER` | `postgres` | **Yes** | No | PostgreSQL role/username |
| `DB_PASSWORD` | — | **Yes** | **Yes** | Password for `DB_USER` |

The `DATABASE_URL` property is assembled at runtime:
```
postgresql+asyncpg://{DB_USER}:{DB_PASSWORD}@{DB_HOST}:{DB_PORT}/{DB_NAME}
```

Authentication uses a standard Postgres role + password (no Windows/ODBC). The async `asyncpg` driver is used — no ODBC driver needs to be installed.

**Multiple Postgres versions note:** if you have more than one Postgres server installed, they listen on different ports (commonly `5432` and `5433`). Set `DB_PORT` to match the instance that holds `StrikfinDB`.

---

## Market Data Provider

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `MARKET_DATA_VENDOR` | `mock` | No | No | **Bootstrap default only**: `mock` \| `fyers` \| `nuvama` \| `kite`. |

`mock` is safe for all development and testing. **The LIVE active vendor is
runtime state** (`app/market_data/vendor_state.py`, persisted in
`broker_connections`) and is switched without a restart via
`POST /market-data/source` (platform-admin only) or Settings → Broker Connect.
This env value only seeds the choice on first boot when nothing is stored yet.
Switching between Fyers/Nuvama/Kite reroutes all live data at once.

The DB is accessed via a standard Postgres role. **RLS defense-in-depth** is
prepared (migration `c3f1a9b7e2d4` adds policies on the user-owned tables + a
non-superuser `strikfin_app` role); it stays inert until you run the app under
that role. To activate, set `DB_USER=strikfin_app` after granting it a login —
see `developementdocs/RLS_DEPLOYMENT.md`.

---

## Cache (Redis-ready)

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `REDIS_URL` | `""` | No | No | Empty = built-in in-process TTL cache. Set (e.g. `redis://localhost:6379/0`) for a shared Redis hot cache across workers |
| `CACHE_TTL_METRICS` | `30` | No | No | TTL (s) for `/options/{id}/metrics` |
| `CACHE_TTL_CHAIN` | `30` | No | No | TTL (s) for `/options/{id}/chain` |
| `CACHE_TTL_OI` | `30` | No | No | TTL (s) for Options Lab OI view + multi-strike series |

Redis is **optional**. The cache facade fails fast and falls back to the
in-process cache if Redis is unreachable, so a missing/down Redis never slows or
breaks a request (see [ARCHITECTURE.md](ARCHITECTURE.md#caching-layer-appcorecachepy)).

---

## Background Ingestion & Signal Scoring

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `INGEST_ENABLED` | `True` | No | No | Master switch for the background ingestion + scoring loops |
| `INGEST_INTERVAL_SECONDS` | `60` | No | No | Index snapshot cadence (option chain persists ~every 5 min) |
| `INGEST_MARKET_HOURS_ONLY` | `True` | No | No | Skip nights/weekends (NSE/BSE cash hours, IST) |
| `SCORER_INTERVAL_SECONDS` | `900` | No | No | Re-score open AI signals every N seconds |
| `SIGNAL_EVAL_HORIZON_HOURS` | `6` | No | No | Hold horizon before a signal is settled/EXPIRED |
| `SIGNAL_PERSIST_MIN_INTERVAL_MINUTES` | `5` | No | No | Dedupe: minimum gap between same-bias signal rows |

---

## LLM (AI Copilot)

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `LLM_PROVIDER` | `none` | No | No | `openai`, `anthropic`, or `none` |
| `OPENAI_API_KEY` | `""` | No | **Yes** | Required when `LLM_PROVIDER=openai` |
| `ANTHROPIC_API_KEY` | `""` | No | **Yes** | Required when `LLM_PROVIDER=anthropic` |

When `LLM_PROVIDER=none`, the copilot uses the deterministic rule-based fallback (no external API calls, no cost).

The OpenAI integration uses model `gpt-4o-mini`. The Anthropic integration uses model `claude-haiku-4-5-20251001`. Regardless of provider, the SEBI/AI disclosure is **appended server-side** to every answer (`_ensure_disclosure`) — never left to the model.

---

## Fyers OAuth

Only relevant when `MARKET_DATA_VENDOR=fyers`. All default to empty string.

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `FYERS_CLIENT_ID` | `""` | Fyers-only | No | Fyers trading account client ID |
| `FYERS_APP_ID` | `""` | Fyers-only | No | Fyers API app ID (from myapi.fyers.in) |
| `FYERS_SECRET_ID` | `""` | Fyers-only | **Yes** | Fyers app secret key |
| `FYERS_REDIRECT_URI` | `http://127.0.0.1:8000/api/v1/auth/fyers/callback` | Fyers-only | No | OAuth callback URL — must match app settings on Fyers portal |
| `FYERS_ACCESS_TOKEN` | `""` | Fyers-only | **Yes** | Today's access token — can be pasted manually or set via OAuth flow |

**Fyers tokens expire daily.** The `FYERS_ACCESS_TOKEN` in `.env` is an optional fallback — the preferred method is the OAuth flow at `/api/v1/auth/fyers/login`. Broker credentials (app id/secret) can also be set from Settings → Broker Connect (platform-admin only), which writes `.env` atomically and updates live settings with no restart.

---

## Nuvama & Zerodha Kite (additional switchable brokers)

Runtime-switchable alongside Fyers. All default to empty; connect via Settings →
Broker Connect. Tokens are stored encrypted in `broker_connections`.

| Variable | Broker | Sensitive | Purpose |
|---|---|---|---|
| `NUVAMA_API_KEY` / `NUVAMA_API_SECRET` / `NUVAMA_CLIENT_ID` | Nuvama | Secret: yes | API Connect app credentials (SDK: `APIConnect`) |
| `NUVAMA_REDIRECT_URI` | Nuvama | No | Must match the Nuvama app's Redirect URL |
| `KITE_API_KEY` / `KITE_API_SECRET` / `KITE_CLIENT_ID` | Kite | Secret: yes | Kite Connect app credentials (SDK: `kiteconnect`) |
| `KITE_REDIRECT_URI` | Kite | No | OAuth callback; access token expires ~06:00 IST → daily reconnect |

---

## Broker Connections (encrypted vendor tokens)

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `BROKER_TOKEN_ENC_KEY` | `""` | No | **Yes** | Dedicated Fernet key that encrypts broker access/refresh tokens in `broker_connections`. Generate with `Fernet.generate_key()`. When empty, a key **derived from `SECRET_KEY`** is used (dev). **Set a dedicated key in production** so a `SECRET_KEY` leak doesn't also expose broker tokens. Uses `MultiFernet`, so adding a dedicated key is **non-breaking** — tokens encrypted under the derived key still decrypt. A production startup warning fires when it's unset. |

---

## CORS

| Variable | Default | Required | Sensitive | Purpose |
|---|---|---|---|---|
| `ALLOWED_ORIGINS` | `http://localhost:5173` | No | No | Comma-separated list of allowed CORS origins |
| `TRUST_PROXY_HEADERS` | `False` | No | No | When behind a trusted proxy/LB, read the real client IP from `X-Forwarded-For` (for rate limiting). Leave `false` otherwise so a client can't spoof its IP to dodge limits. |

Example for multiple origins:
```ini
ALLOWED_ORIGINS=http://localhost:5173,https://app.strikfin.ai
```

---

## Minimal `.env` for Development

```ini
SECRET_KEY=replace-with-32-char-random-string
DB_HOST=localhost
DB_PORT=5432
DB_NAME=StrikfinDB
DB_USER=postgres
DB_PASSWORD=your-postgres-password
MARKET_DATA_VENDOR=mock
LLM_PROVIDER=none
```

## Full `.env` for Fyers Live + LLM

```ini
SECRET_KEY=replace-with-32-char-random-string
DB_HOST=localhost
DB_PORT=5432
DB_NAME=StrikfinDB
DB_USER=postgres
DB_PASSWORD=your-postgres-password

MARKET_DATA_VENDOR=fyers
FYERS_CLIENT_ID=XY1234
FYERS_APP_ID=XY1234-100
FYERS_SECRET_ID=your_fyers_secret_here
FYERS_REDIRECT_URI=http://127.0.0.1:8000/api/v1/auth/fyers/callback

LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...

APP_ENV=production
DEBUG=false
ALLOWED_ORIGINS=http://localhost:5173
```
