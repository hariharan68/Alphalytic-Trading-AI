"""
app/api/v1/routers/kite_auth.py
-------------------------------
Zerodha Kite Connect auth + credential flow (single-user/global, mirroring the
Fyers/Nuvama routers).

  GET  /auth/kite/credentials      inspect (masked)   |  POST save  |  DELETE revoke
  GET  /auth/kite/login            → Kite login URL
  GET  /auth/kite/callback         ← Zerodha redirect (request_token → session)  [public]
  GET  /auth/kite/status           configured + live profile probe
  DELETE /auth/kite/token          disconnect (keep app credentials)
  POST /auth/kite/instruments/sync force-refresh the instrument dump

Connecting Kite auto-activates it and deactivates Fyers + Nuvama (their tokens
kept). Secrets/tokens are never returned or logged.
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
from app.core import kite_token_store
from app.core.deps import CurrentUserId, DBSession, PlatformAdminId
from app.services import audit_service as audit
from app.market_data import vendor_state
from app.services import kite_auth_service as svc
from app.services.fyers_auth_service import FyersAuthError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth/kite", tags=["kite-auth"])


# ── Credentials ──────────────────────────────────────────────
@router.get("/credentials")
async def get_kite_credentials(_uid: CurrentUserId):
    return svc.credentials_status()


@router.post("/credentials")
async def save_kite_credentials(payload: dict, request: Request, db: DBSession, _admin: PlatformAdminId):
    """PLATFORM-ADMIN ONLY — the shared app's Kite registration."""
    try:
        result = svc.save_credentials(
            payload.get("api_key", ""),
            payload.get("api_secret", ""),
            payload.get("client_id", ""),
        )
    except FyersAuthError as e:
        raise HTTPException(400, detail={"code": "KITE_BAD_CREDENTIALS", "message": str(e)})
    await audit.record(db, "KITE_CREDENTIALS_SET", user_id=_admin, ip=audit.ip_of(request))
    await db.commit()
    return result


@router.delete("/credentials")
async def delete_kite_credentials(request: Request, db: DBSession, _admin: PlatformAdminId):
    """PLATFORM-ADMIN ONLY — affects the shared feed."""
    kite_token_store.clear()
    svc.remove_credentials()
    await _revoke_and_fallback(db)
    await audit.record(db, "KITE_CREDENTIALS_DELETE", user_id=_admin, ip=audit.ip_of(request))
    await db.commit()
    reset_provider()
    return {"message": "Kite credentials revoked", "active_vendor": vendor_state.get_active_vendor()}


# ── Login / callback ─────────────────────────────────────────
@router.get("/login")
async def kite_login(_uid: CurrentUserId):
    try:
        return svc.generate_login_url()
    except FyersAuthError as e:
        raise HTTPException(400, detail={"code": "KITE_NOT_CONFIGURED", "message": str(e)})
    except ModuleNotFoundError:
        raise HTTPException(503, detail={"code": "KITE_SDK_MISSING", "message": "kiteconnect not installed"})


@router.get("/callback", response_class=HTMLResponse)
async def kite_callback(
    db: DBSession,
    request_token: str = Query(default="", alias="request_token"),
    status: str = Query(default="", alias="status"),
):
    """Zerodha redirects here with `request_token`. PUBLIC — the external OAuth
    redirect carries no app bearer token."""
    rt = (request_token or "").strip()
    if not rt:
        return _error_page("Missing request_token (login may have been cancelled)")
    try:
        access_token = svc.exchange_request_token(rt)
        await svc.persist_and_activate(db, access_token)
        await audit.record(db, "KITE_CONNECT", user_id=None, detail={"via": "oauth_callback"})
        await db.commit()
        logger.info("✓ Kite access token generated and saved")
        return _success_page()
    except FyersAuthError as e:
        return _error_page(str(e))
    except Exception as e:
        logger.error(f"Kite callback error: {e}")
        return _error_page("Connection failed")


# ── Status / disconnect / instruments ────────────────────────
@router.get("/status")
async def kite_status():
    return svc.live_status()


