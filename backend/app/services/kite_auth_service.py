"""
app/services/kite_auth_service.py
---------------------------------
Zerodha Kite Connect OAuth + credential-management service — the Kite analogue of
`fyers_auth_service`. Owns credential persistence (API key/secret → .env + live
settings) and the request_token → access_token exchange, so the router stays thin.

Kite flow: open `login_url()` → user logs in (Zerodha + TOTP) → redirect to
`KITE_REDIRECT_URI` with a one-time `request_token` → `generate_session(...)`
(SHA-256 checksum done by the SDK) → `access_token` (expires ~06:00 IST next day).
Secrets/tokens are never returned or logged.
"""
from __future__ import annotations

import logging
from typing import Optional

from app.core import env_file
from app.core.config import settings
from app.services.fyers_auth_service import FyersAuthError, mask

logger = logging.getLogger(__name__)


def _clean(value: str, field: str, lo: int = 3, hi: int = 128) -> str:
    val = (value or "").strip()
    if not (lo <= len(val) <= hi):
        raise FyersAuthError(f"Invalid {field} length")
    if any(c in val for c in ("\r", "\n")):
        raise FyersAuthError(f"{field} contains newlines")
    return val


# ── Credentials ──────────────────────────────────────────────
def is_configured() -> bool:
    return bool(settings.KITE_API_KEY and settings.KITE_API_SECRET)


def credentials_status() -> dict:
    return {
        "configured": is_configured(),
        "api_key": mask(settings.KITE_API_KEY),
        "client_id": settings.KITE_CLIENT_ID or None,
        "redirect_uri": settings.KITE_REDIRECT_URI,
    }


def save_credentials(api_key: str, api_secret: str, client_id: str = "") -> dict:
    api_key = _clean(api_key, "API Key")
    api_secret = _clean(api_secret, "API Secret")
    client_id = (client_id or "").strip()

    updates = {"KITE_API_KEY": api_key, "KITE_API_SECRET": api_secret}
    if client_id:
        updates["KITE_CLIENT_ID"] = client_id
    env_file.set_env_values(updates)
    settings.KITE_API_KEY = api_key
    settings.KITE_API_SECRET = api_secret
    if client_id:
        settings.KITE_CLIENT_ID = client_id
    try:
        from app.ingestion.providers import kite_provider
        kite_provider.reset_client()
    except Exception:
        pass
    logger.info("Kite app credentials saved (api_key=%s)", mask(api_key))
    return credentials_status()


def remove_credentials() -> None:
    env_file.remove_env_keys(["KITE_API_KEY", "KITE_API_SECRET", "KITE_CLIENT_ID"])
    settings.KITE_API_KEY = ""
    settings.KITE_API_SECRET = ""
    settings.KITE_CLIENT_ID = ""
    logger.info("Kite app credentials removed")


# ── OAuth ────────────────────────────────────────────────────
def _kite(api_key: Optional[str] = None):
    from kiteconnect import KiteConnect
    return KiteConnect(api_key=api_key or settings.KITE_API_KEY)


def generate_login_url() -> dict:
    """Kite login URL. The redirect URI is configured in the Zerodha app, not
    passed here; Kite redirects to it with a one-time request_token."""
    if not is_configured():
        raise FyersAuthError("Kite app not configured — save API Key and Secret first")
    try:
        url = _kite().login_url()
    except Exception as e:
        raise FyersAuthError(f"Could not build Kite login URL: {e}")
    return {
        "login_url": url,
        "api_key": settings.KITE_API_KEY,
        "redirect_uri": settings.KITE_REDIRECT_URI,
        "instructions": [
            "1. Open the login_url and sign in with Zerodha + TOTP",
            "2. You are redirected to the app callback with a request_token",
            "3. The token is exchanged automatically; check /auth/kite/status",
        ],
    }


def exchange_request_token(request_token: str) -> str:
    """Exchange the one-time request_token for an access_token via the SDK
    (checksum handled internally). Raises FyersAuthError on failure."""
    rt = (request_token or "").strip()
    if not rt:
        raise FyersAuthError("Missing request_token")
    if not is_configured():
        raise FyersAuthError("Kite app not configured")
    try:
        session = _kite().generate_session(rt, api_secret=settings.KITE_API_SECRET)
    except Exception as e:
        logger.error("Kite session exchange failed: %s", type(e).__name__)
        raise FyersAuthError("Token exchange failed — the request_token may be expired or reused")
    token = session.get("access_token")
    if not token:
        raise FyersAuthError("Kite did not return an access token")
    return token


async def persist_and_activate(db, access_token: str) -> None:
    """Store the token (hot + durable), make Kite the active source, reset caches."""
    from app.brokers.connections import activate_broker, save_broker_token
    from app.brokers.registry import reset_provider
    from app.core import kite_token_store

    kite_token_store.set_in_memory(access_token, source="oauth")
    try:
        await save_broker_token(
            db, "kite", access_token,
            user_id=None,
            meta={"api_key": settings.KITE_API_KEY, "client_id": settings.KITE_CLIENT_ID},
        )
        await activate_broker(db, "kite", user_id=None)
        await db.commit()
    except Exception:
        logger.warning("Kite token DB persistence failed (kept in memory)", exc_info=True)
    reset_provider()


def live_status() -> dict:
    from app.core import kite_token_store

    info = kite_token_store.get_token_info()
    connected = False
    if info["has_token"]:
        try:
            from app.ingestion.providers.kite_provider import is_connected
            connected = bool(is_connected())
        except Exception:
            connected = False
    return {
        "configured": is_configured(),
        "connected": connected,
        "message": ("Kite session active" if connected
                    else "Token set but Kite check failed (may have expired ~06:00 IST)"
                    if info["has_token"] else "No token — connect via /auth/kite/login"),
        **info,
    }
