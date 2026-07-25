"""
app/ingestion/providers/kite_provider.py
----------------------------------------
Live market data from Zerodha Kite Connect, via the official `kiteconnect` SDK.

Mirrors `fyers_provider`/`nuvama_provider` at the public boundary so it drops in
behind the provider dispatcher / broker adapter with zero downstream churn:

    get_spot / get_futures / get_option_chain / get_history / is_connected

Kite specifics (verified against kiteconnect 5.2.1)
---------------------------------------------------
- **Quotes**: `kite.quote("EXCH:TRADINGSYMBOL", ...)` accepts MANY symbols in ONE
  call, so a full option chain is assembled from just: the daily instrument dump
  (nearest-expiry strike symbols) + ONE batched `quote()`. Kite already returns
  OI, volume, OHLC (prev close), and market depth (bid/ask).
- **Instrument dump**: `kite.instruments("NFO")` / `("BFO")` is a public endpoint
  (no access token) listing every contract with instrument_token, tradingsymbol,
  name (underlying), expiry, strike, instrument_type, lot_size. Cached here for
  12h; option strikes + current-month futures are resolved from it.
- **Spot symbol** = "{exchange}:{tradingsymbol}" (e.g. "NSE:NIFTY 50",
  "NSE:NIFTY BANK", "BSE:SENSEX") from instruments/seed.py `vendor_symbols.kite`.
- **History**: `kite.historical_data(instrument_token, from, to, interval)`.

Failure policy (differs from Fyers/Nuvama — per the Kite plan)
-------------------------------------------------------------
While Kite is the active vendor we NEVER fabricate mock prices. Sources are:
    "kite"         fresh live data (persisted by the scheduler)
    "kite_cached"  last-good live data served during a transient outage
    "unavailable"  no trustworthy Kite data — mock-SHAPED payload tagged so the
                   scheduler SKIPS persisting it (keeps history clean). A UI
                   reconnect banner that visibly blanks stale prices is a
                   deferred follow-up; the integrity guarantee (no fake rows in
                   the DB) is enforced here + in the scheduler skip-list.

IV is recovered by inverting Black-76 (`app.engines.options_math`), same as the
other providers. On an expired/invalid session (Kite `TokenException`) every SDK
call degrades to unavailable and a login breaker prevents re-auth storms.
"""
from __future__ import annotations

import logging
import math
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from app.engines.options_math import greeks, implied_vol

logger = logging.getLogger(__name__)

# ── TTL cache ─────────────────────────────────────────────────
_CACHE: dict = {}
_LAST_GOOD: dict = {}
_refresh_lock = threading.Lock()
_SPOT_TTL = 35.0
_CHAIN_TTL = 95.0
_HISTORY_TTL = 3600.0
_last_spot_refresh = 0.0

_RISK_FREE = 0.065
# ATM ± this many strikes for the assembled chain (Kite quotes them all in one
# batched call, so this can match Fyers' strikecount=20).
_CHAIN_STRIKES = 20


def reset_caches() -> None:
    """Drop cached quotes/last-good so a disconnect/switch can't serve stale
    Kite prices. Called by brokers.registry.reset_provider()."""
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
    """Cache → live → last-good(live) → unavailable (NEVER mock)."""
    cached = _cache_get(key, ttl)
    if cached is not None:
        return cached
    result = fetch()
    if result.get("source") == "kite":
        _LAST_GOOD[key] = result
        _cache_put(key, result)
        return result
    if key in _LAST_GOOD:
        stale = dict(_LAST_GOOD[key])
        stale["source"] = "kite_cached"
        _cache_put(key, stale)
        return stale
    _cache_put(key, result)
    return result


# ─────────────────────────────────────────────────────────────
# INSTRUMENT SYMBOL RESOLUTION
# ─────────────────────────────────────────────────────────────

def _ref(instrument_id: int):
    from app.instruments import snapshot
    return snapshot.get(instrument_id)


def _kite_meta(instrument_id: int) -> dict:
    r = _ref(instrument_id)
    if not r:
        return {}
    return dict(r.vendor_symbols.get("kite") or {})


