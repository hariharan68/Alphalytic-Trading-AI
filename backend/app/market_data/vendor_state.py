"""
app/market_data/vendor_state.py
-------------------------------
Runtime state for the ACTIVE market-data vendor (the broker currently serving
all live data: spot / futures / option-chain / history).

Why this exists
---------------
Vendor selection used to be a static `.env` literal (`settings.MARKET_DATA_VENDOR`)
read directly by the provider dispatcher and the adapter registry. That made the
data source a deploy-time constant — there was no way to switch brokers while the
app runs. This module holds the choice as mutable, process-wide state so the user
can flip Fyers ↔ Nuvama at runtime and every market-data caller reroutes at once.

Design (mirrors app.core.token_store)
-------------------------------------
- A tiny SYNC in-memory holder. The provider dispatcher
  (`app.ingestion.providers`) and the registry read it on the hot path via
  `get_active_vendor()` — sync, no DB, no await.
- Durable persistence lives in `broker_connections` (see
  `app.brokers.connections.get_active_source` / `set_active_source`). On startup
  the lifespan hydrates this holder from the DB (`load_active_vendor_into_state`);
  the switch endpoint updates both the DB and this holder in one call.
- `None` in-memory means "not hydrated yet" → we fall back to
  `settings.MARKET_DATA_VENDOR` (the bootstrap default) so a pre-hydration sync
  caller still gets a sane vendor.
"""
from __future__ import annotations

import logging
from typing import Optional

from app.core.config import settings

logger = logging.getLogger(__name__)

#: Known vendor keys. "mock" is always available (no auth); the others need a
#: live broker connection to serve real data.
VENDORS = ("mock", "fyers", "nuvama", "kite")

# Process-wide active vendor. None until hydrated → falls back to the settings
# default. Never read this directly; go through get_active_vendor().
_active: Optional[str] = None


def _normalize(vendor: Optional[str]) -> str:
    v = (vendor or "").strip().lower()
    return v if v in VENDORS else "mock"


def get_active_vendor() -> str:
    """The vendor currently serving market data ("mock" | "fyers" | "nuvama").

    Falls back to `settings.MARKET_DATA_VENDOR` before the DB has hydrated the
    in-memory state, so the very first sync calls still resolve a real vendor.
    """
    if _active is not None:
        return _active
    return _normalize(settings.MARKET_DATA_VENDOR)


def set_active_vendor(vendor: str) -> str:
    """Set the in-memory active vendor. Persistence is the caller's job (the
    switch endpoint writes broker_connections, then calls this). Returns the
    normalized value actually stored."""
    global _active
    _active = _normalize(vendor)
    logger.info("active market-data vendor set to %s", _active)
    return _active


def is_hydrated() -> bool:
    """True once the durable choice has been loaded (or explicitly set)."""
    return _active is not None
