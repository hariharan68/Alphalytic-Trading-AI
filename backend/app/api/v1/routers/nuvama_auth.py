"""
app/api/v1/routers/nuvama_auth.py
---------------------------------
Nuvama (Edelweiss) API Connect authentication flow.

Nuvama uses a redirect-login that yields a daily `request_id` (not a long-lived
opaque token like Fyers). Flow:

  Step 1: GET  /api/v1/auth/nuvama/login
          → returns the Nuvama login URL (api_key). User opens it, logs in with
            Nuvama credentials, and is redirected to the app's Redirect URL
            (https://127.0.0.1/ by default) carrying `request_id` in the query.

  Step 2a: POST /api/v1/auth/nuvama/session   { "request_id": "..." }
           → the user pastes the request_id from the redirect URL. We build the
             session, persist it (encrypted), and make Nuvama the active source.
  Step 2b: GET  /api/v1/auth/nuvama/callback?request_id=...
           → same, for when the Nuvama app's Redirect URL is pointed at this
             backend; shows an HTML success/error page.

  Step 3: GET  /api/v1/auth/nuvama/status   → is the session live?
  Step 4: DELETE /api/v1/auth/nuvama/token   → revoke (clear session + token).

Connecting Nuvama AUTO-SWITCHES the active data source to Nuvama and deactivates
Fyers (its token is kept for an instant switch-back — revoke it explicitly to
fully disconnect). See app.brokers.connections.activate_broker.
"""
import html
import logging

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import HTMLResponse

from app.brokers.connections import (
    activate_broker,
    get_active_source,
    revoke_broker_token,
    save_broker_token,
    set_active_source,
)
from app.brokers.registry import reset_provider
from app.core import nuvama_token_store
from app.core.config import settings
from app.core.deps import CurrentUserId, DBSession, PlatformAdminId
from app.services import audit_service as audit
from app.market_data import vendor_state
from app.services import nuvama_auth_service as creds
from app.services.fyers_auth_service import FyersAuthError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth/nuvama", tags=["nuvama-auth"])

_LOGIN_BASE = "https://www.nuvamawealth.com/api-connect/login"


# ─────────────────────────────────────────────────────────────
# CREDENTIALS — save/inspect/remove the Nuvama API key/secret/client id
# ─────────────────────────────────────────────────────────────

@router.get("/credentials")
async def get_nuvama_credentials(_uid: CurrentUserId):
    """Configured flag + masked API key + client id + redirect URI (no secret)."""
    return creds.credentials_status()


@router.post("/credentials")
async def save_nuvama_credentials(payload: dict, request: Request, db: DBSession, _admin: PlatformAdminId):
    """Validate + persist Nuvama API key/secret/client id (.env + live settings).
    PLATFORM-ADMIN ONLY — this is the shared app's broker registration."""
    try:
        result = creds.save_credentials(
            payload.get("api_key", ""),
            payload.get("api_secret", ""),
            payload.get("client_id", ""),
        )
    except FyersAuthError as e:
        raise HTTPException(400, detail={"code": "NUVAMA_BAD_CREDENTIALS", "message": str(e)})
    await audit.record(db, "NUVAMA_CREDENTIALS_SET", user_id=_admin, ip=audit.ip_of(request))
    await db.commit()
    return result


@router.delete("/credentials")
async def delete_nuvama_credentials(request: Request, db: DBSession, _admin: PlatformAdminId):
    """Revoke: clear the session, remove API keys, and fall back to mock.
    PLATFORM-ADMIN ONLY — affects the shared feed."""
    nuvama_token_store.clear()
    creds.remove_credentials()
    try:
        await revoke_broker_token(db, "nuvama", user_id=None)
        if await get_active_source(db, user_id=None) is None:
            await set_active_source(db, "mock", user_id=None)
            vendor_state.set_active_vendor("mock")
        await audit.record(db, "NUVAMA_CREDENTIALS_DELETE", user_id=_admin, ip=audit.ip_of(request))
        await db.commit()
    except Exception:
        logger.warning("Nuvama revoke DB step failed (creds cleared)", exc_info=True)
    reset_provider()
    return {"message": "Nuvama credentials revoked", "active_vendor": vendor_state.get_active_vendor()}


# ─────────────────────────────────────────────────────────────
# STEP 1 — Login URL
# ─────────────────────────────────────────────────────────────

