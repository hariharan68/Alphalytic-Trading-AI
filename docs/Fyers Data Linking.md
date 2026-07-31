# Fyers Data Linking

## Overview

Strikfin uses the **Fyers API v3** to fetch live market data for NIFTY 50, SENSEX, BANK NIFTY, India VIX, and option chains. The backend authenticates via OAuth2 and stores the resulting access token in memory (hot path) **and** encrypted in the `broker_connections` table.

> Fyers is the only live vendor. `MARKET_DATA_VENDOR` accepts `mock` or `fyers` — nothing else.

---

## Why Live Data Stops Working

Fyers access tokens **expire every day**. When the token expires:
- The backend logs a warning and falls back to **mock/stale data**
- The dashboard shows old prices that no longer reflect the market
- The source field in the API response changes from `"fyers"` to `"mock_fallback"` or `"fyers_cached"`

This must be fixed each morning by regenerating a fresh token.

---

## How to Regenerate the Token (Daily)

### Step 1 — Start the Backend

Make sure the backend server is running at `http://localhost:8000`.

```bash
cd backend
uv run app.py
```

### Step 2 — Get the Login URL

Open your browser or use any REST client and hit:

```
GET http://localhost:8000/api/v1/auth/fyers/login
```

This returns a JSON response like:

```json
{
  "login_url": "https://api-t1.fyers.in/api/v3/generate-authcode?client_id=<YOUR_APP_ID>&redirect_uri=http%3A%2F%2F127.0.0.1%3A8000%2Fapi%2Fv1%2Fauth%2Ffyers%2Fcallback&response_type=code&state=None",
  "instructions": [
    "1. Open the login_url in your browser",
    "2. Login with your Fyers credentials",
    "3. After login, you will be redirected back automatically",
    "4. Check /api/v1/auth/fyers/status to confirm token"
  ],
  "app_id": "<YOUR_APP_ID>",
  "redirect_uri": "http://127.0.0.1:8000/api/v1/auth/fyers/callback"
}
```

> **`state=None` is expected, not a bug.** The Fyers SDK defaults `SessionModel(state=None)` and interpolates it into the query string verbatim (`fyersModel.py`), and `fyers_auth.py` passes no `state`. Fyers echoes it back harmlessly. It does mean the OAuth `state` parameter provides **no CSRF protection** — see [ROADMAP.md](ROADMAP.md).

### Step 3 — Open the Login URL

Copy the `login_url` from the response and open it in your browser. Log in with your Fyers credentials.

### Step 4 — Automatic Callback

After successful login, Fyers redirects to:

```
http://127.0.0.1:8000/api/v1/auth/fyers/callback
```

The backend captures the auth code, exchanges it for an access token, and saves it to all three places (see *How the Token Is Stored* below).

### Step 5 — Confirm the Token

Check token status:

```
GET http://localhost:8000/api/v1/auth/fyers/status
```

Expected response when authenticated:

```json
{
  "connected":    true,
  "message":      "Token active — Fyers connected",
  "has_token":    true,
  "generated_at": "2026-07-31T03:52:11+00:00",
  "vendor":       "fyers",
  "client_id":    "<YOUR_CLIENT_ID>",
  "app_id":       "<YOUR_APP_ID>"
}
```

Read the two booleans separately:

| Field | Meaning |
|---|---|
| `has_token` | A token exists in the store. Local check only — says nothing about validity. |
| `connected` | The backend actually called the Fyers **profile** API and it succeeded. This is the real answer. |

`has_token: true` with `connected: false` (`"Token set but Fyers API check failed"`) means the token is present but expired or rejected — regenerate it.

### Step 6 — Refresh the Dashboard

Reload the Strikfin dashboard. Live data (NIFTY 50, SENSEX, VIX, option chain) will resume immediately.

---

## How the Token Is Stored

Three layers, written together on every successful auth:

| Layer | Where | Purpose |
|---|---|---|
| **In memory** | `core/token_store.py` | The hot path every request reads. Fastest, lost on restart. |
| **Encrypted in the DB** | `broker_connections` (Fernet, keyed by `BROKER_TOKEN_ENC_KEY` or derived from `SECRET_KEY`) | The durable store. Rehydrated into memory at startup by `load_fyers_token_into_store`, so a restart does **not** require re-login. |
| **`.env`** | `FYERS_ACCESS_TOKEN` | Legacy fallback, still written for compatibility. Not the source of truth. |

Persistence is best-effort: if the DB write fails, the OAuth flow still succeeds and the live session keeps working off the in-memory token (`_persist_fyers_token` logs a warning and swallows the error).

---

## Data Fetched from Fyers

Symbols are **not hardcoded** — they come from the instrument master's `vendor_symbols["fyers"]` map (`app/instruments/seed.py`), so adding an index adds its symbols too.

