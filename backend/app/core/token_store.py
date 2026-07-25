"""
app/core/token_store.py
-----------------------
Manages Fyers access token storage and retrieval.
Reads from .env on startup.
Updates .env when a new token is generated.
Single user app — one token at a time.
"""
from datetime import datetime, timezone

from app.core.config import settings

# ── In-memory token store ─────────────────────────────────────
_store: dict = {
    "access_token": settings.FYERS_ACCESS_TOKEN or "",
    "generated_at": None,
    "is_valid":     False,
    "source":       "env" if settings.FYERS_ACCESS_TOKEN else None,
}


def _preview(token: str) -> str | None:
    """Masked token preview for status (first 6 … last 6), never the full token."""
    if not token or len(token) < 14:
        return "set" if token else None
    return f"{token[:6]}…{token[-6:]}"


# ─────────────────────────────────────────────────────────────
# GET
# ─────────────────────────────────────────────────────────────

def get_access_token() -> str | None:
    """Returns current access token or None if not set."""
    token = _store.get("access_token", "")
    return token if token else None


def is_token_valid() -> bool:
    """Check if we have a non-empty token."""
    return bool(_store.get("access_token", ""))


def get_token_info() -> dict:
    """Returns token metadata for status endpoint (never the raw token)."""
    return {
        "has_token":     is_token_valid(),
        "generated_at":  _store.get("generated_at"),
        "vendor":        "fyers",
        "client_id":     settings.FYERS_CLIENT_ID,
        "app_id":        settings.FYERS_APP_ID,
        "token_source":  _store.get("source"),
        "token_preview": _preview(_store.get("access_token", "")),
    }


# ─────────────────────────────────────────────────────────────
# SET
# ─────────────────────────────────────────────────────────────

def set_in_memory(token: str, source: str = "broker_connections") -> None:
    """Set the in-memory token only — no .env write.

    Used when the durable source is the DB (broker_connections): on startup we
    hydrate the fast in-memory store from the encrypted DB token without
    round-tripping through .env. See app.brokers.connections.load_fyers_token_into_store.
    """
    _store["access_token"] = token
    _store["generated_at"] = datetime.now(timezone.utc).isoformat()
    _store["is_valid"]     = bool(token)
    _store["source"]       = source if token else None


def set_access_token(token: str) -> None:
    """
    Store token in memory AND write to .env file.
    So app restart doesn't lose the token.

    NOTE: durable persistence is moving to the encrypted broker_connections
    table (app.brokers.connections.save_broker_token), called from the Fyers
    OAuth route. The .env write is kept as a backward-compatible fallback.
    """
    _store["access_token"] = token
    _store["generated_at"] = datetime.now(timezone.utc).isoformat()
    _store["is_valid"]     = True
    _store["source"]       = "oauth"

    # Persist to .env (legacy fallback; DB is now the primary durable store)
    _write_token_to_env(token)


def clear_access_token() -> None:
    """Clear token from memory and .env."""
    _store["access_token"] = ""
    _store["generated_at"] = None
    _store["is_valid"]     = False
    _store["source"]       = None
    _write_token_to_env("")


# ─────────────────────────────────────────────────────────────
# .env writer
# ─────────────────────────────────────────────────────────────

def _write_token_to_env(token: str) -> None:
    """
    Updates the FYERS_ACCESS_TOKEN line in .env via the atomic, comment-preserving
    writer (app.core.env_file). Best-effort — a .env write must never break the
    hot in-memory token path; the durable store is the encrypted DB row anyway.
    """
    try:
        from app.core import env_file
        env_file.set_env_values({"FYERS_ACCESS_TOKEN": token})
    except Exception:
        # Never let a .env write failure propagate into the token flow.
        pass