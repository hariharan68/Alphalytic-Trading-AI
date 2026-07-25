"""
app/brokers/registry.py
-----------------------
Resolves which `BrokerAdapter` serves a request.

M2: the choice is global — `settings.MARKET_DATA_VENDOR` ("mock" | "fyers") —
mirroring today's provider dispatcher, but returning a uniform adapter object
instead of module-level functions. Adapters are cached (they are stateless
wrappers over the providers' own caches).

Later phases layer richer resolution on top of the same entry point, without
changing callers:
  - per-instrument data source (`InstrumentRef` could name its vendor),
  - per-user connected broker (from `broker_connections`) for trading/live data,
  - automatic fallback to the mock adapter when a live vendor is down.
"""
from __future__ import annotations

import logging
from typing import Optional

from app.brokers.base import BrokerAdapter
from app.instruments import InstrumentRef

logger = logging.getLogger(__name__)

_ADAPTERS: dict[str, BrokerAdapter] = {}


def _build(vendor: str) -> BrokerAdapter:
    if vendor == "fyers":
        from app.brokers.fyers import FyersAdapter
        return FyersAdapter()
    if vendor == "nuvama":
        from app.brokers.nuvama import NuvamaAdapter
        return NuvamaAdapter()
    if vendor == "kite":
        from app.brokers.kite import KiteAdapter
        return KiteAdapter()
    # default / unknown → mock (safe, always available)
    from app.brokers.mock import MockAdapter
    return MockAdapter()


def get_adapter(vendor: str) -> BrokerAdapter:
    """Return the cached adapter for a vendor key ("fyers" | "nuvama" | "mock")."""
    key = (vendor or "mock").lower()
    adapter = _ADAPTERS.get(key)
    if adapter is None:
        adapter = _build(key)
        _ADAPTERS[key] = adapter
        logger.debug("built %s broker adapter", adapter.name)
    return adapter


def get_market_data_adapter(ref: Optional[InstrumentRef] = None) -> BrokerAdapter:
    """The adapter that serves market data for `ref`.

    Resolves the RUNTIME active vendor (app.market_data.vendor_state), so a
    Fyers ↔ Nuvama switch reroutes the adapter facade too. `ref` is accepted so
    per-instrument/per-user resolution can be layered on later with no call-site
    changes.
    """
    from app.market_data.vendor_state import get_active_vendor
    return get_adapter(get_active_vendor())


def reset_adapters() -> None:
    """Drop the adapter cache (used by tests / after a config change)."""
    _ADAPTERS.clear()


def reset_provider() -> None:
    """Invalidate ALL cached broker state after a connection change (connect,
    disconnect, revoke, credential change, or vendor switch).

    Clears the adapter cache AND each live provider's data caches + any cached
    authenticated SDK client, so the app can never keep serving prices — or using
    a session — created before the change. Call this from every broker state
    mutation; without it the UI can say "connected" while the scheduler keeps a
    stale provider/client. Best-effort per provider (never raises)."""
    reset_adapters()
    try:
        from app.ingestion.providers import fyers_provider
        fyers_provider.reset_caches()
    except Exception:
        logger.debug("fyers reset_caches skipped", exc_info=True)
    try:
        from app.ingestion.providers import nuvama_provider
        nuvama_provider.reset_client()
        nuvama_provider.reset_caches()
    except Exception:
        logger.debug("nuvama reset skipped", exc_info=True)
    try:
        from app.ingestion.providers import kite_provider
        kite_provider.reset_client()
        kite_provider.reset_caches()
    except Exception:
        logger.debug("kite reset skipped", exc_info=True)
