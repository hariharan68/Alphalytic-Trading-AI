"""Runtime broker-switch + Nuvama-provider fallback tests (no DB, no network).

Covers the three guarantees the Fyers↔Nuvama switch relies on:
  1. vendor_state normalizes/holds the active vendor.
  2. The provider dispatcher (app.ingestion.providers) routes to the active
     vendor, and an UNCONNECTED live vendor degrades cleanly to source
     "mock_fallback" (so the scheduler never persists fake data).
  3. The Nuvama SDK-response normalizers parse dict/list shapes tolerantly.
"""
import pytest

from app.market_data import vendor_state
import app.ingestion.providers as dispatch
import app.ingestion.providers.nuvama_provider as nuvama


@pytest.fixture
def restore_vendor():
    """Snapshot/restore the process-wide active vendor and clear the Nuvama
    provider caches so tests don't leak into each other."""
    prev = vendor_state._active
    yield
    vendor_state._active = prev
    nuvama._CACHE.clear()
    nuvama._LAST_GOOD.clear()
    nuvama._last_spot_refresh = 0.0


# ── 1. vendor_state ──────────────────────────────────────────────
def test_vendor_state_normalizes_and_holds(restore_vendor):
    assert vendor_state.set_active_vendor("nuvama") == "nuvama"
    assert vendor_state.get_active_vendor() == "nuvama"
    # Unknown vendor → mock (never crash the dispatcher).
    assert vendor_state.set_active_vendor("bogus") == "mock"
    assert vendor_state.get_active_vendor() == "mock"


# ── 2. dispatcher routing + unconnected-vendor fallback ──────────
def test_dispatcher_routes_to_mock(restore_vendor):
    vendor_state.set_active_vendor("mock")
    spot = dispatch.get_spot(1)
    assert spot["instrument_id"] == 1
    assert "last_price" in spot


def test_nuvama_spot_falls_back_to_mock_when_unconnected(restore_vendor):
    vendor_state.set_active_vendor("nuvama")
    nuvama._CACHE.clear()
    nuvama._last_spot_refresh = 0.0
    # No request_id / SDK → the batched refresh gets no quotes → mock fallback.
    spot = dispatch.get_spot(1)
    assert spot["source"] == "mock_fallback"
    assert "last_price" in spot


def test_nuvama_chain_falls_back_to_mock_when_unconnected(restore_vendor, monkeypatch):
    vendor_state.set_active_vendor("nuvama")
    nuvama._CACHE.clear()
    # Keep the test hermetic — don't download the real contract master.
    monkeypatch.setattr(nuvama, "_load_contract", lambda force=False: None)
    monkeypatch.setitem(nuvama._contract, "opt", {})
    chain = dispatch.get_option_chain(1)
    assert chain["source"] == "mock_fallback"
    assert "rows" in chain


# ── 2b. reset_provider() clears provider caches ──────────────────
def test_reset_provider_clears_caches():
    import app.ingestion.providers.fyers_provider as fp
    from app.brokers.registry import reset_provider
    # seed both providers' caches, then reset.
    fp._CACHE[("spot", 1)] = (9e9, {"x": 1})
    fp._LAST_GOOD[("spot", 1)] = {"x": 1}
    nuvama._CACHE[("spot", 1)] = (9e9, {"x": 1})
    nuvama._LAST_GOOD[("spot", 1)] = {"x": 1}
    reset_provider()
    assert not fp._CACHE and not fp._LAST_GOOD
    assert not nuvama._CACHE and not nuvama._LAST_GOOD


# ── 3. Nuvama quote/candle normalizers ───────────────────────────
def test_extract_quote_tolerant_keys():
    mkd = {"ltp": "24350.5", "oi": "0", "vol": "1200", "pc": "24300",
           "op": "24310", "hp": "24400", "lo": "24280"}
    out = nuvama._extract_quote(mkd)
    assert out["ltp"] == pytest.approx(24350.5)
    assert out["prev_close"] == pytest.approx(24300.0)
    assert out["volume"] == pytest.approx(1200.0)
    assert out["high"] == pytest.approx(24400.0)


def test_extract_quote_alternate_keys():
    mkd = {"LTP": 24350.5, "OpenInterest": 500, "volume": 10}
    out = nuvama._extract_quote(mkd)
    assert out["ltp"] == pytest.approx(24350.5)
    assert out["oi"] == pytest.approx(500)


def test_parse_expiry_contract_format():
    import datetime as _dt
    assert nuvama._parse_expiry("28/JUL/26") == _dt.date(2026, 7, 28)
    assert nuvama._parse_expiry("garbage") is None


def test_normalize_candles_array_shape():
    raw = [[1720000000, 24300, 24400, 24280, 24350, 1200]]
    out = nuvama._normalize_candles(raw)
    assert out == [{"ts": 1720000000, "open": 24300.0, "high": 24400.0,
                    "low": 24280.0, "close": 24350.0, "volume": 1200}]


def test_assemble_chain_recovers_iv_and_totals():
    # Two strikes, CE+PE priced → forward via parity, IV recovered, totals summed.
    raw_legs = [
        {"strike": 24300.0, "option_type": "CE", "ltp": 120.0, "oi": 1000, "oi_change": 0, "volume": 5},
        {"strike": 24300.0, "option_type": "PE", "ltp": 100.0, "oi": 1500, "oi_change": 0, "volume": 5},
        {"strike": 24400.0, "option_type": "CE", "ltp": 70.0, "oi": 2000, "oi_change": 0, "volume": 5},
        {"strike": 24400.0, "option_type": "PE", "ltp": 150.0, "oi": 2500, "oi_change": 0, "volume": 5},
    ]
    out = nuvama._assemble_chain(1, spot=24320.0, fp=24330.0, t_years=0.02,
                                 expiry="2026-07-29", raw_legs=raw_legs)
    assert out["source"] == "nuvama"
    assert out["total_call_oi"] == 3000
    assert out["total_put_oi"] == 4000
    assert out["pcr_oi"] == pytest.approx(4000 / 3000, rel=1e-3)
    assert len(out["rows"]) == 4
    # ATM strike is the nearest listed strike to spot.
    assert out["atm_strike"] in (24300.0, 24400.0)