| Data | Symbol | Cache TTL |
|------|--------|-----------|
| NIFTY 50 spot | `NSE:NIFTY50-INDEX` | 35 s (`_SPOT_TTL`) |
| SENSEX spot | `BSE:SENSEX-INDEX` | 35 s |
| BANK NIFTY spot | `NSE:NIFTYBANK-INDEX` | 35 s |
| India VIX | `NSE:INDIAVIX-INDEX` | 35 s — rides the same batched call |
| Current-month futures (all indices) | `vendor_symbols.futures_template` | 35 s — pre-filled by the same call |
| Option chains | per-instrument `option` symbol | 95 s (`_CHAIN_TTL`) |

> **All spot symbols + VIX + every current-month FUT symbol are fetched in ONE batched `quotes()` call** (`_refresh_all_spots`, guarded to run at most once per 35 s and serialized by a lock). `get_futures()` never issues its own `quotes()` call — it reads the pre-filled cache. Do **not** revert to per-symbol calls: the old fan-out tripped Fyers' burst limit and turned a transient 429 into a self-sustaining storm.

---

## Fallback Behavior

If a Fyers fetch fails (expired token, network error, rate limit), the provider degrades in this order — read the `source` field to know which you got:

| Order | `source` | Meaning |
|---|---|---|
| 1 | `fyers` | Real, fresh. |
| 2 | `fyers_cached` | Real, last-known-good value from the TTL cache. |
| 3 | `fyers_chain` | **Real.** Spot/futures recovered from the option-chain API (`ltp` / `fp`) because `quotes()` was throttled. The **Quotes and Option-Chain APIs have separate quotas**, so the chain often works when `quotes()` does not. Displayed and persisted like live data. |
| 4 | `mock_fallback` | **Fake.** Plausible-but-synthetic values. |

### Spotting `mock_fallback` without reading JSON

Mock bases are fixed: NIFTY ≈ 24,350 · SENSEX ≈ 80,450 · VIX ≈ 14.5, with a **random** prev_close. If SENSEX shows ~80,4xx or VIX ~14–15 while the real market is elsewhere, you are on mock. The scheduler **skips `mock_fallback` rows**, so a mock day persists **zero** `index_live_data` rows — a useful after-the-fact diagnostic.

### The usual cause is not a bug

Fyers rate-limits `quotes()` **per app/account, shared across every connection**. A second consumer on the machine — the **openalgo** streamer, or a duplicate/orphaned Strikfin backend — drains the same quota and Strikfin gets 429. Confirm by checking that `get_profile` / `optionchain` return 200 while `quotes()` returns `{code: 429}`. Fix operationally: stop the other consumer (or give it its own Fyers app), run exactly one backend, and wait — per-minute limits clear in ~1 minute, a burned daily cap resets at midnight IST.

---

## Fyers App Credentials

Set these in `backend/.env` — they are **per-developer** values from your own Fyers app at [myapi.fyers.in](https://myapi.fyers.in). No real credentials are recorded in this repo's documentation.

| Field | `.env` key | Notes |
|-------|-----------|-------|
| App ID | `FYERS_APP_ID` | e.g. `XXXXXXXXXX-100` |
| Client ID | `FYERS_CLIENT_ID` | Your Fyers trading account id |
| Secret | `FYERS_SECRET_ID` | **Secret — never commit or paste into docs/issues** |
| Redirect URI | `FYERS_REDIRECT_URI` | `http://127.0.0.1:8000/api/v1/auth/fyers/callback` — must match the app's setting on the Fyers portal exactly |

---

## Troubleshooting the login page itself

### "We couldn't connect. Check your internet and retry." on the Fyers page

That screen is rendered by **Fyers' own login page**, not by Strikfin — their
client-side widget failed to reach their backend. Our redirect already succeeded,
and nothing has reached `/callback` at that point.

It is transient. Click **Try Now**, or reopen the connect flow. If it persists
across retries, the usual causes are an ad-blocker / privacy extension, a VPN, or
blocked third-party cookies in the popup window.

Before blaming the app, confirm the URL is well-formed — `client_id` should match
`FYERS_APP_ID` and `redirect_uri` should URL-decode to exactly `FYERS_REDIRECT_URI`.
A genuinely wrong app id or a redirect-URI mismatch produces a Fyers **error page**,
not a "check your internet" message.

### `FYERS_NOT_CONFIGURED` from `/auth/fyers/login`

`FYERS_APP_ID` and/or `FYERS_SECRET_ID` are missing from `backend/.env`.

---

## Checklist for Each Trading Day

- [ ] Start the backend server
- [ ] Hit `GET /api/v1/auth/fyers/login`
- [ ] Open the `login_url` in browser and log in
- [ ] Confirm token via `GET /api/v1/auth/fyers/status`
- [ ] Refresh the dashboard and verify live prices
