"""
app/instruments/seed.py
-----------------------
Canonical seed data for the Instrument Master.

This is the single Python-side source of truth for the built-in instruments
(NIFTY 50, SENSEX). It replaces the values that used to be hardcoded across the
providers/engines:

    fyers_provider._SPOT_SYMBOLS / _OPTION_SYMBOLS   → vendor_symbols["fyers"]
    fyers_provider._near_month_futures_symbol()      → vendor_symbols["fyers"]["futures_template"] + expiry_rule
    mock_provider._STEP                              → strike_step
    options_math.LOT_SIZE                            → lot_size
    options_lab_service._SYMBOLS / index._SYMBOLS    → display_name

`_seed_instruments()` in app/main.py upserts these on startup (fresh dev DBs).
The equivalent one-time UPDATE for the already-live DB lives in the Alembic
migration `debc9e15fc9b_instrument_master_rich_columns` — keep the two in sync.

Adding a new instrument = add a dict here (and let the importer service create
the row). Nothing else in the app should hardcode instrument attributes.
"""
from __future__ import annotations

from typing import Any

# expiry_rule vocabulary (interpreted by the generic expiry engine in M3):
#   MONTHLY_LAST_THU  — monthly expiry on the last Thursday (current behavior for
#                       both NIFTY & SENSEX futures in fyers_provider today).
# M3 adds WEEKLY_* and per-exchange calendar rules.

DEFAULT_INSTRUMENTS: list[dict[str, Any]] = [
    {
        "instrument_id": 1,
        "symbol": "NIFTY50",
        "display_name": "NIFTY 50",
        "exchange": "NSE",
        "segment": "INDEX",
        "instrument_type": "INDEX",
        "underlying": None,
        "lot_size": 65,
        "tick_size": 0.05,
        "strike_step": 50,
        "expiry_rule": "MONTHLY_LAST_THU",       # futures (monthly)
        "option_expiry_rule": "WEEKLY_TUE",      # weekly index options
        "vendor_symbols": {
            "fyers": {
                "spot": "NSE:NIFTY50-INDEX",
                "option": "NSE:NIFTY50-INDEX",
                "futures_template": "NSE:NIFTY{yy}{mon}FUT",
            },
            # Nuvama (Edelweiss) API Connect. Instruments are keyed by exchange
            # TOKEN + exchange; the quote/streaming symbol is "{token}_{exchange}"
            # (index tokens are NEGATIVE). Tokens verified against the Nuvama
            # contract master (instruments.zip). Option strikes + the current
            # futures are resolved from that master at runtime by
            # (options_underlying, options_exchange) — see nuvama_provider.
            "nuvama": {
                "exchange": "NSE",
                "token": "-29",                # Nifty 50 index (INDEX/NSE)
                "symbol": "Nifty 50",
                "options_underlying": "NIFTY",
                "options_exchange": "NFO",
                "futures_exchange": "NFO",
            },
            # Zerodha Kite Connect. Quote symbol = "{exchange}:{tradingsymbol}".
            # Option strikes + futures are resolved from Kite's daily instrument
            # dump by (options_underlying "name", options_exchange). See
            # kite_provider.
            "kite": {
                "exchange": "NSE",
                "tradingsymbol": "NIFTY 50",
                "options_underlying": "NIFTY",
                "options_exchange": "NFO",
                "futures_exchange": "NFO",
            },
        },
        "snapshot_enabled": True,
        "status": "ACTIVE",
        "is_active": True,
    },
    {
        "instrument_id": 2,
        "symbol": "SENSEX",
        "display_name": "SENSEX",
        "exchange": "BSE",
        "segment": "INDEX",
        "instrument_type": "INDEX",
        "underlying": None,
        "lot_size": 20,
        "tick_size": 0.05,
        "strike_step": 100,
        "expiry_rule": "MONTHLY_LAST_THU",       # futures (monthly)
        "option_expiry_rule": "WEEKLY_TUE",      # weekly index options
        "vendor_symbols": {
            "fyers": {
                "spot": "BSE:SENSEX-INDEX",
                "option": "BSE:SENSEX-INDEX",
                "futures_template": "BSE:SENSEX{yy}{mon}FUT",
            },
            "nuvama": {
                "exchange": "BSE",
                "token": "-101",               # Sensex index (INDEX/BSE)
                "symbol": "SENSEX",
                "options_underlying": "SENSEX",
                "options_exchange": "BFO",
                "futures_exchange": "BFO",
            },
            "kite": {
                "exchange": "BSE",
                "tradingsymbol": "SENSEX",
                "options_underlying": "SENSEX",
                "options_exchange": "BFO",
                "futures_exchange": "BFO",
            },
        },
        "snapshot_enabled": True,
        "status": "ACTIVE",
        "is_active": True,
    },
    {
        "instrument_id": 3,
        "symbol": "BANKNIFTY",
        "display_name": "BANK NIFTY",
        "exchange": "NSE",
        "segment": "INDEX",
        "instrument_type": "INDEX",
        "underlying": None,
        "lot_size": 30,
        "tick_size": 0.05,
        "strike_step": 100,
        "expiry_rule": "MONTHLY_LAST_THU",       # futures (monthly)
        "option_expiry_rule": "MONTHLY_LAST_THU",  # SEBI: BANKNIFTY options are MONTHLY
        "vendor_symbols": {
            "fyers": {
                "spot": "NSE:NIFTYBANK-INDEX",
                "option": "NSE:NIFTYBANK-INDEX",
                "futures_template": "NSE:BANKNIFTY{yy}{mon}FUT",
            },
            "nuvama": {
                "exchange": "NSE",
                "token": "-21",                # Nifty Bank index (INDEX/NSE)
                "symbol": "Nifty Bank",
                "options_underlying": "BANKNIFTY",
                "options_exchange": "NFO",
                "futures_exchange": "NFO",
            },
            "kite": {
                "exchange": "NSE",
                "tradingsymbol": "NIFTY BANK",
                "options_underlying": "BANKNIFTY",
                "options_exchange": "NFO",
                "futures_exchange": "NFO",
            },
        },
        "snapshot_enabled": True,
        "status": "ACTIVE",
        "is_active": True,
    },
]