def _display(instrument_id: int) -> str:
    r = _ref(instrument_id)
    return r.symbol if r else "UNKNOWN"


def _strike_step(instrument_id: int) -> float:
    r = _ref(instrument_id)
    return float(r.strike_step) if r and r.strike_step else 50.0


def _spot_symbol(instrument_id: int) -> Optional[str]:
    """Index quote symbol "{exchange}:{tradingsymbol}"."""
    m = _kite_meta(instrument_id)
    exch, ts = m.get("exchange"), m.get("tradingsymbol")
    return f"{exch}:{ts}" if exch and ts else None


def _spot_instrument_ids() -> list[int]:
    from app.instruments import snapshot
    return [r.instrument_id for r in snapshot.all_active()
            if (r.vendor_symbols.get("kite") or {}).get("tradingsymbol")]


# ─────────────────────────────────────────────────────────────
# SDK BOUNDARY
# ─────────────────────────────────────────────────────────────

_client = None
_client_lock = threading.Lock()
_client_failed_until = 0.0
_CLIENT_FAIL_BACKOFF = 30.0
_index_token: dict = {}   # instrument_id -> index instrument_token (for history)


def reset_client() -> None:
    global _client, _client_failed_until
    with _client_lock:
        _client = None
        _client_failed_until = 0.0


def _build_kite(require_token: bool):
    """Construct a KiteConnect client. `instruments()` needs no token (public),
    but quotes/history do. Raises RuntimeError when a required token is missing
    or the SDK is absent."""
    from app.core import kite_token_store
    from app.core.config import settings

    if not settings.KITE_API_KEY:
        raise RuntimeError("KITE_API_KEY not set")
    token = kite_token_store.get_access_token()
    if require_token and not token:
        raise RuntimeError("Kite not connected — no access token (login flow)")

    from kiteconnect import KiteConnect
    kite = KiteConnect(api_key=settings.KITE_API_KEY)
    if token:
        kite.set_access_token(token)
    return kite


def _get_client():
    """Cached authenticated KiteConnect client (with access token). Login breaker
    prevents re-auth storms on an expired session."""
    global _client, _client_failed_until
    if _client is not None:
        return _client
    with _client_lock:
        if _client is not None:
            return _client
        if time.time() < _client_failed_until:
            raise RuntimeError("Kite backing off after recent auth failure")
        try:
            client = _build_kite(require_token=True)
        except (SystemExit, Exception) as e:
            _client_failed_until = time.time() + _CLIENT_FAIL_BACKOFF
            raise RuntimeError(f"Kite client build failed: {e}")
        _client = client
        _client_failed_until = 0.0
        logger.info("Kite client built")
        return _client


def _num(d, *keys) -> float:
    for k in keys:
        v = d.get(k) if isinstance(d, dict) else None
        if v not in (None, "", "-"):
            try:
                return float(v)
            except (TypeError, ValueError):
                continue
    return 0.0


def _extract_quote(q: dict) -> dict:
    """Normalize one Kite quote entry to our fields."""
    ohlc = q.get("ohlc") or {}
    depth = q.get("depth") or {}
    buy = (depth.get("buy") or [{}])
    sell = (depth.get("sell") or [{}])
    return {
        "ltp": _num(q, "last_price"),
        "oi": _num(q, "oi"),
        "volume": _num(q, "volume", "volume_traded"),
        "prev_close": _num(ohlc, "close"),
        "open": _num(ohlc, "open"),
        "high": _num(ohlc, "high"),
        "low": _num(ohlc, "low"),
        "bid": _num(buy[0], "price") if buy else 0.0,
        "ask": _num(sell[0], "price") if sell else 0.0,
        "instrument_token": int(q.get("instrument_token") or 0),
    }


def _kite_quote(symbols: list[str]) -> dict[str, dict]:
    """Batched quote for many "EXCH:TRADINGSYMBOL" symbols → {sym: fields}.
    Never raises; {} on failure (→ unavailable)."""
    if not symbols:
        return {}
    try:
        kite = _get_client()
        raw = kite.quote(symbols)  # accepts a list or *args
        if not isinstance(raw, dict):
            return {}
        return {sym: _extract_quote(q) for sym, q in raw.items() if isinstance(q, dict)}
    except (SystemExit, Exception) as e:
        _note_auth_failure(e)
        logger.warning(f"Kite quote failed ({len(symbols)} syms): {e}")
        return {}


