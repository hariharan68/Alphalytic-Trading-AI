"""
app/services/fyers_auth_service.py
----------------------------------
The Fyers OAuth + credential-management service. Holds all the SDK/session logic
and credential persistence so `api/v1/routers/fyers_auth.py` stays a thin router
(matches the FYERS_BROKER_INTEGRATION_ARCHITECTURE blueprint §2/§6/§14).

Boundaries
----------
- Broker payload/SDK details live here and in `fyers_provider`; the router only
  translates HTTP ↔ service calls.
- App credentials (App ID / Secret ID) are persisted to `.env` via the atomic
  `env_file` writer AND applied to the live `settings` singleton (a `.env` edit
  does NOT reload an already-running process — `settings` is mutable/non-frozen).
- The daily access token's durable home is the encrypted `broker_connections`
  row; `.env` is a legacy fallback. Secrets are NEVER returned or logged.
"""
from __future__ import annotations

import hashlib
import logging
import re
from typing import Optional

from app.core import env_file
from app.core.config import settings

logger = logging.getLogger(__name__)

# App ID like "ABCDE123XY-100"; Secret ID printable 5–64 excl. # CR LF (so the
# .env line stays parseable).
_APP_ID_RE = re.compile(r"^[A-Z0-9]{4,20}-[0-9]{2,4}$")


class FyersAuthError(Exception):
    """Raised for credential/OAuth failures; message is safe to surface (no secrets)."""


# ─────────────────────────────────────────────────────────────
# Validation & masking
# ─────────────────────────────────────────────────────────────

def validate_app_id(app_id: str) -> str:
    """Normalize (uppercase, strip) and validate the App ID; raise on bad format."""
    val = (app_id or "").strip().upper()
    if not _APP_ID_RE.match(val):
        raise FyersAuthError("Invalid App ID format (expected like ABCDE123XY-100)")
    return val


def validate_secret_id(secret_id: str) -> str:
    val = (secret_id or "").strip()
    if not (5 <= len(val) <= 64):
        raise FyersAuthError("Invalid Secret ID length (expected 5–64 characters)")
    if any(c in val for c in ("#", "\r", "\n")):
        raise FyersAuthError("Secret ID contains unsupported characters (#, CR, LF)")
    return val


def mask(value: Optional[str]) -> Optional[str]:
    """Mask an identifier for display: keep the first 4 and last 2 chars."""
    if not value:
        return None
    if len(value) <= 6:
        return value[0] + "***"
    return f"{value[:4]}…{value[-2:]}"


# ─────────────────────────────────────────────────────────────
# Credential management (App ID / Secret ID)
# ─────────────────────────────────────────────────────────────

def is_configured() -> bool:
    return bool(settings.FYERS_APP_ID and settings.FYERS_SECRET_ID)


def credentials_status() -> dict:
    return {
        "configured": is_configured(),
        "app_id": mask(settings.FYERS_APP_ID),
        "redirect_uri": settings.FYERS_REDIRECT_URI,
    }


def save_credentials(app_id: str, secret_id: str) -> dict:
    """Validate + persist App ID/Secret to `.env` AND the live settings object,
    so the OAuth flow can use them immediately without a restart. Never echoes
    the secret."""
    app_id = validate_app_id(app_id)
    secret_id = validate_secret_id(secret_id)

    env_file.set_env_values({
        "FYERS_APP_ID": app_id,
        "FYERS_SECRET_ID": secret_id,
        # Keep the legacy alias in sync so callers reading either name agree.
        "FYERS_CLIENT_ID": app_id,
    })
    settings.FYERS_APP_ID = app_id
    settings.FYERS_SECRET_ID = secret_id
    settings.FYERS_CLIENT_ID = app_id
    logger.info("Fyers app credentials saved (app_id=%s)", mask(app_id))
    return credentials_status()


def remove_credentials() -> None:
    """Erase App ID/Secret from `.env` and live settings (used by revoke)."""
    env_file.remove_env_keys(["FYERS_APP_ID", "FYERS_SECRET_ID", "FYERS_CLIENT_ID"])
    settings.FYERS_APP_ID = ""
    settings.FYERS_SECRET_ID = ""
    settings.FYERS_CLIENT_ID = ""
    logger.info("Fyers app credentials removed")


