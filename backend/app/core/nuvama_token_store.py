"""
app/core/nuvama_token_store.py
------------------------------
In-memory session store for Nuvama API Connect — the Nuvama analogue of
`app.core.token_store` (Fyers).

Nuvama's auth model differs from Fyers: there is no long-lived opaque access
token you pass on every call. Instead the daily login yields a `request_id`,
and the Python SDK (`APIConnect`) turns (api_key, api_secret, request_id) into a
live authenticated session object which then carries its own auth header. So the
durable credential we keep is the `request_id` (valid for the trading day);
`session_token` is stored too when the SDK exposes one, purely for status/info.

This module is the fast, sync source the Nuvama provider reads on the hot path.
Durable persistence lives in the encrypted `broker_connections` table
(request_id in the token slot, session_token in meta); on startup the lifespan
hydrates this store from there (see connections.load_nuvama_token_into_store).
Single-user app — one session at a time.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from app.core.config import settings

# ── In-memory session store ───────────────────────────────────
_store: dict = {
    "request_id":    settings.NUVAMA_REQUEST_ID or "",
    "session_token": settings.NUVAMA_ACCESS_TOKEN or "",
    "generated_at":  None,
    "is_valid":      bool(settings.NUVAMA_REQUEST_ID),
}


# ── GET ───────────────────────────────────────────────────────

def get_request_id() -> Optional[str]:
    rid = _store.get("request_id", "")
    return rid if rid else None


def get_session_token() -> Optional[str]:
    tok = _store.get("session_token", "")
    return tok if tok else None


def is_token_valid() -> bool:
    return bool(_store.get("request_id", ""))


def get_token_info() -> dict:
    """Token metadata for the status endpoint (no secrets)."""
    return {
        "has_token":    is_token_valid(),
        "generated_at": _store.get("generated_at"),
        "vendor":       "nuvama",
        "client_id":    settings.NUVAMA_CLIENT_ID,
        "api_key":      settings.NUVAMA_API_KEY,
    }


# ── SET ───────────────────────────────────────────────────────

def set_in_memory(request_id: str, session_token: Optional[str] = None) -> None:
    """Set the in-memory session — used both by the auth flow and by startup
    hydration from the DB. Also drops any cached SDK client so the next call
    rebuilds it against the new session."""
    _store["request_id"]    = request_id or ""
    _store["session_token"] = session_token or ""
    _store["generated_at"]  = datetime.now(timezone.utc).isoformat()
    _store["is_valid"]      = bool(request_id)
    # Invalidate the provider's cached SDK client (best-effort; avoids a cycle).
    try:
        from app.ingestion.providers import nuvama_provider
        nuvama_provider.reset_client()
    except Exception:
        pass


def clear() -> None:
    """Clear the in-memory session (disconnect)."""
    _store["request_id"]    = ""
    _store["session_token"] = ""
    _store["generated_at"]  = None
    _store["is_valid"]      = False
    try:
        from app.ingestion.providers import nuvama_provider
        nuvama_provider.reset_client()
    except Exception:
        pass
