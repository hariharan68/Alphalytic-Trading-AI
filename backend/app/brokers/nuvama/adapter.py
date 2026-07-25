"""
app/brokers/nuvama/adapter.py
-----------------------------
Nuvama implementation of `BrokerAdapter`.

Same strangler pattern as the Fyers adapter: it delegates to the existing
`app.ingestion.providers.nuvama_provider` (which carries the TTL cache /
last-good / mock-fallback discipline and the assembled option chain) rather than
duplicating that logic. The provider resolves symbols/tokens from the DB-backed
Instrument Master snapshot by `instrument_id`, so this adapter stays a thin
pass-through — identical in shape to `FyersAdapter`.
"""
from __future__ import annotations

from typing import Optional

from app.brokers.base import BrokerAdapter
from app.instruments import InstrumentRef


class NuvamaAdapter(BrokerAdapter):
    name = "nuvama"
    supports_trading = False  # read-only market data for now; trading later

    def get_spot(self, ref: InstrumentRef) -> dict:
        from app.ingestion.providers.nuvama_provider import get_spot
        return get_spot(ref.instrument_id)

    def get_option_chain(self, ref: InstrumentRef, expiry_date: Optional[str] = None) -> dict:
        from app.ingestion.providers.nuvama_provider import get_option_chain
        return get_option_chain(ref.instrument_id, expiry_date)

    def get_futures(self, ref: InstrumentRef) -> dict:
        from app.ingestion.providers.nuvama_provider import get_futures
        return get_futures(ref.instrument_id)

    def get_history(self, ref: InstrumentRef, days: int = 60, resolution: str = "D") -> dict:
        from app.ingestion.providers.nuvama_provider import get_history
        return get_history(ref.instrument_id, days, resolution)

    def is_connected(self) -> bool:
        try:
            from app.ingestion.providers.nuvama_provider import is_connected
            return bool(is_connected())
        except Exception:
            return False
