"""
services/audit_service.py
-------------------------
Thin helper for writing to the append-only audit log. Used to record sensitive,
compliance-relevant actions beyond auth (broker connect/switch/revoke, credential
changes) so there is a durable "who changed what, when" trail.

The row is ADDED to the caller's session; the caller commits (usually alongside
the action's own commit, so the audit entry and the change are atomic).
"""
from __future__ import annotations

import json
import logging
from typing import Any, Optional

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AuditLog

logger = logging.getLogger(__name__)


def ip_of(request: Optional[Request]) -> Optional[str]:
    if request is None or request.client is None:
        return None
    return request.client.host


async def record(
    db: AsyncSession,
    action: str,
    *,
    user_id: Optional[int] = None,
    ip: Optional[str] = None,
    detail: Optional[dict[str, Any]] = None,
) -> None:
    """Queue an audit row. Best-effort — never raise into the calling action."""
    try:
        db.add(AuditLog(
            user_id=user_id,
            action=action,
            ip=ip,
            detail=json.dumps(detail) if detail is not None else None,
        ))
    except Exception:
        logger.warning("failed to record audit action=%s", action, exc_info=True)
