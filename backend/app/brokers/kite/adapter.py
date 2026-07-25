"""
app/brokers/kite/adapter.py
---------------------------
Zerodha Kite implementation of `BrokerAdapter` — thin pass-through to
`app.ingestion.providers.kite_provider` (same strangler pattern as the Fyers and
Nuvama adapters). The provider owns the cache/last-good/unavailable discipline,
the instrument-dump-driven chain assembly, and symbol resolution by
`instrument_id`, so this adapter stays a shape-identical delegator.
"""
from __future__ import annotations

from typing import Optional

from app.brokers.base import BrokerAdapter
from app.instruments import InstrumentRef


class KiteAdapter(BrokerAdapter):
    name = "kite"
    supports_trading = False  # read-only market data (virtual trading stays local)

    def get_spot(self, ref: InstrumentRef) -> dict:
        from app.ingestion.providers.kite_provider import get_spot
        return get_spot(ref.instrument_id)

    def get_option_chain(self, ref: InstrumentRef, expiry_date: Optional[str] = None) -> dict:
        from app.ingestion.providers.kite_provider import get_option_chain
        return get_option_chain(ref.instrument_id, expiry_date)

    def get_futures(self, ref: InstrumentRef) -> dict:
        from app.ingestion.providers.kite_provider import get_futures
        return get_futures(ref.instrument_id)

    def get_history(self, ref: InstrumentRef, days: int = 60, resolution: str = "D") -> dict:
        from app.ingestion.providers.kite_provider import get_history
        return get_history(ref.instrument_id, days, resolution)

    def is_connected(self) -> bool:
        try:
            from app.ingestion.providers.kite_provider import is_connected
            return bool(is_connected())
        except Exception:
            return False
