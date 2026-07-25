"""
app/ingestion/providers/nuvama_provider.py
------------------------------------------
Live market data from Nuvama (formerly Edelweiss) API Connect, via the official
`APIConnect` Python SDK (pip package `APIConnect`, v2.x).

Contract & guarantees
---------------------
Mirrors `fyers_provider` EXACTLY at the public boundary so it drops in behind the
provider dispatcher / broker adapter with zero downstream churn:

    get_spot(instrument_id)                    -> spot dict
    get_futures(instrument_id)                 -> futures dict
    get_option_chain(instrument_id, expiry?)   -> chain dict (rows + totals)
    get_history(instrument_id, days, res)      -> {"candles": [...]}
    is_connected()                             -> bool

`source` tags: "nuvama" (live, persisted), "nuvama_cached" (last-good during an
outage), "mock_fallback" (mock — scheduler SKIPS persisting it).

How Nuvama's SDK actually works (verified against APIConnect 2.0.11)
-------------------------------------------------------------------
- **Quotes**: `client.GetMarketDepth("{token}_{exch}")` — ONE symbol per call
  (REST `content/quote/scrip/{sym}/`). There is no bulk-quote endpoint, so the
  option chain is assembled by quoting ATM±`_CHAIN_STRIKES` strikes individually
  (bounded to keep call volume sane) and normalizing to Fyers' row shape. IV is
  recovered by inverting Black-76 (`app.engines.options_math`) — Nuvama, like
  Fyers, returns no IV.
- **Symbols**: instruments are keyed by exchange TOKEN + exchange; the streaming/
  quote symbol is "{token}_{exchange}" (index tokens are NEGATIVE, e.g.
  "-29_NSE" = Nifty 50). The **contract master** (public `instruments.zip`) maps
  option strikes / futures to their tokens — parsed + cached here (`_contract`).
- **History**: `client.getEODChart(...)` / `getCustomPeriodChart(...)`.
- The daily `request_id` is turned into a live session by the SDK constructor
  `APIConnect(api_key, api_secret, request_id, downloadContract=False)`.

LIVE-VERIFY (needs a funded, non-expired Nuvama session to confirm)
-------------------------------------------------------------------
The `mkd` quote object's exact field keys and the chart enum for indices are not
documented in the SDK — `_extract_quote` parses tolerantly and `_md` logs the
RAW first response at INFO ("Nuvama raw mkd sample: ...") so the mapping can be
finalized once a live quote is seen. Everything degrades to mock on any failure,
so the Fyers↔Nuvama switch never breaks the app.
"""
from __future__ import annotations

import csv
import io
import json
import logging
import math
import os
import tempfile
import threading
import time
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone
from typing import Optional

from app.engines.options_math import greeks, implied_vol

logger = logging.getLogger(__name__)

# ── TTL cache (same discipline as fyers_provider) ─────────────
_CACHE: dict = {}
_LAST_GOOD: dict = {}            # last successful LIVE result per key (never expires)
_refresh_lock = threading.Lock()
_SPOT_TTL = 35.0
_CHAIN_TTL = 95.0
_HISTORY_TTL = 3600.0
_last_spot_refresh = 0.0

_RISK_FREE = 0.065               # same carry the Fyers IV solver uses
# How many strikes each side of ATM to quote for the assembled chain. Each strike
# = 2 sequential GetMarketDepth calls (CE+PE), so keep this modest — Nuvama has no
# bulk quote. 10 → up to ~42 calls per refresh (cached for _CHAIN_TTL).
_CHAIN_STRIKES = 10


def reset_caches() -> None:
    """Drop all cached quotes/last-good so a disconnect or broker switch can't
    keep serving stale Nuvama prices. Called by brokers.registry.reset_provider()."""
    global _last_spot_refresh
    _CACHE.clear()
    _LAST_GOOD.clear()
    _last_spot_refresh = 0.0


def _cache_get(key, ttl):
    rec = _CACHE.get(key)
    if rec and (time.time() - rec[0]) < ttl:
        return rec[1]
    return None


def _cache_put(key, value):
    _CACHE[key] = (time.time(), value)


