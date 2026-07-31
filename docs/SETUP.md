# Local Setup Guide

## Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| uv | Latest | Python package/runtime manager — installs & pins Python 3.11 for you ([astral.sh/uv](https://docs.astral.sh/uv/getting-started/installation/)) |
| Python | 3.11 | uv installs this automatically; do **not** use the global 3.14 (missing wheels for asyncpg/pydantic-core) |
| Node.js | 20+ | |
| PostgreSQL | 16+ | Community server is fine; 18 tested |
| pgAdmin 4 | Latest | Optional — GUI for creating the database |
| Git | Any | |

---

## Step 1: PostgreSQL Setup

### Install PostgreSQL (if not already installed)

Download the installer from [postgresql.org/download](https://www.postgresql.org/download/) (the EDB installer on Windows) and install PostgreSQL 16 or newer.

During installation:
- Set and **remember the password** for the `postgres` superuser — you will put it in `.env`.
- Keep the default port **`5432`** unless another Postgres instance already uses it (the installer will pick `5433` for a second version).
- Optionally install **pgAdmin 4** (bundled in the EDB installer) for a GUI.

### Confirm the port

If you have more than one Postgres version installed, each listens on its own port. In pgAdmin, right-click the server → **Properties → Connection** and note the **Port**. Use that value for `DB_PORT` in `.env`.

### Create the database

**Option A — pgAdmin (GUI):** expand your server → right-click **Databases** → **Create → Database…** → name it `StrikfinDB`, owner `postgres`, **Save**. Leave OID/Tablespace/Comment blank.

**Option B — `psql` / Query Tool:**

```sql
CREATE DATABASE "StrikfinDB";
```

> Keep the double quotes — Postgres folds unquoted identifiers to lowercase, so quoting preserves the capital `S` and `D`.

### No ODBC driver needed

PostgreSQL is reached through the async `asyncpg` driver (declared in `pyproject.toml`, installed by `uv sync`). There is no ODBC driver or DSN to configure.

---

## Step 2: Backend Setup

```bash
cd "Strikfin (ATT)/backend"   # pyproject.toml + uv.lock live here

# Install dependencies into a uv-managed env (auto-creates .venv with Python 3.11).
# uv reads pyproject.toml + uv.lock; no manual venv or pip needed.
uv sync
```

> **No `pip`, no manual venv.** `uv sync` creates `backend/.venv`, downloads Python 3.11 if missing, and installs every locked dependency. Run all backend commands with the `uv run` prefix (e.g. `uv run app.py`) — never bare `uvicorn`/`pip`/`python`, which resolve to the global 3.14 and fail.

---

## Step 3: Environment Configuration

Create a `.env` file in the `backend/` directory:

```ini
# ── Application ───────────────────────────────────────────────
APP_NAME=Strikfin
APP_ENV=development
DEBUG=true

# ── Auth (REQUIRED) ───────────────────────────────────────────
SECRET_KEY=generate-a-random-32-char-string-here
ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=60
REFRESH_TOKEN_EXPIRE_DAYS=30

# ── Database (REQUIRED) ───────────────────────────────────────
DB_HOST=localhost
DB_PORT=5432
DB_NAME=StrikfinDB
DB_USER=postgres
DB_PASSWORD=your-postgres-password

# ── Market Data ───────────────────────────────────────────────
# Use "mock" for development; "fyers" requires a valid Fyers token
MARKET_DATA_VENDOR=mock

# ── LLM (optional) ────────────────────────────────────────────
# Use "none" to use the rule-based copilot fallback
LLM_PROVIDER=none
OPENAI_API_KEY=
ANTHROPIC_API_KEY=

# ── Fyers (optional — only needed for live market data) ───────
FYERS_CLIENT_ID=
FYERS_APP_ID=
FYERS_SECRET_ID=
FYERS_REDIRECT_URI=http://127.0.0.1:8000/api/v1/auth/fyers/callback
FYERS_ACCESS_TOKEN=

# ── CORS ──────────────────────────────────────────────────────
ALLOWED_ORIGINS=http://localhost:5173
```

### Generate a SECRET_KEY

```python
import secrets
print(secrets.token_hex(32))
```

### PostgreSQL Connection String

The backend builds the connection string from `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`, and `DB_NAME` (see `config.py`):

```
postgresql+asyncpg://postgres:your-postgres-password@localhost:5432/StrikfinDB
```

The `DB_USER` role must own — or have `CONNECT`, `CREATE`, and read/write privileges on — the `StrikfinDB` database. The default `postgres` superuser satisfies this out of the box.

### Verify the connection

Start the backend (Step 5). In `APP_ENV=development` it runs Alembic at startup and logs:

```
✓ Database migrated to head (Alembic)
✓ Instruments seeded
✓ Instrument snapshot hydrated (3 active)
```

If the credentials, host, or port are wrong it logs `✗ DB migration failed: …` followed by `Continuing — check PostgreSQL / run \`uv run alembic upgrade head\``. The app deliberately **keeps running** so you can fix the DB without restarting the process.

> The backend never calls `Base.metadata.create_all` — that would create tables ahead of the migrations, which then fail with "already exists" and skip the seed. Schema comes from Alembic only.

---

## Step 4: Database Migrations

Alembic is wired up (`alembic/env.py` points at the app models/URL) and `alembic/versions/` holds a real 6-revision history: baseline schema → instrument master columns → `broker_connections` → the multi-tenant tables → user-profile fields + `user_preferences` → snapshot `lot_size` + `instruments.option_expiry_rule` (head **`b7c41f9a2d05`**). Alembic is the source of truth; `docs/postgres_db_creation.sql` is a standalone recreate kept in sync for reference only — nothing in the app or deploy path runs it.

> **In development you can skip this step** — the backend runs `alembic upgrade head` itself on startup. Run it manually for `APP_ENV=production`, in CI, or when you want migrations applied without booting the app.

### Build the schema from scratch

```bash
cd backend
uv run alembic upgrade head
```

### Generate a new migration after changing the models

```bash
uv run alembic revision --autogenerate -m "your_change"
```

Review the generated file in `alembic/versions/` to verify it matches `db/models.py`.

### Roll back one revision

```bash
uv run alembic downgrade -1
```

---

## Step 5: Run the Backend

```bash
cd backend

# Development (auto-reload on file change) — prints the structured startup banner
uv run app.py

# Bind all interfaces / custom port if needed:
uv run app.py --host 0.0.0.0 --port 8000
```

Check the API is up:
- Swagger UI: http://localhost:8000/api/docs
- Health: http://localhost:8000/health

---

## Step 6: Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

Frontend runs at http://localhost:5173

The Vite dev server proxies all `/api` requests to `http://localhost:8000` — no CORS configuration needed in dev.

### Frontend build (production)

```bash
npm run build
# Output in frontend/dist/
```

---

## Running in Mock Mode vs Fyers Live Mode

### Mock mode (default, `MARKET_DATA_VENDOR=mock`)

All market data (spot, option chain, futures, news, institutional activity) is generated by `ingestion/providers/mock_provider.py`. Data is synthetic but deterministic enough to exercise all engine logic. No external API calls are made.

This is the recommended mode for development and testing.

### Fyers live mode (`MARKET_DATA_VENDOR=fyers`)

Requires a valid Fyers API app and daily token refresh.

**One-time setup:**
1. Register at [myapi.fyers.in](https://myapi.fyers.in) and create an app.
2. Set `FYERS_APP_ID`, `FYERS_SECRET_ID`, and `FYERS_CLIENT_ID` in `.env`.
3. Set `FYERS_REDIRECT_URI=http://127.0.0.1:8000/api/v1/auth/fyers/callback`.

**Daily token flow:**
1. Start the backend.
2. Navigate to http://localhost:8000/api/v1/auth/fyers/login.
3. Open the returned `login_url` in your browser.
4. Log in with your Fyers credentials — you will be redirected back automatically.
5. The callback endpoint exchanges the `auth_code` for an access token and saves it.
6. Verify: http://localhost:8000/api/v1/auth/fyers/status

**Alternative (manual paste):**
```bash
curl -X POST http://localhost:8000/api/v1/auth/fyers/token \
  -H "Content-Type: application/json" \
  -d '{"access_token": "your_fyers_token"}'
```

> **Note:** Fyers access tokens expire daily. The token must be refreshed each trading day.

---

## Common Setup Errors

### `ModuleNotFoundError: No module named 'asyncpg'`
You ran a bare command (`uvicorn`/`python`) that resolved to the global Python 3.14 instead of the uv env. Always prefix with `uv run` (e.g. `uv run app.py`). If deps really are missing, run `uv sync`.

### `password authentication failed for user "postgres"`
`DB_PASSWORD` (or `DB_USER`) in `.env` is wrong. Use the password you set for the role during PostgreSQL install.

### `database "StrikfinDB" does not exist`
The database hasn't been created yet, or the name/casing differs. Create it with `CREATE DATABASE "StrikfinDB";` (keep the quotes to preserve capitals), or fix `DB_NAME` in `.env`.

### `Connection refused` / `could not connect to server`
The PostgreSQL service isn't running or `DB_PORT` is wrong. Start the Postgres service, and if you have multiple Postgres versions installed, confirm the port in pgAdmin (**Properties → Connection → Port**) — a second install commonly uses `5433`.

### `alembic: Target database is not up to date`
Run `uv run alembic upgrade head` from the `backend/` directory.

### `FAILED: Can't locate revision identified by '<hash>'`

The `alembic_version` table points at a revision that **no longer exists in
`alembic/versions/`** — typically because a branch whose migrations were applied
locally was later reverted or rebased away. Alembic then refuses to do anything,
including `current` and `upgrade head`, so the dev-startup migration step fails on
every boot (logged as `✗ DB migration failed`; the app continues to run).

Diagnose — compare what the code has against what the DB claims:

```bash
uv run alembic heads          # the revision the code expects
```
```sql
SELECT version_num FROM alembic_version;   -- the revision the DB thinks it is on
```

**Before fixing, check whether the schema is actually correct.** The stamp being
wrong does not mean the tables are wrong — a reverted branch usually leaves the
columns in place. Verify the head revision's columns exist, e.g. for
`b7c41f9a2d05`:

```sql
SELECT column_name FROM information_schema.columns
WHERE table_name = 'option_chain_snapshots'
  AND column_name IN ('lot_size', 'future_price');
```

- **Columns present** → the schema already matches head; only the bookkeeping is
  wrong. Re-point the stamp without running any DDL:
  ```bash
  uv run alembic stamp head
  ```
- **Columns missing** → the schema really is behind. Stamp back to the last
  revision that *does* match the DB, then upgrade:
  ```bash
  uv run alembic stamp <known-good-revision>
  uv run alembic upgrade head
  ```

> `alembic stamp` only rewrites `alembic_version` — it runs no migrations. Never
> stamp past a revision whose DDL has not actually been applied, or the next
> autogenerate will silently skip real changes.

### `FYERS_NOT_CONFIGURED`
`FYERS_APP_ID` and/or `FYERS_SECRET_ID` are missing from `.env`. These are only needed when `MARKET_DATA_VENDOR=fyers`.

### Port 8000 answers, but with the wrong app (or `WinError 10013`)

Another project on this machine (**StrikeFluency**) also binds port 8000. If its
backend is running, `http://localhost:8000` will answer — but with *its* routes,
so `/api/docs` 404s and `/health` returns an unfamiliar payload.

Tell them apart by the `/health` body:

| App | `/health` returns | Swagger at |
|---|---|---|
| Strikfin | `{"status":"ok","app":"Strikfin","env":…,"vendor":…,"llm":…}` | `/api/docs` |
| StrikeFluency | `{"status":"ok","environment":…,"execution_mode":"paper_only",…}` | `/docs` |

Fix: stop the other backend, or start Strikfin on a different port
(`uv run app.py --port 8001`). Note that **port owner ≠ the process you started** —
an orphaned `multiprocessing.spawn` child can survive killing its parent, so find
the real owner by command line:

```powershell
Get-CimInstance Win32_Process -Filter "Name like '%python%'" |
  Select-Object ProcessId, CommandLine
```

### Prices are wrong / SENSEX ≈ 80,4xx / VIX ≈ 14–15 while the market is elsewhere

You are being served the **mock fallback** after Fyers rejected a request (usually
HTTP 429). The tell is `source == "mock_fallback"` in the response. Fyers rate-limits
`quotes()` **per app/account, shared across every connection** — so a second Fyers
consumer on this machine (the **openalgo** streamer, or a duplicate Strikfin backend)
drains the same quota.

Fix operationally, not in code: keep openalgo off (or give it a separate Fyers app),
run exactly one backend, and let the quota recover (per-minute limits clear in ~1 min;
a burned daily cap resets at midnight IST). Diagnostic: if `get_profile` and
`optionchain` return 200 while `quotes()` returns `{code: 429}`, it is throttling, not
a bug. The scheduler skips `mock_fallback` rows, so a mock day persists **zero**
`index_live_data` rows.

### `CheckViolationError: ... violates check constraint "ck_ocr_iv"` (RESOLVED)
This used to fire when Fyers returned `iv = 0` for deep ITM/OTM strikes. It is **fixed**: the constraint is `iv IS NULL OR iv > 0`, the Fyers provider now returns `None` for unrecoverable IV (recovered via Black-76 put-call parity), and the ingestion path stores **`NULL` instead of `0`** — so option snapshots persist cleanly. If you still see it on an old database, ensure the constraint is `CHECK (iv IS NULL OR iv > 0)` (it is in `docs/postgres_db_creation.sql` and the Alembic baseline).
