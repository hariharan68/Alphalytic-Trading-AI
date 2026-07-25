"""
app/services/nuvama_auth_service.py
-----------------------------------
Nuvama credential management — the parallel of `fyers_auth_service` for Nuvama's
`API_KEY` / `API_SECRET` / `CLIENT_ID`. Lets the keys be set from the UI (saved
to `.env` + the live `settings` singleton) instead of hand-editing `.env`.

The daily `request_id`/session still flows through `nuvama_token_store` +
`nuvama_auth` router; this module only owns the app credentials.
"""
from __future__ import annotations

import logging

from app.core import env_file
from app.core.config import settings
from app.services.fyers_auth_service import FyersAuthError, mask

logger = logging.getLogger(__name__)


def _clean(value: str, field: str) -> str:
    val = (value or "").strip()
    if not (3 <= len(val) <= 128):
        raise FyersAuthError(f"Invalid {field} length")
    if any(c in val for c in ("\r", "\n")):
        raise FyersAuthError(f"{field} contains newlines")
    return val


def is_configured() -> bool:
    return bool(settings.NUVAMA_API_KEY and settings.NUVAMA_API_SECRET)


def credentials_status() -> dict:
    return {
        "configured": is_configured(),
        "api_key": mask(settings.NUVAMA_API_KEY),
        "client_id": settings.NUVAMA_CLIENT_ID or None,
        "redirect_uri": settings.NUVAMA_REDIRECT_URI,
    }


def save_credentials(api_key: str, api_secret: str, client_id: str) -> dict:
    """Validate + persist Nuvama keys to `.env` + live settings. Never echoes the
    secret. Drops the cached SDK client so the next call uses the new keys."""
    api_key = _clean(api_key, "API Key")
    api_secret = _clean(api_secret, "API Secret")
    client_id = _clean(client_id, "Client ID")

    env_file.set_env_values({
        "NUVAMA_API_KEY": api_key,
        "NUVAMA_API_SECRET": api_secret,
        "NUVAMA_CLIENT_ID": client_id,
    })
    settings.NUVAMA_API_KEY = api_key
    settings.NUVAMA_API_SECRET = api_secret
    settings.NUVAMA_CLIENT_ID = client_id
    try:
        from app.ingestion.providers import nuvama_provider
        nuvama_provider.reset_client()
    except Exception:
        pass
    logger.info("Nuvama app credentials saved (api_key=%s)", mask(api_key))
    return credentials_status()


def remove_credentials() -> None:
    env_file.remove_env_keys(["NUVAMA_API_KEY", "NUVAMA_API_SECRET", "NUVAMA_CLIENT_ID"])
    settings.NUVAMA_API_KEY = ""
    settings.NUVAMA_API_SECRET = ""
    settings.NUVAMA_CLIENT_ID = ""
    logger.info("Nuvama app credentials removed")
