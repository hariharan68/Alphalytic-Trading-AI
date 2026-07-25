"""Zerodha Kite provider + credential tests (no DB, no network).

Covers: quote normalization, instrument-dump chain resolution, the no-mock
"unavailable" failure policy (Kite never serves mock prices), chain assembly,
and credential validation.
"""
import datetime as _dt

import pytest

from app.market_data import vendor_state
import app.ingestion.providers as dispatch
import app.ingestion.providers.kite_provider as kp


@pytest.fixture
def restore():
    prev = vendor_state._active
    yield
    vendor_state._active = prev
    kp._CACHE.clear()
    kp._LAST_GOOD.clear()
    kp._last_spot_refresh = 0.0


# ── vendor wiring ────────────────────────────────────────────────
def test_kite_in_vendors():
    assert "kite" in vendor_state.VENDORS


# ── quote normalizer ─────────────────────────────────────────────
def test_extract_quote_maps_ohlc_and_depth():
    q = {
        "instrument_token": 256265,
        "last_price": 24350.5,
        "ohlc": {"open": 24300, "high": 24400, "low": 24280, "close": 24310},
        "volume": 1000, "oi": 500,
        "depth": {"buy": [{"price": 24350.0}], "sell": [{"price": 24351.0}]},
    }
    out = kp._extract_quote(q)
    assert out["ltp"] == pytest.approx(24350.5)
    assert out["prev_close"] == pytest.approx(24310)
    assert out["open"] == pytest.approx(24300)
    assert out["oi"] == pytest.approx(500)
    assert out["bid"] == pytest.approx(24350.0)
    assert out["ask"] == pytest.approx(24351.0)
    assert out["instrument_token"] == 256265


# ── instrument-dump chain resolution (mocked, no network) ────────
def test_nearest_expiry_options_picks_nearest(monkeypatch):
    today = _dt.date.today()
    near = today + _dt.timedelta(days=3)
    far = today + _dt.timedelta(days=10)
    fake = {
        ("NIFTY", "NFO"): [
            {"strike": 24000.0, "otype": "CE", "tradingsymbol": "NIFTYnearCE", "token": 1, "expiry": near},
            {"strike": 24000.0, "otype": "PE", "tradingsymbol": "NIFTYnearPE", "token": 2, "expiry": near},
            {"strike": 24100.0, "otype": "CE", "tradingsymbol": "NIFTYfarCE", "token": 3, "expiry": far},
        ]
    }
    monkeypatch.setattr(kp, "_load_instruments", lambda force=False: None)
    monkeypatch.setitem(kp._instr, "opt", fake)
    expiry, legs = kp._nearest_expiry_options(1, None)
    assert expiry == near.strftime("%Y-%m-%d")
    assert len(legs) == 2 and all(l["expiry"] == near for l in legs)


# ── no-mock failure policy ───────────────────────────────────────
def test_kite_spot_unavailable_not_mock_when_unconnected(restore, monkeypatch):
    from app.core.config import settings
    monkeypatch.setattr(settings, "KITE_API_KEY", "", raising=False)  # no client possible
    vendor_state.set_active_vendor("kite")
    kp._CACHE.clear()
    kp._last_spot_refresh = 0.0
    spot = dispatch.get_spot(1)
    assert spot["source"] == "unavailable"     # NEVER "mock_fallback" for Kite
    assert "last_price" in spot


def test_kite_chain_unavailable_not_mock(restore, monkeypatch):
    vendor_state.set_active_vendor("kite")
    kp._CACHE.clear()
    monkeypatch.setattr(kp, "_load_instruments", lambda force=False: None)
    monkeypatch.setitem(kp._instr, "opt", {})
    chain = dispatch.get_option_chain(1)
    assert chain["source"] == "unavailable"
    assert chain["rows"] == []


# ── chain assembly ───────────────────────────────────────────────
def test_assemble_chain_totals_and_iv():
    raw = [
        {"strike": 24300.0, "option_type": "CE", "ltp": 120.0, "oi": 1000, "oi_change": 0, "volume": 5},
        {"strike": 24300.0, "option_type": "PE", "ltp": 100.0, "oi": 1500, "oi_change": 0, "volume": 5},
        {"strike": 24400.0, "option_type": "CE", "ltp": 70.0, "oi": 2000, "oi_change": 0, "volume": 5},
        {"strike": 24400.0, "option_type": "PE", "ltp": 150.0, "oi": 2500, "oi_change": 0, "volume": 5},
    ]
    out = kp._assemble_chain(1, spot=24320.0, fp=24330.0, t_years=0.02, expiry="2026-07-29", raw_legs=raw)
    assert out["source"] == "kite"
    assert out["total_call_oi"] == 3000 and out["total_put_oi"] == 4000
    assert out["pcr_oi"] == pytest.approx(4000 / 3000, rel=1e-3)
    assert len(out["rows"]) == 4


# ── credentials ──────────────────────────────────────────────────
def test_kite_credentials_validation(monkeypatch):
    from app.services import kite_auth_service as ksvc
    from app.services.fyers_auth_service import FyersAuthError
    from app.core import env_file
    from app.core.config import settings

    monkeypatch.setattr(env_file, "set_env_values", lambda *a, **k: None)
    with pytest.raises(FyersAuthError):
        ksvc.save_credentials("", "secret", "AB1234")   # empty api key
    monkeypatch.setattr(settings, "KITE_API_KEY", "", raising=False)
    monkeypatch.setattr(settings, "KITE_API_SECRET", "", raising=False)
    status = ksvc.save_credentials("myapikey", "myapisecret", "AB1234")
    assert status["configured"] is True
    assert "myapisecret" not in str(status)   # secret never returned
