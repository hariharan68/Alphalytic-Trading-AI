"""
api/v1/routers/health.py
------------------------
Health + metrics endpoints, mounted at the root (no /api/v1 prefix).

  GET /health           liveness — is the process up? (always 200; for load balancers)
  GET /health/ready     readiness — can it serve? checks DB + Redis; 503 if DB down
  GET /health/detailed  rich status (PLATFORM ADMIN) — vendor, token, scheduler tick, WS
  GET /metrics          metrics snapshot (PLATFORM ADMIN) — counters + gauges
"""
from __future__ import annotations

import time

from fastapi import APIRouter, Response, status
from sqlalchemy import text

from app.core import metrics
from app.core.config import settings
from app.core.deps import DBSession, PlatformAdminId

router = APIRouter(tags=["health"])


@router.get("/health")
async def health():
    """Liveness — the process is running. Cheap, unauthenticated, no I/O."""
    from app.market_data.vendor_state import get_active_vendor
    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "env": settings.APP_ENV,
        "vendor": get_active_vendor(),
        "llm": settings.LLM_PROVIDER,
    }


async def _check_db(db) -> bool:
    try:
        await db.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


async def _check_redis() -> str:
    if not settings.REDIS_URL:
        return "not_configured"
    try:
        import redis.asyncio as redis
        client = redis.from_url(settings.REDIS_URL, socket_connect_timeout=0.5, socket_timeout=0.5)
        try:
            await client.ping()
            return "ok"
        finally:
            await client.aclose()
    except Exception:
        return "down"


@router.get("/health/ready")
async def ready(db: DBSession, response: Response):
    """Readiness — DB reachable (critical) + Redis status. 503 if the DB is down
    so an orchestrator stops routing traffic to this instance."""
    db_ok = await _check_db(db)
    redis_status = await _check_redis()
    ok = db_ok  # DB is the only hard dependency; Redis degrades gracefully.
    if not ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return {
        "status": "ready" if ok else "not_ready",
        "db": "ok" if db_ok else "down",
        "redis": redis_status,
    }


@router.get("/health/detailed")
async def detailed(db: DBSession, _admin: PlatformAdminId):
    """Rich operational status — PLATFORM ADMIN only (exposes internal state)."""
    from app.ingestion import scheduler
    from app.market_data.vendor_state import get_active_vendor
    from app.websocket.manager import manager

    tick = scheduler.last_index_tick()
    tick_age = (time.time() - tick) if tick else None
    if not settings.INGEST_ENABLED:
        ingest_status = "disabled"
    elif tick == 0:
        ingest_status = "not_started"
    elif tick_age is not None and tick_age > max(60, settings.INGEST_INTERVAL_SECONDS * 3):
        ingest_status = "stale"
    else:
        ingest_status = "live"

    return {
        "status": "ok",
        "db": "ok" if await _check_db(db) else "down",
        "redis": await _check_redis(),
        "market_data": {"active_vendor": get_active_vendor()},
        "ingestion": {
            "enabled": settings.INGEST_ENABLED,
            "status": ingest_status,
            "last_tick_epoch": tick or None,
            "seconds_since_tick": round(tick_age, 1) if tick_age is not None else None,
        },
        "websocket": {
            "active_connections": manager.connection_count,
            "active_channels": len(manager.active_channels()),
        },
    }


@router.get("/metrics")
async def get_metrics(_admin: PlatformAdminId):
    """Metrics snapshot (counters + gauges) — PLATFORM ADMIN only."""
    return metrics.snapshot()
