"""
app/ingestion/providers/__init__.py
-----------------------------------
Provider selector. Routes market-data calls to the live Fyers provider, the live
Nuvama provider, or the mock provider based on the RUNTIME active vendor
(`app.market_data.vendor_state.get_active_vendor()`).

This used to dispatch on the static `settings.MARKET_DATA_VENDOR` literal, which
made the data source a deploy-time constant. It now reads the runtime active
vendor so a user can switch Fyers ↔ Nuvama at runtime (via /market-data/source)
and every caller reroutes at once — no restart, no code change at call sites.

Import these from `app.ingestion.providers` (not from a specific provider
module) so the active-vendor switch takes effect everywhere.
"""
from app.market_data.vendor_state import get_active_vendor


def _live_module(vendor: str):
    """Return the live provider module for a vendor, or None for mock/unknown."""
    if vendor == "fyers":
        from app.ingestion.providers import fyers_provider
        return fyers_provider
    if vendor == "nuvama":
        from app.ingestion.providers import nuvama_provider
        return nuvama_provider
    if vendor == "kite":
        from app.ingestion.providers import kite_provider
        return kite_provider
    return None


def get_spot(instrument_id: int) -> dict:
    mod = _live_module(get_active_vendor())
    if mod is not None:
        return mod.get_spot(instrument_id)
    from app.ingestion.providers.mock_provider import get_spot as _get_spot
    return _get_spot(instrument_id)


def get_option_chain(instrument_id: int, expiry_date=None) -> dict:
    mod = _live_module(get_active_vendor())
    if mod is not None:
        return mod.get_option_chain(instrument_id, expiry_date)
    from app.ingestion.providers.mock_provider import get_option_chain as _get_chain
    if expiry_date is None:
        return _get_chain(instrument_id)
    return _get_chain(instrument_id, expiry_date)


def get_futures(instrument_id: int) -> dict:
    mod = _live_module(get_active_vendor())
    if mod is not None:
        return mod.get_futures(instrument_id)
    from app.ingestion.providers.mock_provider import get_futures as _get_futures
    return _get_futures(instrument_id)


def get_history(instrument_id: int, days: int = 60, resolution: str = "D") -> dict:
    mod = _live_module(get_active_vendor())
    if mod is not None:
        return mod.get_history(instrument_id, days, resolution)
    from app.ingestion.providers.mock_provider import get_history as _get_history
    return _get_history(instrument_id, days, resolution)


def get_news_headlines(limit: int = 8) -> list:
    """News is mock-only — neither Fyers nor Nuvama expose a normalized news
    feed we consume here."""
    from app.ingestion.providers.mock_provider import get_news_headlines as _fn
    return _fn(limit)


def get_institutional_activity(trade_date: str) -> list:
    """FII/DII activity is mock-only — no live vendor provides EOD flow data."""
    from app.ingestion.providers.mock_provider import (
        get_institutional_activity as _fn,
    )
    return _fn(trade_date)