def _note_auth_failure(e: Exception) -> None:
    """Trip the login breaker on a token/permission error so we stop hammering
    an expired session."""
    global _client, _client_failed_until
    name = type(e).__name__
    if name in ("TokenException", "PermissionException"):
        with _client_lock:
            _client = None
            _client_failed_until = time.time() + _CLIENT_FAIL_BACKOFF


def is_connected() -> bool:
    try:
        kite = _get_client()
        return bool(kite.profile())
    except (SystemExit, Exception) as e:
        _note_auth_failure(e)
        return False


# ─────────────────────────────────────────────────────────────
# INSTRUMENT DUMP (public — no token) → option/futures resolution
# ─────────────────────────────────────────────────────────────

_INSTR_TTL = 12 * 3600.0
_instr_lock = threading.Lock()
# opt[(NAME, EXCH)] -> list[{strike, otype, tradingsymbol, token, expiry(date)}]
# fut[(NAME, EXCH)] -> list[{tradingsymbol, token, expiry(date)}]
_instr: dict = {"loaded_at": 0.0, "opt": {}, "fut": {}}


def _load_instruments(force: bool = False) -> None:
    if not force and _instr["opt"] and (time.time() - _instr["loaded_at"] < _INSTR_TTL):
        return
    with _instr_lock:
        if not force and _instr["opt"] and (time.time() - _instr["loaded_at"] < _INSTR_TTL):
            return
        opt: dict = {}
        fut: dict = {}
        try:
            kite = _build_kite(require_token=False)  # instruments() is public
            rows = []
            for exch in ("NFO", "BFO"):
                try:
                    rows += kite.instruments(exch)
                except (SystemExit, Exception) as e:
                    logger.warning(f"Kite instruments({exch}) failed: {e}")
            for r in rows:
                name = str(r.get("name") or "").upper()
                exch = r.get("exchange")
                itype = r.get("instrument_type")
                expiry = r.get("expiry") or None
                if hasattr(expiry, "year") and not isinstance(expiry, str):
                    exp = expiry if not isinstance(expiry, datetime) else expiry.date()
                else:
                    exp = _parse_expiry(str(expiry)) if expiry else None
                key = (name, exch)
                if itype in ("CE", "PE"):
                    try:
                        strike = float(r.get("strike") or 0)
                    except (TypeError, ValueError):
                        continue
                    opt.setdefault(key, []).append({
                        "strike": strike, "otype": itype,
                        "tradingsymbol": r.get("tradingsymbol"),
                        "token": int(r.get("instrument_token") or 0),
                        "expiry": exp,
                    })
                elif itype == "FUT":
                    fut.setdefault(key, []).append({
                        "tradingsymbol": r.get("tradingsymbol"),
                        "token": int(r.get("instrument_token") or 0),
                        "expiry": exp,
                    })
        except (SystemExit, Exception) as e:
            logger.warning(f"Kite instrument load failed: {e}")
            return
        if opt or fut:
            _instr["opt"], _instr["fut"], _instr["loaded_at"] = opt, fut, time.time()
            logger.info("Kite instruments loaded: %d option underlyings, %d futures",
                        len(opt), len(fut))


def sync_instruments() -> dict:
    """Force a fresh instrument-dump reload (the /instruments/sync endpoint)."""
    _load_instruments(force=True)
    return {
        "loaded_at": _instr["loaded_at"],
        "option_underlyings": len(_instr["opt"]),
        "futures_underlyings": len(_instr["fut"]),
    }


def _parse_expiry(s: str):
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d-%b-%Y"):
        try:
            return datetime.strptime(s.strip(), fmt).date()
        except (ValueError, AttributeError):
            continue
    return None