def _serve(key, ttl, fetch):
    """Cache → live → last-good(live) → mock, identical to fyers_provider._serve."""
    cached = _cache_get(key, ttl)
    if cached is not None:
        return cached
    result = fetch()
    if result.get("source") == "nuvama":
        _LAST_GOOD[key] = result
        _cache_put(key, result)
        return result
    if key in _LAST_GOOD:
        stale = dict(_LAST_GOOD[key])
        stale["source"] = "nuvama_cached"
        _cache_put(key, stale)
        return stale
    _cache_put(key, result)
    return result


# ─────────────────────────────────────────────────────────────
# INSTRUMENT SYMBOL RESOLUTION  (from the Instrument Master snapshot)
# ─────────────────────────────────────────────────────────────

def _ref(instrument_id: int):
    from app.instruments import snapshot
    return snapshot.get(instrument_id)


def _nuvama_meta(instrument_id: int) -> dict:
    """The instrument's Nuvama vendor block from instruments/seed.py:
    {"exchange","token","symbol","options_underlying","options_exchange",
     "futures_exchange"} — {} if unset."""
    r = _ref(instrument_id)
    if not r:
        return {}
    return dict(r.vendor_symbols.get("nuvama") or {})


def _display(instrument_id: int) -> str:
    r = _ref(instrument_id)
    return r.symbol if r else "UNKNOWN"


def _strike_step(instrument_id: int) -> float:
    r = _ref(instrument_id)
    return float(r.strike_step) if r and r.strike_step else 50.0


def _spot_symbol(instrument_id: int) -> Optional[str]:
    """Index spot quote symbol "{token}_{exchange}" (index tokens are negative)."""
    m = _nuvama_meta(instrument_id)
    token, exch = m.get("token"), m.get("exchange")
    return f"{token}_{exch}" if token and exch else None


def _spot_instrument_ids() -> list[int]:
    from app.instruments import snapshot
    return [r.instrument_id for r in snapshot.all_active()
            if (r.vendor_symbols.get("nuvama") or {}).get("token")]


# ─────────────────────────────────────────────────────────────
# CONTRACT MASTER  (public instruments.zip → option/futures tokens)
# ─────────────────────────────────────────────────────────────

_CONTRACT_URL = "https://nc.nuvamawealth.com/app/toccontracts/instruments.zip"
_CONTRACT_TTL = 12 * 3600.0      # re-download at most twice a day
_contract_lock = threading.Lock()
# opt[(UNDERLYING, EXCH)] -> list[{strike, otype, token, exch, expiry(date)}]
# fut[(UNDERLYING, EXCH)] -> list[{token, exch, expiry(date)}]
_contract: dict = {"loaded_at": 0.0, "opt": {}, "fut": {}}


def _contract_csv_path() -> str:
    return os.path.join(tempfile.gettempdir(), "strikfin_nuvama", "instruments.csv")


def _parse_expiry(s: str):
    """'28/JUL/26' -> date. None on failure."""
    try:
        return datetime.strptime(s.strip().title(), "%d/%b/%y").date()
    except (ValueError, AttributeError):
        return None