# ─────────────────────────────────────────────────────────────
# OAuth session / token exchange
# ─────────────────────────────────────────────────────────────

def _session_model():
    """Build a Fyers SessionModel, tolerating SDK layout differences across
    fyers-apiv3 versions."""
    try:
        from fyers_apiv3.fyersModel import SessionModel  # newer layout
    except Exception:  # pragma: no cover - version fallback
        from fyers_apiv3.accessToken import SessionModel  # older layout

    if not is_configured():
        raise FyersAuthError("Fyers app not configured — save App ID and Secret first")

    return SessionModel(
        client_id=settings.FYERS_APP_ID,
        secret_key=settings.FYERS_SECRET_ID,
        redirect_uri=settings.FYERS_REDIRECT_URI,
        response_type="code",
        grant_type="authorization_code",
    )


def generate_login_url() -> dict:
    """Return the Fyers OAuth login URL + metadata for the UI."""
    session = _session_model()
    login_url = session.generate_authcode()
    return {
        "login_url": login_url,
        "app_id": settings.FYERS_APP_ID,
        "redirect_uri": settings.FYERS_REDIRECT_URI,
        "instructions": [
            "1. Open the login_url in your browser",
            "2. Login with your Fyers credentials",
            "3. You will be redirected back automatically",
            "4. Check /api/v1/auth/fyers/status to confirm",
        ],
    }


def exchange_code(auth_code: str) -> str:
    """Exchange a one-time auth code for an access token. Raises FyersAuthError
    (sanitized) on failure — never surfaces the raw SDK payload."""
    code = (auth_code or "").strip()
    if not code:
        raise FyersAuthError("Missing authorization code")
    session = _session_model()
    session.set_token(code)
    response = session.generate_token()
    if response.get("code") != 200 or "access_token" not in response:
        # Log the raw payload (may contain sensitive detail) but surface only a
        # short, safe message + code.
        logger.error("Fyers token exchange failed: %s", response)
        raise FyersAuthError(f"Token exchange failed (code {response.get('code')})")
    return response["access_token"]


def app_id_hash() -> str:
    """SHA256("<app_id>:<secret_id>") — some Fyers flows require this hash."""
    return hashlib.sha256(
        f"{settings.FYERS_APP_ID}:{settings.FYERS_SECRET_ID}".encode()
    ).hexdigest()


# ─────────────────────────────────────────────────────────────
# Persist + activate + cache invalidation
# ─────────────────────────────────────────────────────────────

async def persist_and_activate(db, access_token: str, refresh_token: Optional[str] = None) -> None:
    """Store the token (hot + durable), make Fyers the active source, and reset
    provider caches. Reuses the existing broker-connection helpers."""
    from app.brokers.connections import activate_broker, save_broker_token
    from app.brokers.registry import reset_provider
    from app.core import token_store

    token_store.set_access_token(access_token)  # hot in-memory + legacy .env
    try:
        await save_broker_token(
            db, "fyers", access_token,
            user_id=None,
            refresh_token=refresh_token,
            meta={"app_id": settings.FYERS_APP_ID, "client_id": settings.FYERS_CLIENT_ID},
        )
        await activate_broker(db, "fyers", user_id=None)
        await db.commit()
    except Exception:
        logger.warning("Fyers token DB persistence failed (kept in memory)", exc_info=True)
    reset_provider()


def live_status() -> dict:
    """Enriched status: configured + token metadata + a live get_profile() probe."""
    from app.core import token_store

    info = token_store.get_token_info()
    connected = False
    if info["has_token"]:
        try:
            from app.ingestion.providers.fyers_provider import is_connected
            connected = bool(is_connected())
        except Exception:
            connected = False
    return {
        "configured": is_configured(),
        "connected": connected,
        "message": ("Token active — Fyers connected" if connected
                    else "Token set but Fyers check failed" if info["has_token"]
                    else "No token — connect via /auth/fyers/login"),
        **info,
    }
