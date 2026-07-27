"""
app/api/v1/routers/market_source.py
------------------------------------
The market-data SOURCE control plane — read the active broker and switch it.

This is where "if I choose Nuvama, disconnect Fyers and connect Nuvama" is
enforced as an explicit, uniform operation over all brokers:

  GET  /market-data/source
       → the active vendor + per-broker connection state (for the switcher UI).

  POST /market-data/source  { vendor, on_switch? }
       → make `vendor` the sole live data source. The previously-active broker is
         DEACTIVATED by default (its token is kept → instant switch-back) or
         REVOKED when on_switch="revoke" (token wiped → re-login needed). Both
         choices are exposed per the product requirement.

  POST /market-data/brokers/{vendor}/deactivate  → stop serving from a broker,
       keep its token. If it was active, the source falls back to mock.
  POST /market-data/brokers/{vendor}/revoke      → wipe a broker's token. If it
       was active, the source falls back to mock.

Switching to a real broker requires it to be connected (have a token); switching
to "mock" is always allowed. All state changes are committed here.
"""
import logging
from typing import Optional

from fastapi import APIRouter, HTTPException, Path, Request

from app.brokers.connections import (
    activate_broker,
    deactivate_broker,
    get_active_source,
    list_broker_connections,
    revoke_broker_token,
    set_active_source,
)
from app.brokers.registry import reset_provider
from app.core import nuvama_token_store, token_store
from app.core.deps import CurrentUserId, DBSession, PlatformAdminId
from app.market_data import vendor_state
from app.market_data.vendor_state import VENDORS
from app.services import audit_service as audit

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/market-data", tags=["market-source"])

_REAL_BROKERS = ("fyers", "nuvama")


def _has_token(vendor: str) -> bool:
    if vendor == "fyers":
        return token_store.is_token_valid()
    if vendor == "nuvama":
        return nuvama_token_store.is_token_valid()
    return False


def _clear_inmemory(vendor: str) -> None:
    if vendor == "fyers":
        token_store.clear_access_token()
    elif vendor == "nuvama":
        nuvama_token_store.clear()


async def _source_state(db) -> dict:
    """Build the active-vendor + per-broker snapshot for the UI."""
    rows = {r.broker: r for r in await list_broker_connections(db, user_id=None)}
    active = vendor_state.get_active_vendor()
    brokers = []
    for v in _REAL_BROKERS:
        row = rows.get(v)
        brokers.append({
            "vendor": v,
            "has_token": _has_token(v),
            "is_active_source": (active == v),
            "status": (row.status if row else "NONE"),
            "generated_at": (row.generated_at.isoformat() if row and row.generated_at else None),
        })
    return {"active": active, "brokers": brokers}


@router.get("/source")
async def get_source(db: DBSession, _uid: CurrentUserId):
    """The active data vendor + each broker's connection state. Requires auth —
    exposes shared broker connection status/timestamps."""
    return await _source_state(db)


@router.post("/source")
async def set_source(payload: dict, request: Request, db: DBSession, _admin: PlatformAdminId):
    """Switch the active data vendor. `on_switch` ("deactivate" | "revoke")
    controls what happens to the broker being switched away from.

    PLATFORM-ADMIN ONLY: the active source is the shared feed every tenant
    reads, so switching/revoking it is a platform operation, not a per-user one."""
    vendor = str(payload.get("vendor", "")).strip().lower()
    on_switch = str(payload.get("on_switch", "deactivate")).strip().lower()
    if vendor not in VENDORS:
        raise HTTPException(400, detail={"code": "BAD_VENDOR",
                                         "message": f"vendor must be one of {VENDORS}"})
    if on_switch not in ("deactivate", "revoke"):
        on_switch = "deactivate"

    if vendor in _REAL_BROKERS and not _has_token(vendor):
        raise HTTPException(400, detail={
            "code": "NOT_CONNECTED",
            "message": f"{vendor} is not connected — run its login flow first",
        })

    prev: Optional[str] = await get_active_source(db, user_id=None)

    # Flip the active source (this also clears every other broker's source flag
    # → the previously-active broker is deactivated but keeps its token).
    await activate_broker(db, vendor, user_id=None)

    # Optionally hard-revoke the broker we switched away from.
    if on_switch == "revoke" and prev and prev != vendor and prev in _REAL_BROKERS:
        _clear_inmemory(prev)
        await revoke_broker_token(db, prev, user_id=None)

    await audit.record(db, "MARKET_SOURCE_SWITCH", user_id=_admin, ip=audit.ip_of(request),
                       detail={"vendor": vendor, "prev": prev, "on_switch": on_switch})
    await db.commit()
    reset_provider()  # drop any stale adapter/provider caches from the old vendor
    logger.info("market-data source switched to %s (prev=%s, on_switch=%s)", vendor, prev, on_switch)
    return await _source_state(db)


@router.post("/brokers/{vendor}/deactivate")
async def deactivate(request: Request, db: DBSession, _admin: PlatformAdminId,
                     vendor: str = Path(...)):
    """Stop serving from `vendor` but keep its token. If it was the active
    source, fall back to mock."""
    vendor = vendor.strip().lower()
    if vendor not in _REAL_BROKERS:
        raise HTTPException(400, detail={"code": "BAD_VENDOR", "message": "unknown broker"})
    await deactivate_broker(db, vendor, user_id=None)
    if await get_active_source(db, user_id=None) is None:
        await set_active_source(db, "mock", user_id=None)
        vendor_state.set_active_vendor("mock")
    await audit.record(db, "BROKER_DEACTIVATE", user_id=_admin, ip=audit.ip_of(request),
                       detail={"vendor": vendor})
    await db.commit()
    reset_provider()
    return await _source_state(db)


@router.post("/brokers/{vendor}/revoke")
async def revoke(request: Request, db: DBSession, _admin: PlatformAdminId,
                 vendor: str = Path(...)):
    """Wipe `vendor`'s token (re-login needed to reconnect). If it was the active
    source, fall back to mock."""
    vendor = vendor.strip().lower()
    if vendor not in _REAL_BROKERS:
        raise HTTPException(400, detail={"code": "BAD_VENDOR", "message": "unknown broker"})
    _clear_inmemory(vendor)
    await revoke_broker_token(db, vendor, user_id=None)
    if await get_active_source(db, user_id=None) is None:
        await set_active_source(db, "mock", user_id=None)
        vendor_state.set_active_vendor("mock")
    await audit.record(db, "BROKER_REVOKE", user_id=_admin, ip=audit.ip_of(request),
                       detail={"vendor": vendor})
    await db.commit()
    reset_provider()
    return await _source_state(db)