def _nearest_expiry_options(instrument_id: int, expiry_date: Optional[str]):
    m = _kite_meta(instrument_id)
    name = (m.get("options_underlying") or "").upper()
    exch = m.get("options_exchange") or "NFO"
    _load_instruments()
    rows = _instr["opt"].get((name, exch)) or []
    if not rows:
        return None, []
    today = datetime.now(timezone.utc).date()
    expiries = sorted({r["expiry"] for r in rows if r["expiry"] and r["expiry"] >= today})
    if not expiries:
        return None, []
    target = expiries[0]
    if expiry_date:
        try:
            want = datetime.strptime(expiry_date, "%Y-%m-%d").date()
            target = next((e for e in expiries if e >= want), expiries[0])
        except ValueError:
            pass
    legs = [r for r in rows if r["expiry"] == target]
    return target.strftime("%Y-%m-%d"), legs


def _nearest_future(instrument_id: int) -> Optional[dict]:
    m = _kite_meta(instrument_id)
    name = (m.get("options_underlying") or "").upper()
    exch = m.get("futures_exchange") or m.get("options_exchange") or "NFO"
    _load_instruments()
    rows = _instr["fut"].get((name, exch)) or []
    today = datetime.now(timezone.utc).date()
    upcoming = sorted((r for r in rows if r["expiry"] and r["expiry"] >= today),
                      key=lambda r: r["expiry"])
    return upcoming[0] if upcoming else None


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
    return _unavailable_spot(instrument_id)


def _unavailable_spot(instrument_id: int) -> dict:
    """Mock-SHAPED payload tagged 'unavailable' — the scheduler skips it, so no
    fake row is persisted while Kite is selected."""
    from app.ingestion.providers.mock_provider import get_spot as mock_spot
    result = mock_spot(instrument_id)
    result["source"] = "unavailable"
    return result


def _refresh_all_spots() -> None:
    """One batched quote() for every index spot + record its instrument_token
    (used by history)."""
    now_iso = datetime.now(timezone.utc).isoformat()
    insts = _spot_instrument_ids()
    syms = {i: _spot_symbol(i) for i in insts}
    quotes = _kite_quote([syms[i] for i in insts if syms[i]])
    for iid in insts:
        q = quotes.get(syms[iid] or "")
        if q and q.get("ltp"):
            if q.get("instrument_token"):
                _index_token[iid] = q["instrument_token"]
            ltp = float(q["ltp"])
            prev = float(q.get("prev_close") or 0) or ltp
            live = {
                "instrument_id": iid, "symbol": _display(iid), "last_price": ltp,
                "open_price": q.get("open") or None, "high_price": q.get("high") or None,
                "low_price": q.get("low") or None, "prev_close": prev,
                "change_pct": round((ltp - prev) / prev * 100, 3) if prev else 0.0,
                "volume": int(q.get("volume") or 0) or None, "india_vix": None,
                "snap_ts": now_iso, "source": "kite",
            }
            _LAST_GOOD[("spot", iid)] = live
            _cache_put(("spot", iid), live)
        elif ("spot", iid) in _LAST_GOOD:
            stale = dict(_LAST_GOOD[("spot", iid)])
            stale["source"] = "kite_cached"
            _cache_put(("spot", iid), stale)
        else:
            _cache_put(("spot", iid), _unavailable_spot(iid))


# ─────────────────────────────────────────────────────────────
# FUTURES
# ─────────────────────────────────────────────────────────────

