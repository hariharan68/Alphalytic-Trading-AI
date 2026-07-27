"""
app/api/v1/routers/fyers_auth.py
---------------------------------
Fyers OAuth token generation flow.

Step 1: GET  /api/v1/auth/fyers/login
        → Returns the Fyers login URL
        → User opens it in browser and logs in

Step 2: GET  /api/v1/auth/fyers/callback?auth_code=xxx
        → Fyers redirects here after login
        → We exchange auth_code for access_token
        → Token saved to memory + .env

Step 3: GET  /api/v1/auth/fyers/status
        → Check if token is valid

Step 4: DELETE /api/v1/auth/fyers/token
        → Clear token (logout from Fyers)
"""
import html
import logging

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import HTMLResponse

from app.brokers.connections import (
    get_active_source,
    revoke_broker_token,
    set_active_source,
)
from app.brokers.registry import reset_provider
from app.core.deps import CurrentUserId, DBSession, PlatformAdminId
from app.core.token_store import clear_access_token
from app.services import audit_service as audit
from app.market_data import vendor_state
from app.services import fyers_auth_service as svc
from app.services.fyers_auth_service import FyersAuthError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth/fyers", tags=["fyers-auth"])


# ─────────────────────────────────────────────────────────────
# STEP 1 — Generate Login URL
# ─────────────────────────────────────────────────────────────

@router.get("/login")
async def fyers_login():
    """Return the Fyers OAuth login URL. Open it in a browser to authenticate;
    Fyers then redirects to /callback with auth_code."""
    if not svc.is_configured():
        raise HTTPException(
            status_code=400,
            detail={"code": "FYERS_NOT_CONFIGURED",
                    "message": "Save your Fyers App ID and Secret ID first"},
        )
    try:
        return svc.generate_login_url()
    except FyersAuthError as e:
        raise HTTPException(400, detail={"code": "FYERS_NOT_CONFIGURED", "message": str(e)})
    except ModuleNotFoundError:
        raise HTTPException(503, detail={"code": "FYERS_SDK_MISSING",
                                         "message": "fyers-apiv3 is not installed"})
    except Exception as e:
        logger.error(f"Fyers login URL generation failed: {e}")
        raise HTTPException(500, detail={"code": "FYERS_LOGIN_ERROR", "message": "Could not start Fyers login"})


# ─────────────────────────────────────────────────────────────
# STEP 2 — OAuth Callback (Fyers redirects here)
# ─────────────────────────────────────────────────────────────

@router.get("/callback", response_class=HTMLResponse)
async def fyers_callback(
    db: DBSession,
    auth_code: str = Query(default="", alias="auth_code"),
    code:      str = Query(default="", alias="code"),
):
    """Fyers redirects here after login. Exchanges the one-time code for a token,
    persists + activates it, and returns an HTML page. PUBLIC — an external OAuth
    redirect cannot carry the app's bearer token; all other routes stay authed.
    Accepts `code` as a compatibility alias for `auth_code`."""
    one_time = (auth_code or code or "").strip()
    if not one_time:
        return _error_page("Missing authorization code")
    try:
        access_token = svc.exchange_code(one_time)
        await svc.persist_and_activate(db, access_token)
        await audit.record(db, "FYERS_CONNECT", user_id=None, detail={"via": "oauth_callback"})
        await db.commit()
        logger.info("✓ Fyers access token generated and saved")
        return _success_page()
    except FyersAuthError as e:
        return _error_page(str(e))
    except Exception as e:
        logger.error(f"Fyers callback error: {e}")
        return _error_page("Connection failed")


# ─────────────────────────────────────────────────────────────
# STEP 3 — Status Check
# ─────────────────────────────────────────────────────────────

@router.get("/status")
async def fyers_status():
    """Enriched status: configured flag + masked token metadata + a live
    get_profile() probe (token presence alone is NOT treated as connected)."""
    return svc.live_status()


# ─────────────────────────────────────────────────────────────
# CREDENTIALS — save/inspect/remove the Fyers App ID + Secret
# ─────────────────────────────────────────────────────────────

@router.get("/credentials")
async def get_fyers_credentials(_uid: CurrentUserId):
    """Whether the app is configured + the masked App ID + redirect URI. The
    Secret ID is never returned."""
    return svc.credentials_status()


@router.post("/credentials")
async def save_fyers_credentials(payload: dict, request: Request, db: DBSession, _admin: PlatformAdminId):
    """Validate and persist App ID + Secret ID (to .env + live settings). Takes
    effect immediately — no restart. The Secret is never echoed back.
    PLATFORM-ADMIN ONLY — this is the shared app's Fyers registration."""
    try:
        result = svc.save_credentials(
            payload.get("app_id", ""), payload.get("secret_id", "")
        )
    except FyersAuthError as e:
        raise HTTPException(400, detail={"code": "FYERS_BAD_CREDENTIALS", "message": str(e)})
    await audit.record(db, "FYERS_CREDENTIALS_SET", user_id=_admin, ip=audit.ip_of(request))
    await db.commit()
    return result