def _download_contract(path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with urllib.request.urlopen(_CONTRACT_URL, timeout=60) as resp:
        blob = resp.read()
    with zipfile.ZipFile(io.BytesIO(blob)) as zf:
        name = next((n for n in zf.namelist() if n.endswith(".csv")), None)
        if not name:
            raise ValueError("instruments.zip has no CSV")
        with zf.open(name) as src, open(path, "wb") as dst:
            dst.write(src.read())


def _load_contract(force: bool = False) -> None:
    """Download (if stale) + parse the contract master into option/futures indexes
    keyed by (underlying, exchange). Best-effort; leaves prior data on failure."""
    if not force and _contract["opt"] and (time.time() - _contract["loaded_at"] < _CONTRACT_TTL):
        return
    with _contract_lock:
        if not force and _contract["opt"] and (time.time() - _contract["loaded_at"] < _CONTRACT_TTL):
            return
        path = _contract_csv_path()
        try:
            fresh = os.path.exists(path) and (time.time() - os.path.getmtime(path) < _CONTRACT_TTL)
            if not fresh:
                _download_contract(path)
        except Exception as e:
            logger.warning(f"Nuvama contract download failed: {e}")
            if not os.path.exists(path):
                return  # nothing to parse

        opt: dict = {}
        fut: dict = {}
        try:
            with open(path, "r", newline="", encoding="utf-8", errors="ignore") as f:
                reader = csv.reader(f)
                header = next(reader, None)
                for row in reader:
                    # exchangetoken,tradingsymbol,symbolname,description,expiry,
                    # strikeprice,ticksize,lotsize,optiontype,series,assettype,exchange,...
                    if len(row) < 12:
                        continue
                    assettype = row[10]
                    if assettype == "OPTIDX":
                        key = (row[2].upper(), row[11])
                        try:
                            strike = float(row[5])
                        except ValueError:
                            continue
                        opt.setdefault(key, []).append({
                            "strike": strike,
                            "otype": row[8].upper(),
                            "token": row[0],
                            "exch": row[11],
                            "expiry": _parse_expiry(row[4]),
                        })
                    elif assettype == "FUTIDX":
                        key = (row[2].upper(), row[11])
                        fut.setdefault(key, []).append({
                            "token": row[0],
                            "exch": row[11],
                            "expiry": _parse_expiry(row[4]),
                        })
        except Exception as e:
            logger.warning(f"Nuvama contract parse failed: {e}")
            return

        if opt or fut:
            _contract["opt"] = opt
            _contract["fut"] = fut
            _contract["loaded_at"] = time.time()
            logger.info("Nuvama contract loaded: %d option underlyings, %d futures underlyings",
                        len(opt), len(fut))


def _nearest_expiry_options(instrument_id: int, expiry_date: Optional[str]):
    """Return (expiry_str 'YYYY-MM-DD', [rows]) for the underlying's nearest
    upcoming expiry (or the requested one). [] if the master has nothing."""
    m = _nuvama_meta(instrument_id)
    underlying = (m.get("options_underlying") or "").upper()
    exch = m.get("options_exchange") or "NFO"
    _load_contract()
    rows = _contract["opt"].get((underlying, exch)) or []
    if not rows:
        return None, []

    today = datetime.now(timezone.utc).date()
    expiries = sorted({r["expiry"] for r in rows if r["expiry"] and r["expiry"] >= today})
    if not expiries:
        return None, []

    target = None
    if expiry_date:
        try:
            want = datetime.strptime(expiry_date, "%Y-%m-%d").date()
            target = next((e for e in expiries if e >= want), None)
        except ValueError:
            target = None
    if target is None:
        target = expiries[0]

    legs = [r for r in rows if r["expiry"] == target and r["otype"] in ("CE", "PE")]
    return target.strftime("%Y-%m-%d"), legs


def _nearest_future_symbol(instrument_id: int) -> Optional[str]:
    """Current-month FUTIDX streaming symbol for the underlying, or None."""
    m = _nuvama_meta(instrument_id)
    underlying = (m.get("options_underlying") or "").upper()
    exch = m.get("futures_exchange") or m.get("options_exchange") or "NFO"
    _load_contract()
    rows = _contract["fut"].get((underlying, exch)) or []
    today = datetime.now(timezone.utc).date()
    upcoming = sorted((r for r in rows if r["expiry"] and r["expiry"] >= today),
                      key=lambda r: r["expiry"])
    if not upcoming:
        return None
    # Derivative `exchangetoken` already embeds the exchange (e.g. "61093_NFO"),
    # so it IS the streaming symbol — do not append the exchange again.
    return upcoming[0]["token"]


# ─────────────────────────────────────────────────────────────
# SDK BOUNDARY  — every Nuvama SDK call is isolated here.
# ─────────────────────────────────────────────────────────────

_client = None
_client_lock = threading.Lock()
_client_failed_until = 0.0        # breaker: skip re-login until this time
_CLIENT_FAIL_BACKOFF = 30.0       # seconds to back off after a failed login
_logged_raw = {"quote": False, "chart": False}


def reset_client() -> None:
    """Drop the cached SDK client so the next call rebuilds it against a fresh
    session. Called by nuvama_token_store when the request_id changes — which
    also clears the failed-login breaker so a new session is tried immediately."""
    global _client, _client_failed_until
    with _client_lock:
        _client = None
        _client_failed_until = 0.0


def _get_client():
    """Build & cache the Nuvama APIConnect client from the stored session.
    Raises RuntimeError when the SDK is missing or no request_id is set —
    callers catch it and fall back to mock."""
    global _client, _client_failed_until
    if _client is not None:
        return _client
    with _client_lock:
        if _client is not None:
            return _client
        # Breaker: after a failed login, don't re-attempt (network + the SDK's
        # blocking login) on every caller — back off so an invalid session
        # doesn't turn one chain fetch into 40+ login storms.
        if time.time() < _client_failed_until:
            raise RuntimeError("Nuvama login backing off after recent failure")

        from app.core import nuvama_token_store
        from app.core.config import settings

        request_id = nuvama_token_store.get_request_id()
        if not request_id:
            raise RuntimeError("Nuvama not connected — no request_id (login flow)")
        if not settings.NUVAMA_API_KEY or not settings.NUVAMA_API_SECRET:
            raise RuntimeError("NUVAMA_API_KEY / NUVAMA_API_SECRET not set in .env")

        from APIConnect.APIConnect import APIConnect  # pip package: APIConnect

        # downloadContract=False — we parse the contract master ourselves so the
        # client build stays fast and side-effect free.
        #
        # IMPORTANT: the APIConnect SDK calls sys.exit() (→ SystemExit, which is
        # NOT an Exception) when the login/session is invalid or expired. If that
        # escaped it would kill the request/worker, so we trap SystemExit here and
        # convert it to a RuntimeError that the callers' `except Exception` handles
        # → graceful mock fallback instead of a crash.
        try:
            client = APIConnect(
                settings.NUVAMA_API_KEY,
                settings.NUVAMA_API_SECRET,
                request_id,
                False,
            )
        except (SystemExit, Exception) as e:
            _client_failed_until = time.time() + _CLIENT_FAIL_BACKOFF
            raise RuntimeError(f"Nuvama login failed (session invalid/expired): {e}")
        _client = client
        _client_failed_until = 0.0
        logger.info("Nuvama APIConnect client built")
        return _client


def _num(d: dict, *keys) -> float:
    for k in keys:
        v = d.get(k)
        if v not in (None, "", "-"):
            try:
                return float(v)
            except (TypeError, ValueError):
                continue
    return 0.0


def _extract_quote(mkd: dict) -> dict:
    """Normalize a Nuvama `data.mkd` quote object to our fields. Tolerant of the
    exact key names (LIVE-VERIFY: confirm against the logged raw sample)."""
    return {
        "ltp":        _num(mkd, "ltp", "LTP", "last", "lastTradePrice", "ltP", "lp"),
        "oi":         _num(mkd, "oi", "OI", "openInterest", "opnInterest", "OpenInterest"),
        "volume":     _num(mkd, "vol", "volume", "ttv", "tradedVolume", "vtt", "v"),
        "prev_close": _num(mkd, "pc", "close", "prevClose", "pClose", "cp", "c"),
        "open":       _num(mkd, "op", "open", "o", "OpenPrice"),
        "high":       _num(mkd, "hp", "high", "h", "HighPrice"),
        "low":        _num(mkd, "lo", "low", "l", "LowPrice"),
    }


def _md(symbol: Optional[str]) -> dict:
    """Market depth (quote) for one streaming symbol → normalized quote dict, or
    {} on any failure. Never raises."""
    if not symbol:
        return {}
    try:
        client = _get_client()
        raw = client.GetMarketDepth(symbol)
        if not raw:
            return {}
        if not _logged_raw["quote"]:
            logger.info("Nuvama raw mkd sample (%s): %s", symbol, str(raw)[:800])
            _logged_raw["quote"] = True
        payload = json.loads(raw) if isinstance(raw, str) else raw
        mkd = payload.get("data") if isinstance(payload, dict) else None
        if isinstance(mkd, list):
            mkd = mkd[0] if mkd else {}
        if not isinstance(mkd, dict):
            return {}
        return _extract_quote(mkd)
    except (Exception, SystemExit) as e:  # SDK sys.exit()s on session expiry
        logger.warning(f"Nuvama GetMarketDepth({symbol}) failed: {e}")
        return {}


def _nuvama_history(instrument_id: int, days: int, resolution: str) -> list[dict]:
    """Historical candles via the SDK charting API. [] on failure.
    LIVE-VERIFY: the chart exchange/asset-type enum for indices."""
    try:
        client = _get_client()
        from constants.asset_type import AssetTypeEnum
        from constants.chart_exchange import ChartExchangeEnum
        from constants.eod_Interval import EODIntervalEnum

        m = _nuvama_meta(instrument_id)
        sym = _spot_symbol(instrument_id)
        exch = getattr(ChartExchangeEnum, m.get("exchange", "NSE"), ChartExchangeEnum.NSE)
        raw = client.getEODChart(exch, AssetTypeEnum.INDEX, sym, EODIntervalEnum.D1)
        return _normalize_candles(raw)
    except (Exception, SystemExit) as e:
        logger.warning(f"Nuvama history failed for {instrument_id}: {e}")
        return []


def _normalize_candles(raw) -> list[dict]:
    try:
        data = json.loads(raw) if isinstance(raw, str) else raw
    except (ValueError, TypeError):
        return []
    rows = data.get("data") if isinstance(data, dict) else data
    if not isinstance(rows, list):
        return []
    out = []
    for c in rows:
        try:
            if isinstance(c, dict):
                ts = int(c.get("time") or c.get("ts") or c.get("timestamp") or 0)
                out.append({
                    "ts": ts, "open": float(c.get("open", 0) or 0),
                    "high": float(c.get("high", 0) or 0), "low": float(c.get("low", 0) or 0),
                    "close": float(c.get("close", 0) or 0), "volume": int(c.get("volume", 0) or 0),
                })
            elif isinstance(c, (list, tuple)) and len(c) >= 5:
                out.append({
                    "ts": int(c[0]), "open": float(c[1]), "high": float(c[2]),
                    "low": float(c[3]), "close": float(c[4]),
                    "volume": int(c[5]) if len(c) > 5 else 0,
                })
        except (TypeError, ValueError):
            continue
    return out


def is_connected() -> bool:
    """Health check — True if a live Nuvama session answers GetLoginData."""
    try:
        client = _get_client()
        return bool(client.GetLoginData())
    except (Exception, SystemExit):
        return False


# ─────────────────────────────────────────────────────────────
# SPOT
# ─────────────────────────────────────────────────────────────

def _ensure_spots_fresh() -> None:
    global _last_spot_refresh
    if time.time() - _last_spot_refresh < _SPOT_TTL:
        return
    with _refresh_lock:
        if time.time() - _last_spot_refresh < _SPOT_TTL:
            return
        try:
            _refresh_all_spots()
        finally:
            _last_spot_refresh = time.time()


def get_spot(instrument_id: int) -> dict:
    cached = _cache_get(("spot", instrument_id), _SPOT_TTL)
    if cached is not None:
        return cached
    _ensure_spots_fresh()
    cached = _cache_get(("spot", instrument_id), _SPOT_TTL)
    if cached is not None:
        return cached
    return _mock_spot(instrument_id)


def _mock_spot(instrument_id: int) -> dict:
    from app.ingestion.providers.mock_provider import get_spot as mock_spot
    result = mock_spot(instrument_id)
    result["source"] = "mock_fallback"
    return result


def _refresh_all_spots() -> None:
    """Quote every instrument's index spot (one GetMarketDepth each) and populate
    the cache + last-good. VIX is not in Nuvama's master → india_vix stays None."""
    now_iso = datetime.now(timezone.utc).isoformat()
    for iid in _spot_instrument_ids():
        q = _md(_spot_symbol(iid))
        if q and q.get("ltp"):
            ltp = float(q["ltp"])
            prev = float(q.get("prev_close") or 0) or ltp
            live = {
                "instrument_id": iid, "symbol": _display(iid), "last_price": ltp,
                "open_price": q.get("open") or None, "high_price": q.get("high") or None,
                "low_price": q.get("low") or None, "prev_close": prev,
                "change_pct": round((ltp - prev) / prev * 100, 3) if prev else 0.0,
                "volume": int(q.get("volume") or 0) or None, "india_vix": None,
                "snap_ts": now_iso, "source": "nuvama",
            }
            _LAST_GOOD[("spot", iid)] = live
            _cache_put(("spot", iid), live)
        elif ("spot", iid) in _LAST_GOOD:
            stale = dict(_LAST_GOOD[("spot", iid)])
            stale["source"] = "nuvama_cached"
            _cache_put(("spot", iid), stale)
        else:
            _cache_put(("spot", iid), _mock_spot(iid))


# ─────────────────────────────────────────────────────────────
# FUTURES
# ─────────────────────────────────────────────────────────────

def get_futures(instrument_id: int) -> dict:
    cached = _cache_get(("futures", instrument_id), _SPOT_TTL)
    if cached is not None:
        return cached

    fut_sym = _nearest_future_symbol(instrument_id)
    q = _md(fut_sym) if fut_sym else {}
    if q and q.get("ltp"):
        fltp = float(q["ltp"])
        fprev = float(q.get("prev_close") or 0) or fltp
        fut = {
            "instrument_id": instrument_id, "symbol": _display(instrument_id),
            "futures_symbol": fut_sym, "last_price": fltp, "prev_close": fprev,
            "change": round(fltp - fprev, 2),
            "change_pct": round((fltp - fprev) / fprev * 100, 3) if fprev else 0.0,
            "volume": int(q.get("volume") or 0), "open_price": q.get("open") or None,
            "high_price": q.get("high") or None, "low_price": q.get("low") or None,
            "snap_ts": datetime.now(timezone.utc).isoformat(), "source": "nuvama",
        }
        _LAST_GOOD[("futures", instrument_id)] = fut
        _cache_put(("futures", instrument_id), fut)
        return fut

    if ("futures", instrument_id) in _LAST_GOOD:
        stale = dict(_LAST_GOOD[("futures", instrument_id)])
        stale["source"] = "nuvama_cached"
        _cache_put(("futures", instrument_id), stale)
        return stale
    return _mock_futures(instrument_id)


def _mock_futures(instrument_id: int) -> dict:
    return {
        "instrument_id": instrument_id, "symbol": _display(instrument_id),
        "futures_symbol": _nearest_future_symbol(instrument_id), "last_price": 0.0,
        "prev_close": 0.0, "change": 0.0, "change_pct": 0.0, "volume": 0,
        "open_price": None, "high_price": None, "low_price": None,
        "snap_ts": datetime.now(timezone.utc).isoformat(), "source": "mock_fallback",
    }


# ─────────────────────────────────────────────────────────────
# HISTORY
# ─────────────────────────────────────────────────────────────

def get_history(instrument_id: int, days: int = 60, resolution: str = "D") -> dict:
    return _serve(
        ("history", instrument_id, days, resolution),
        _HISTORY_TTL,
        lambda: _fetch_history(instrument_id, days, resolution),
    )


def _fetch_history(instrument_id: int, days: int, resolution: str) -> dict:
    candles = _nuvama_history(instrument_id, days, resolution)
    if candles:
        return {"instrument_id": instrument_id, "candles": candles, "source": "nuvama"}
    from app.ingestion.providers.mock_provider import get_history as mock_history
    result = mock_history(instrument_id, days, resolution)
    result["source"] = "mock_fallback"
    return result


# ─────────────────────────────────────────────────────────────
# OPTION CHAIN  (assembled — Nuvama has no one-call chain)
# ─────────────────────────────────────────────────────────────

def get_option_chain(instrument_id: int, expiry_date: Optional[str] = None) -> dict:
    return _serve(
        ("chain", instrument_id, expiry_date),
        _CHAIN_TTL,
        lambda: _fetch_option_chain(instrument_id, expiry_date),
    )


def _fetch_option_chain(instrument_id: int, expiry_date: Optional[str] = None) -> dict:
    """Assemble the chain from the contract master + per-strike quotes, bounded to
    ATM±_CHAIN_STRIKES to keep call volume sane. Falls back to mock on failure."""
    try:
        expiry, legs = _nearest_expiry_options(instrument_id, expiry_date)
        if not legs:
            raise ValueError("no Nuvama option contracts in master")

        spot_d = get_spot(instrument_id)
        spot = float(spot_d.get("last_price") or 0) if spot_d.get("source") != "mock_fallback" else 0.0

        # Bound to the ATM window (each strike = 2 quote calls).
        strikes = sorted({leg["strike"] for leg in legs})
        if spot > 0:
            atm = min(strikes, key=lambda s: abs(s - spot))
            ai = strikes.index(atm)
            lo, hi = max(0, ai - _CHAIN_STRIKES), min(len(strikes), ai + _CHAIN_STRIKES + 1)
            keep = set(strikes[lo:hi])
        else:
            keep = set(strikes[:2 * _CHAIN_STRIKES + 1])
        window_legs = [leg for leg in legs if leg["strike"] in keep]

        # Futures price (fp) for the chain — one extra quote.
        fut_sym = _nearest_future_symbol(instrument_id)
        fp = float((_md(fut_sym) if fut_sym else {}).get("ltp") or 0)

        t_years = _t_years(expiry)
        raw_legs = []
        for leg in window_legs:
            # `token` already embeds the exchange (e.g. "64206_NFO") — it IS the
            # streaming symbol; don't append the exchange again.
            q = _md(leg["token"])
            if not q or not (q.get("ltp") or q.get("oi")):
                continue
            raw_legs.append({
                "strike": leg["strike"], "option_type": leg["otype"],
                "ltp": float(q.get("ltp") or 0), "oi": int(q.get("oi") or 0),
                "oi_change": 0,  # Nuvama quotes carry no day OI change
                "volume": int(q.get("volume") or 0),
            })
        if not raw_legs:
            raise ValueError("no priced Nuvama legs")

        return _assemble_chain(instrument_id, spot, fp, t_years, expiry, raw_legs)

    except Exception as e:
        logger.warning(f"Nuvama chain failed — falling back to mock: {e}")
        from app.ingestion.providers.mock_provider import get_option_chain as mock_chain
        result = (mock_chain(instrument_id) if expiry_date is None
                  else mock_chain(instrument_id, expiry_date))
        result["source"] = "mock_fallback"
        return result


def _assemble_chain(instrument_id, spot, fp, t_years, expiry, raw_legs) -> dict:
    """Same IV/forward/greeks math as fyers_provider (forward via put-call parity
    at the strike nearest spot; carry-adjusted spot fallback; `fp` last resort).
    Kept self-contained so it never touches the hardened Fyers code."""
    disc = math.exp(-_RISK_FREE * t_years)
    by_strike: dict[float, dict[str, float]] = {}
    for leg in raw_legs:
        if leg["ltp"] > 0:
            by_strike.setdefault(leg["strike"], {})[leg["option_type"]] = leg["ltp"]
    parity = [
        (abs(k - spot), k, v["CE"], v["PE"])
        for k, v in by_strike.items()
        if "CE" in v and "PE" in v and spot > 0
    ]
    if parity:
        _, k, c, p = min(parity)
        forward = k + (c - p) / disc
    elif spot > 0:
        forward = spot * math.exp(_RISK_FREE * t_years)
    else:
        forward = fp

    rows = []
    total_call = 0
    total_put = 0
    for leg in raw_legs:
        otype, strike, ltp, oi = leg["option_type"], leg["strike"], leg["ltp"], leg["oi"]
        iv = implied_vol(otype, ltp, forward or spot, strike, t_years)
        g = greeks(otype, forward or spot, strike, t_years, (iv or 0.0) / 100.0)
        rows.append({
            **leg, "iv": iv,
            "delta": g["delta"], "theta": g["theta"], "vega": g["vega"], "gamma": g["gamma"],
        })
        if otype == "CE":
            total_call += oi
        else:
            total_put += oi

    pcr = round(total_put / total_call, 4) if total_call else 1.0
    logger.info("Nuvama chain: %s %d rows PCR=%s", _display(instrument_id), len(rows), pcr)
    return {
        "instrument_id": instrument_id,
        "snap_ts": datetime.now(timezone.utc).isoformat(),
        "expiry_date": expiry, "spot": spot, "fp": fp,
        "atm_strike": _nearest_atm(spot, rows, _strike_step(instrument_id)),
        "total_call_oi": total_call, "total_put_oi": total_put, "pcr_oi": pcr,
        "rows": rows, "source": "nuvama",
    }


# ─────────────────────────────────────────────────────────────
# HELPERS
# ─────────────────────────────────────────────────────────────

def _t_years(expiry: str) -> float:
    """Years to the 15:30 IST expiry instant (for the IV solver)."""
    try:
        d = datetime.strptime(expiry, "%Y-%m-%d")
        ist = timezone(timedelta(hours=5, minutes=30))
        exp_dt = datetime(d.year, d.month, d.day, 15, 30, tzinfo=ist)
        return max((exp_dt - datetime.now(timezone.utc)).total_seconds(), 0.0) / (365.0 * 86400.0)
    except Exception:
        return 0.0


def _nearest_atm(spot: float, rows: list[dict], step: float = 50.0) -> float:
    strikes = list({r["strike"] for r in rows})
    if not strikes:
        step = step or 50.0
        return round(spot / step) * step
    return min(strikes, key=lambda s: abs(s - spot))