def get_futures(instrument_id: int) -> dict:
    cached = _cache_get(("futures", instrument_id), _SPOT_TTL)
    if cached is not None:
        return cached

    fut = _nearest_future(instrument_id)
    m = _kite_meta(instrument_id)
    exch = m.get("futures_exchange") or m.get("options_exchange") or "NFO"
    if fut:
        sym = f"{exch}:{fut['tradingsymbol']}"
        q = _kite_quote([sym]).get(sym)
        if q and q.get("ltp"):
            fltp = float(q["ltp"])
            fprev = float(q.get("prev_close") or 0) or fltp
            out = {
                "instrument_id": instrument_id, "symbol": _display(instrument_id),
                "futures_symbol": sym, "last_price": fltp, "prev_close": fprev,
                "change": round(fltp - fprev, 2),
                "change_pct": round((fltp - fprev) / fprev * 100, 3) if fprev else 0.0,
                "volume": int(q.get("volume") or 0), "open_price": q.get("open") or None,
                "high_price": q.get("high") or None, "low_price": q.get("low") or None,
                "snap_ts": datetime.now(timezone.utc).isoformat(), "source": "kite",
            }
            _LAST_GOOD[("futures", instrument_id)] = out
            _cache_put(("futures", instrument_id), out)
            return out
    if ("futures", instrument_id) in _LAST_GOOD:
        stale = dict(_LAST_GOOD[("futures", instrument_id)])
        stale["source"] = "kite_cached"
        _cache_put(("futures", instrument_id), stale)
        return stale
    return _unavailable_futures(instrument_id)