@router.delete("/credentials")
async def delete_fyers_credentials(request: Request, db: DBSession, _admin: PlatformAdminId):
    """Revoke: clear the token, remove App ID/Secret, and fall back to mock.
    PLATFORM-ADMIN ONLY — affects the shared feed."""
    clear_access_token()
    svc.remove_credentials()
    try:
        await revoke_broker_token(db, "fyers", user_id=None)
        if await get_active_source(db, user_id=None) is None:
            await set_active_source(db, "mock", user_id=None)
            vendor_state.set_active_vendor("mock")
        await audit.record(db, "FYERS_CREDENTIALS_DELETE", user_id=_admin, ip=audit.ip_of(request))
        await db.commit()
    except Exception:
        logger.warning("Fyers revoke DB step failed (creds cleared)", exc_info=True)
    reset_provider()
    return {"message": "Fyers credentials revoked", "active_vendor": vendor_state.get_active_vendor()}


# ─────────────────────────────────────────────────────────────
# MANUAL auth-code exchange (support/debug path)
# ─────────────────────────────────────────────────────────────

@router.post("/exchange")
async def exchange_fyers_code(payload: dict, request: Request, db: DBSession, _admin: PlatformAdminId):
    """Manually exchange a one-time auth code for a token (when the popup flow
    isn't usable). Body: { "auth_code": "..." }. PLATFORM-ADMIN ONLY —
    activates the shared feed's token."""
    try:
        access_token = svc.exchange_code(payload.get("auth_code", ""))
        await svc.persist_and_activate(db, access_token)
    except FyersAuthError as e:
        raise HTTPException(502, detail={"code": "FYERS_EXCHANGE_FAILED", "message": str(e)})
    await audit.record(db, "FYERS_CONNECT", user_id=_admin, ip=audit.ip_of(request),
                       detail={"via": "exchange"})
    await db.commit()
    return {"message": "Token exchanged and saved", "status": "connected"}


# ─────────────────────────────────────────────────────────────
# STEP 4 — Clear Token
# ─────────────────────────────────────────────────────────────

@router.delete("/token")
async def clear_fyers_token(request: Request, db: DBSession, _admin: PlatformAdminId):
    """Disconnect Fyers: clear the in-memory token and revoke the stored token.
    If Fyers was the active data source, fall back to mock. PLATFORM-ADMIN ONLY."""
    clear_access_token()
    try:
        await revoke_broker_token(db, "fyers", user_id=None)
        if await get_active_source(db, user_id=None) is None:
            await set_active_source(db, "mock", user_id=None)
            vendor_state.set_active_vendor("mock")
        await audit.record(db, "FYERS_DISCONNECT", user_id=_admin, ip=audit.ip_of(request))
        await db.commit()
    except Exception:
        logger.warning("Fyers token DB revoke failed (cleared in memory)", exc_info=True)
    reset_provider()
    return {
        "message": "Fyers token cleared successfully",
        "active_vendor": vendor_state.get_active_vendor(),
    }


# ─────────────────────────────────────────────────────────────
# DEBUG — raw Fyers option-chain response
# ─────────────────────────────────────────────────────────────

@router.get("/debug/chain/{instrument_id}")
async def debug_chain(instrument_id: int, _uid: CurrentUserId):
    """
    Returns the raw Fyers optionchain response for inspection.
    Uses the shared, correctly-authenticated client (raw access token).
    """
    from app.ingestion.providers.fyers_provider import _get_fyers, _option_symbol

    symbol = _option_symbol(instrument_id) or "NSE:NIFTY50-INDEX"
    try:
        fyers = _get_fyers()
        return fyers.optionchain({
            "symbol": symbol,
            "strikecount": 5,
            "timestamp": "",
        })
    except Exception as e:
        logger.error(f"debug_chain failed: {e}")
        raise HTTPException(
            status_code=500,
            detail={"code": "FYERS_DEBUG_ERROR", "message": str(e)},
        )


# ─────────────────────────────────────────────────────────────
# MANUAL TOKEN SET (convenience for daily paste-in)
# ─────────────────────────────────────────────────────────────