@router.get("/login")
async def nuvama_login():
    """Return the Nuvama API Connect login URL. Open it in a browser, log in,
    then copy the `request_id` from the redirect URL back into the app."""
    if not creds.is_configured():
        raise HTTPException(
            status_code=400,
            detail={
                "code": "NUVAMA_NOT_CONFIGURED",
                "message": "Save your Nuvama API Key and Secret first",
            },
        )
    login_url = f"{_LOGIN_BASE}?api_key={settings.NUVAMA_API_KEY}"
    return {
        "login_url": login_url,
        "instructions": [
            "1. Open the login_url in your browser",
            "2. Log in with your Nuvama credentials",
            f"3. You are redirected to {settings.NUVAMA_REDIRECT_URI} with request_id in the URL",
            "4. Copy the request_id value and submit it (POST /auth/nuvama/session)",
        ],
        "client_id": settings.NUVAMA_CLIENT_ID,
        "redirect_uri": settings.NUVAMA_REDIRECT_URI,
    }


# ─────────────────────────────────────────────────────────────
# STEP 2 — Establish the session from a request_id
# ─────────────────────────────────────────────────────────────

async def _establish_session(db, request_id: str) -> bool:
    """Persist the request_id (encrypted), hydrate the in-memory session store,
    make Nuvama the active data source, and probe connectivity. Returns whether
    the live session check passed (persistence still happens either way so a
    transient probe failure doesn't lose the credential)."""
    request_id = (request_id or "").strip()
    if not request_id:
        raise HTTPException(
            status_code=400,
            detail={"code": "MISSING_REQUEST_ID", "message": "request_id is required"},
        )

    # Fast in-memory hot path first (drops any stale SDK client).
    nuvama_token_store.set_in_memory(request_id=request_id)

    # Durable encrypted persistence — request_id in the token slot.
    await save_broker_token(
        db, "nuvama", request_id,
        user_id=None,
        meta={
            "api_key": settings.NUVAMA_API_KEY,
            "client_id": settings.NUVAMA_CLIENT_ID,
        },
    )
    # Auto-switch: Nuvama becomes the active source; Fyers is deactivated (token
    # kept). This is the "choose Nuvama → disconnect Fyers, connect Nuvama" rule.
    await activate_broker(db, "nuvama", user_id=None)
    await db.commit()
    reset_provider()  # drop stale adapter/provider caches from the previous vendor

    # Soft connectivity probe (never fails the flow).
    try:
        from app.ingestion.providers.nuvama_provider import is_connected
        return bool(is_connected())
    except Exception:
        return False


@router.post("/session")
async def nuvama_session(payload: dict, request: Request, db: DBSession, _admin: PlatformAdminId):
    """Establish the Nuvama session from a pasted `request_id`.
    PLATFORM-ADMIN ONLY — connecting Nuvama switches the shared feed."""
    live = await _establish_session(db, payload.get("request_id", ""))
    await audit.record(db, "NUVAMA_CONNECT", user_id=_admin, ip=audit.ip_of(request),
                       detail={"via": "session", "live": live})
    await db.commit()
    return {
        "message": "Nuvama session established" if live
                   else "Session saved — live check pending (verify SDK/credentials)",
        "status": "connected",
        "connected": live,
        "active_vendor": vendor_state.get_active_vendor(),
    }


@router.get("/callback", response_class=HTMLResponse)
async def nuvama_callback(db: DBSession, request_id: str = Query(..., alias="request_id")):
    """Redirect target — establishes the session and shows an HTML page. Use this
    when the Nuvama app's Redirect URL points at this backend."""
    try:
        live = await _establish_session(db, request_id)
        await audit.record(db, "NUVAMA_CONNECT", user_id=None, detail={"via": "callback", "live": live})
        await db.commit()
        return _success_page(live)
    except HTTPException as e:
        return _error_page(str(e.detail))
    except Exception as e:
        logger.error(f"Nuvama callback error: {e}")
        return _error_page(str(e))


# ─────────────────────────────────────────────────────────────
# STEP 3 — Status
# ─────────────────────────────────────────────────────────────

@router.get("/status")
async def nuvama_status():
    """Is a Nuvama session set and live?"""
    info = nuvama_token_store.get_token_info()
    if not info["has_token"]:
        return {"connected": False, "message": "No session. Visit /api/v1/auth/nuvama/login", **info}
    try:
        from app.ingestion.providers.nuvama_provider import is_connected
        live = is_connected()
    except Exception:
        live = False
    return {
        "connected": live,
        "message": "Nuvama session active" if live else "Session set but live check failed",
        **info,
    }


