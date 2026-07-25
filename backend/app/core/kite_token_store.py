"""
app/core/kite_token_store.py
----------------------------
In-memory session store for Zerodha Kite Connect — the Kite analogue of
`token_store` (Fyers) / `nuvama_token_store`.

Kite's daily flow yields an `access_token` (exchanged from a one-time
`request_token` via the SDK). That token is the credential every Kite REST call
needs; it expires ~06:00 IST the next day, so a daily re-login is required. This
module is the fast, sync source the Kite provider reads on the hot path; the
durable home is the encrypted `broker_connections` row (hydrated on startup).
Single-user app — one shared Kite session at a time.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from app.core.config import settings

_store: dict = {
    "access_token": settings.KITE_ACCESS_TOKEN or "",
    "generated_at": None,
    "is_valid":     bool(settings.KITE_ACCESS_TOKEN),
    "source":       "env" if settings.KITE_ACCESS_TOKEN else None,
}


def _preview(token: str) -> Optional[str]:
    if not token:
        return None
    return f"{token[:4]}…{token[-4:]}" if len(token) >= 10 else "set"


# ── GET ───────────────────────────────────────────────────────

def get_access_token() -> Optional[str]:
    tok = _store.get("access_token", "")
    return tok if tok else None


def is_token_valid() -> bool:
    return bool(_store.get("access_token", ""))


def get_token_info() -> dict:
    return {
        "has_token":     is_token_valid(),
        "generated_at":  _store.get("generated_at"),
        "vendor":        "kite",
        "client_id":     settings.KITE_CLIENT_ID,
        "api_key":       settings.KITE_API_KEY,
        "token_source":  _store.get("source"),
        "token_preview": _preview(_store.get("access_token", "")),
    }


# ── SET ───────────────────────────────────────────────────────

def set_in_memory(access_token: str, source: str = "broker_connections") -> None:
    """Set the in-memory access token — used by the auth flow and startup
    hydration. Drops the provider's cached client so it rebuilds with the new
    token."""
    _store["access_token"] = access_token or ""
    _store["generated_at"] = datetime.now(timezone.utc).isoformat()
    _store["is_valid"]     = bool(access_token)
    _store["source"]       = source if access_token else None
    try:
        from app.ingestion.providers import kite_provider
        kite_provider.reset_client()
    except Exception:
        pass


def clear() -> None:
    _store["access_token"] = ""
    _store["generated_at"] = None
    _store["is_valid"]     = False
    _store["source"]       = None
    try:
        from app.ingestion.providers import kite_provider
        kite_provider.reset_client()
    except Exception:
        pass