@router.delete("/token")
async def clear_kite_token(request: Request, db: DBSession, _admin: PlatformAdminId):
    """Disconnect Kite (keep app credentials). Falls back to mock if it was active.
    PLATFORM-ADMIN ONLY."""
    kite_token_store.clear()
    await _revoke_and_fallback(db)
    await audit.record(db, "KITE_DISCONNECT", user_id=_admin, ip=audit.ip_of(request))
    await db.commit()
    reset_provider()
    return {"message": "Kite disconnected", "active_vendor": vendor_state.get_active_vendor()}


@router.post("/instruments/sync")
async def sync_kite_instruments(_admin: PlatformAdminId):
    """Force a fresh download of the Kite instrument dump (option/futures
    catalog). Runs on the public instruments endpoint (no token needed).
    PLATFORM-ADMIN ONLY — mutates the shared instrument cache."""
    from app.ingestion.providers.kite_provider import sync_instruments
    try:
        return sync_instruments()
    except Exception as e:
        raise HTTPException(502, detail={"code": "KITE_SYNC_FAILED", "message": str(e)})


async def _revoke_and_fallback(db) -> None:
    try:
        await revoke_broker_token(db, "kite", user_id=None)
        if await get_active_source(db, user_id=None) is None:
            await set_active_source(db, "mock", user_id=None)
            vendor_state.set_active_vendor("mock")
        await db.commit()
    except Exception:
        logger.warning("Kite revoke DB step failed (cleared in memory)", exc_info=True)


# ── HTML pages ───────────────────────────────────────────────
def _success_page() -> str:
    return """
    <!DOCTYPE html><html><head><title>Strikfin — Zerodha Connected</title>
    <style>*{margin:0;padding:0;box-sizing:border-box}
    body{font-family:'Segoe UI',sans-serif;background:#f0f4f8;display:flex;align-items:center;justify-content:center;min-height:100vh}
    .card{background:#fff;border-radius:16px;padding:48px 40px;text-align:center;border:1px solid #e8eaf0;max-width:420px;width:90%}
    .icon{font-size:56px;margin-bottom:20px}.title{font-size:22px;font-weight:800;color:#111;margin-bottom:8px}
    .sub{font-size:14px;color:#888;margin-bottom:28px;line-height:1.6}
    .badge{display:inline-block;background:#dcfce7;color:#15803d;font-size:13px;font-weight:700;padding:8px 20px;border-radius:8px;margin-bottom:24px}
    .btn{display:block;background:#0b1020;color:#fff;text-decoration:none;padding:12px 24px;border-radius:9px;font-weight:700;font-size:14px}
    .app{font-size:12px;color:#E2562A;font-weight:700;letter-spacing:1px;margin-bottom:16px}</style></head>
    <body><div class="card"><div class="app">STRIKFIN</div><div class="icon">🟠</div>
    <div class="title">Zerodha Connected!</div>
    <div class="sub">Kite Connect is linked. Live NIFTY / BANKNIFTY / SENSEX data is now active.<br>
    Note: the Kite session expires ~06:00 IST — reconnect daily.</div>
    <div class="badge">✓ Access Token Saved</div>
    <a class="btn" href="http://localhost:5173/dashboard">Go to Dashboard →</a></div></body></html>
    """


def _error_page(error: str) -> str:
    error = html.escape(str(error))
    return f"""
    <!DOCTYPE html><html><head><title>Strikfin — Zerodha Connection Failed</title>
    <style>*{{margin:0;padding:0;box-sizing:border-box}}
    body{{font-family:'Segoe UI',sans-serif;background:#f0f4f8;display:flex;align-items:center;justify-content:center;min-height:100vh}}
    .card{{background:#fff;border-radius:16px;padding:48px 40px;text-align:center;border:1px solid #e8eaf0;max-width:420px;width:90%}}
    .icon{{font-size:56px;margin-bottom:20px}}.title{{font-size:22px;font-weight:800;color:#111;margin-bottom:8px}}
    .error{{font-size:12px;color:#dc2626;background:#fee2e2;padding:10px 16px;border-radius:8px;margin:16px 0 24px;word-break:break-all}}
    .btn{{display:block;background:#0b1020;color:#fff;text-decoration:none;padding:12px 24px;border-radius:9px;font-weight:700;font-size:14px}}</style></head>
    <body><div class="card"><div class="icon">❌</div><div class="title">Connection Failed</div>
    <div class="error">{error}</div>
    <a class="btn" href="/api/v1/auth/kite/login">Try Again →</a></div></body></html>
    """