# ─────────────────────────────────────────────────────────────
# STEP 4 — Revoke (clear session + token)
# ─────────────────────────────────────────────────────────────

@router.delete("/token")
async def clear_nuvama_token(request: Request, db: DBSession, _admin: PlatformAdminId):
    """Revoke Nuvama: clear the in-memory session and wipe the stored token. If
    Nuvama was the active source, fall back to mock. PLATFORM-ADMIN ONLY."""
    nuvama_token_store.clear()
    await revoke_broker_token(db, "nuvama", user_id=None)
    if await get_active_source(db, user_id=None) is None:
        await set_active_source(db, "mock", user_id=None)
        vendor_state.set_active_vendor("mock")
    await audit.record(db, "NUVAMA_DISCONNECT", user_id=_admin, ip=audit.ip_of(request))
    await db.commit()
    reset_provider()
    return {"message": "Nuvama session cleared", "active_vendor": vendor_state.get_active_vendor()}


# ─────────────────────────────────────────────────────────────
# HTML pages
# ─────────────────────────────────────────────────────────────

def _success_page(live: bool) -> str:
    badge = "✓ Session Live" if live else "✓ Session Saved"
    sub = ("Your Nuvama account is linked and live data is active."
           if live else
           "Session saved. If data stays on mock, verify your API key/secret and SDK.")
    return f"""
    <!DOCTYPE html><html><head><title>Strikfin — Nuvama Connected</title>
    <style>*{{margin:0;padding:0;box-sizing:border-box}}
    body{{font-family:'Segoe UI',sans-serif;background:#f0f4f8;display:flex;align-items:center;justify-content:center;min-height:100vh}}
    .card{{background:#fff;border-radius:16px;padding:48px 40px;text-align:center;border:1px solid #e8eaf0;max-width:420px;width:90%}}
    .icon{{font-size:56px;margin-bottom:20px}}.title{{font-size:22px;font-weight:800;color:#111;margin-bottom:8px}}
    .sub{{font-size:14px;color:#888;margin-bottom:28px;line-height:1.6}}
    .badge{{display:inline-block;background:#dcfce7;color:#15803d;font-size:13px;font-weight:700;padding:8px 20px;border-radius:8px;margin-bottom:24px}}
    .btn{{display:block;background:#0b1020;color:#fff;text-decoration:none;padding:12px 24px;border-radius:9px;font-weight:700;font-size:14px}}
    .app{{font-size:12px;color:#E2562A;font-weight:700;letter-spacing:1px;margin-bottom:16px}}</style></head>
    <body><div class="card"><div class="app">STRIKFIN</div><div class="icon">🟢</div>
    <div class="title">Nuvama Connected!</div><div class="sub">{sub}</div>
    <div class="badge">{badge}</div>
    <a class="btn" href="http://localhost:5173/dashboard">Go to Dashboard →</a></div></body></html>
    """


def _error_page(error: str) -> str:
    error = html.escape(str(error))
    return f"""
    <!DOCTYPE html><html><head><title>Strikfin — Nuvama Connection Failed</title>
    <style>*{{margin:0;padding:0;box-sizing:border-box}}
    body{{font-family:'Segoe UI',sans-serif;background:#f0f4f8;display:flex;align-items:center;justify-content:center;min-height:100vh}}
    .card{{background:#fff;border-radius:16px;padding:48px 40px;text-align:center;border:1px solid #e8eaf0;max-width:420px;width:90%}}
    .icon{{font-size:56px;margin-bottom:20px}}.title{{font-size:22px;font-weight:800;color:#111;margin-bottom:8px}}
    .error{{font-size:12px;color:#dc2626;background:#fee2e2;padding:10px 16px;border-radius:8px;margin:16px 0 24px;word-break:break-all}}
    .btn{{display:block;background:#0b1020;color:#fff;text-decoration:none;padding:12px 24px;border-radius:9px;font-weight:700;font-size:14px}}</style></head>
    <body><div class="card"><div class="icon">❌</div><div class="title">Connection Failed</div>
    <div class="error">{error}</div>
    <a class="btn" href="/api/v1/auth/nuvama/login">Try Again →</a></div></body></html>
    """