def _unavailable_futures(instrument_id: int) -> dict:
    return {
        "instrument_id": instrument_id, "symbol": _display(instrument_id),
        "futures_symbol": None, "last_price": 0.0, "prev_close": 0.0, "change": 0.0,
        "change_pct": 0.0, "volume": 0, "open_price": None, "high_price": None,
        "low_price": None, "snap_ts": datetime.now(timezone.utc).isoformat(),
        "source": "unavailable",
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
    candles = _kite_history(instrument_id, days, resolution)
    if candles:
        return {"instrument_id": instrument_id, "candles": candles, "source": "kite"}
    return {"instrument_id": instrument_id, "candles": [], "source": "unavailable"}


def _kite_history(instrument_id: int, days: int, resolution: str) -> list[dict]:
    try:
        token = _index_token.get(instrument_id)
        if not token:
            # Resolve the index instrument_token via a spot quote first.
            get_spot(instrument_id)
            token = _index_token.get(instrument_id)
        if not token:
            return []
        kite = _get_client()
        now = datetime.now(timezone.utc)
        interval = "day" if resolution.upper() in ("D", "1D", "DAY") else "60minute"
        raw = kite.historical_data(token, now - timedelta(days=days), now, interval)
        out = []
        for c in raw or []:
            d = c.get("date")
            ts = int(d.timestamp()) if hasattr(d, "timestamp") else 0
            out.append({
                "ts": ts, "open": float(c.get("open", 0) or 0),
                "high": float(c.get("high", 0) or 0), "low": float(c.get("low", 0) or 0),
                "close": float(c.get("close", 0) or 0), "volume": int(c.get("volume", 0) or 0),
            })
        return out
    except (SystemExit, Exception) as e:
        _note_auth_failure(e)
        logger.warning(f"Kite history failed for {instrument_id}: {e}")
        return []


# ─────────────────────────────────────────────────────────────
# OPTION CHAIN  (dump + ONE batched quote)
# ─────────────────────────────────────────────────────────────

def get_option_chain(instrument_id: int, expiry_date: Optional[str] = None) -> dict:
    return _serve(
        ("chain", instrument_id, expiry_date),
        _CHAIN_TTL,
        lambda: _fetch_option_chain(instrument_id, expiry_date),
    )


def _fetch_option_chain(instrument_id: int, expiry_date: Optional[str] = None) -> dict:
    try:
        expiry, legs = _nearest_expiry_options(instrument_id, expiry_date)
        if not legs:
            raise ValueError("no Kite option contracts in dump")

        spot_d = get_spot(instrument_id)
        spot = float(spot_d.get("last_price") or 0) if spot_d.get("source") in ("kite", "kite_cached") else 0.0

        strikes = sorted({leg["strike"] for leg in legs})
        if spot > 0:
            atm = min(strikes, key=lambda s: abs(s - spot))
            ai = strikes.index(atm)
            lo, hi = max(0, ai - _CHAIN_STRIKES), min(len(strikes), ai + _CHAIN_STRIKES + 1)
            keep = set(strikes[lo:hi])
        else:
            keep = set(strikes[: 2 * _CHAIN_STRIKES + 1])
        window = [leg for leg in legs if leg["strike"] in keep]

        m = _kite_meta(instrument_id)
        exch = m.get("options_exchange") or "NFO"
        sym_of = {leg["tradingsymbol"]: leg for leg in window}
        symbols = [f"{exch}:{leg['tradingsymbol']}" for leg in window]

        # Near-month future for fp.
        fut = _nearest_future(instrument_id)
        fut_sym = f"{m.get('futures_exchange') or exch}:{fut['tradingsymbol']}" if fut else None
        if fut_sym:
            symbols.append(fut_sym)

        quotes = _kite_quote(symbols)
        if not quotes:
            raise ValueError("no Kite quotes for chain")
        fp = float(quotes.get(fut_sym, {}).get("ltp") or 0) if fut_sym else 0.0

        t_years = _t_years(expiry)
        raw_legs = []
        for leg in window:
            q = quotes.get(f"{exch}:{leg['tradingsymbol']}")
            if not q or not (q.get("ltp") or q.get("oi")):
                continue
            raw_legs.append({
                "strike": leg["strike"], "option_type": leg["otype"],
                "ltp": float(q.get("ltp") or 0), "oi": int(q.get("oi") or 0),
                "oi_change": 0,  # Kite quote carries no day OI change
                "volume": int(q.get("volume") or 0),
                "bid": float(q.get("bid") or 0), "ask": float(q.get("ask") or 0),
            })
        if not raw_legs:
            raise ValueError("no priced Kite legs")
        return _assemble_chain(instrument_id, spot, fp, t_years, expiry, raw_legs)

    except (SystemExit, Exception) as e:
        _note_auth_failure(e)
        logger.warning(f"Kite chain failed — unavailable: {e}")
        return {
            "instrument_id": instrument_id,
            "snap_ts": datetime.now(timezone.utc).isoformat(),
            "expiry_date": expiry_date or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            "spot": 0.0, "fp": 0.0, "atm_strike": 0.0,
            "total_call_oi": 0, "total_put_oi": 0, "pcr_oi": 1.0,
            "rows": [], "source": "unavailable",
        }


def _assemble_chain(instrument_id, spot, fp, t_years, expiry, raw_legs) -> dict:
    disc = math.exp(-_RISK_FREE * t_years)
    by_strike: dict[float, dict[str, float]] = {}
    for leg in raw_legs:
        if leg["ltp"] > 0:
            by_strike.setdefault(leg["strike"], {})[leg["option_type"]] = leg["ltp"]
    parity = [(abs(k - spot), k, v["CE"], v["PE"]) for k, v in by_strike.items()
              if "CE" in v and "PE" in v and spot > 0]
    if parity:
        _, k, c, p = min(parity)
        forward = k + (c - p) / disc
    elif spot > 0:
        forward = spot * math.exp(_RISK_FREE * t_years)
    else:
        forward = fp

    rows, total_call, total_put = [], 0, 0
    for leg in raw_legs:
        otype, strike, ltp, oi = leg["option_type"], leg["strike"], leg["ltp"], leg["oi"]
        iv = implied_vol(otype, ltp, forward or spot, strike, t_years)
        g = greeks(otype, forward or spot, strike, t_years, (iv or 0.0) / 100.0)
        rows.append({**leg, "iv": iv, "delta": g["delta"], "theta": g["theta"],
                     "vega": g["vega"], "gamma": g["gamma"]})
        if otype == "CE":
            total_call += oi
        else:
            total_put += oi

    pcr = round(total_put / total_call, 4) if total_call else 1.0
    logger.info("Kite chain: %s %d rows PCR=%s", _display(instrument_id), len(rows), pcr)
    return {
        "instrument_id": instrument_id,
        "snap_ts": datetime.now(timezone.utc).isoformat(),
        "expiry_date": expiry, "spot": spot, "fp": fp,
        "atm_strike": _nearest_atm(spot, rows, _strike_step(instrument_id)),
        "total_call_oi": total_call, "total_put_oi": total_put, "pcr_oi": pcr,
        "rows": rows, "source": "kite",
    }


# ─────────────────────────────────────────────────────────────
# HELPERS
# ─────────────────────────────────────────────────────────────

def _t_years(expiry: str) -> float:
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