@router.post("/token")
async def set_fyers_token_manually(payload: dict, request: Request, db: DBSession, _admin: PlatformAdminId):
    """
    Manually set a Fyers access token.
    Useful when you generate the token externally.
    PLATFORM-ADMIN ONLY — sets the shared feed's token.

    Body: { "access_token": "your_token_here" }
    """
    token = payload.get("access_token", "").strip()
    if not token:
        raise HTTPException(
            status_code=400,
            detail={
                "code":    "MISSING_TOKEN",
                "message": "access_token is required in request body",
            },
        )

    # Persist (hot + durable), activate Fyers, and reset provider caches.
    await svc.persist_and_activate(db, token)
    await audit.record(db, "FYERS_CONNECT", user_id=_admin, ip=audit.ip_of(request),
                       detail={"via": "manual_token"})
    await db.commit()
    logger.info("✓ Fyers token set manually")

    return {
        "message": "Token set successfully",
        "status":  "connected",
    }


# ─────────────────────────────────────────────────────────────
# HTML RESPONSE PAGES
# ─────────────────────────────────────────────────────────────

def _success_page() -> str:
    return """
    <!DOCTYPE html>
    <html>
    <head>
        <title>Strikfin — Fyers Connected</title>
        <style>
            * { margin: 0; padding: 0; box-sizing: border-box; }
            body {
                font-family: 'Segoe UI', sans-serif;
                background: #f0f4f8;
                display: flex;
                align-items: center;
                justify-content: center;
                min-height: 100vh;
            }
            .card {
                background: #fff;
                border-radius: 16px;
                padding: 48px 40px;
                text-align: center;
                border: 1px solid #e8eaf0;
                max-width: 420px;
                width: 90%;
            }
            .icon { font-size: 56px; margin-bottom: 20px; }
            .title {
                font-size: 22px;
                font-weight: 800;
                color: #111;
                margin-bottom: 8px;
            }
            .sub {
                font-size: 14px;
                color: #888;
                margin-bottom: 28px;
                line-height: 1.6;
            }
            .badge {
                display: inline-block;
                background: #dcfce7;
                color: #15803d;
                font-size: 13px;
                font-weight: 700;
                padding: 8px 20px;
                border-radius: 8px;
                margin-bottom: 24px;
            }
            .btn {
                display: block;
                background: #2350e8;
                color: #fff;
                text-decoration: none;
                padding: 12px 24px;
                border-radius: 9px;
                font-weight: 700;
                font-size: 14px;
                margin-top: 8px;
            }
            .app { font-size: 12px; color: #2350e8;
                   font-weight: 700; letter-spacing: 1px;
                   margin-bottom: 16px; }
        </style>
    </head>
    <body>
        <div class="card">
            <div class="app">STRIKFIN</div>
            <div class="icon">⚡</div>
            <div class="title">Fyers Connected!</div>
            <div class="sub">
                Your Fyers account has been successfully linked.<br>
                Live NIFTY 50 & SENSEX data is now active.
            </div>
            <div class="badge">✓ Token Saved Successfully</div>
            <a class="btn" href="http://localhost:5173/dashboard">
                Go to Dashboard →
            </a>
        </div>
    </body>
    </html>
    """


def _error_page(error: str) -> str:
    # Escape the error message — it can contain content from upstream
    # (Fyers SDK exceptions) and must never be rendered as raw HTML.
    error = html.escape(error)
    return f"""
    <!DOCTYPE html>
    <html>
    <head>
        <title>Strikfin — Connection Failed</title>
        <style>
            * {{ margin: 0; padding: 0; box-sizing: border-box; }}
            body {{
                font-family: 'Segoe UI', sans-serif;
                background: #f0f4f8;
                display: flex;
                align-items: center;
                justify-content: center;
                min-height: 100vh;
            }}
            .card {{
                background: #fff;
                border-radius: 16px;
                padding: 48px 40px;
                text-align: center;
                border: 1px solid #e8eaf0;
                max-width: 420px;
                width: 90%;
            }}
            .icon {{ font-size: 56px; margin-bottom: 20px; }}
            .title {{
                font-size: 22px;
                font-weight: 800;
                color: #111;
                margin-bottom: 8px;
            }}
            .error {{
                font-size: 12px;
                color: #dc2626;
                background: #fee2e2;
                padding: 10px 16px;
                border-radius: 8px;
                margin: 16px 0 24px;
                word-break: break-all;
            }}
            .btn {{
                display: block;
                background: #2350e8;
                color: #fff;
                text-decoration: none;
                padding: 12px 24px;
                border-radius: 9px;
                font-weight: 700;
                font-size: 14px;
            }}
        </style>
    </head>
    <body>
        <div class="card">
            <div class="icon">❌</div>
            <div class="title">Connection Failed</div>
            <div class="error">{error}</div>
            <a class="btn" href="/api/v1/auth/fyers/login">
                Try Again →
            </a>
        </div>
    </body>
    </html>
    """