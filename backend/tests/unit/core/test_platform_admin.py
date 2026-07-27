"""
Unit tests for the platform-admin gate (Phase-1 tenant safety).

The SHARED market-data source and shared broker credentials are platform
operations, not per-user ones. `require_platform_admin` must:
  • lock everyone out when PLATFORM_ADMIN_USER_IDS is unset (secure default),
  • allow only the listed user ids,
  • 403 everyone else.
"""
import pytest
from fastapi import HTTPException

from app.core import deps
from app.core.config import Settings


def _settings(csv: str) -> Settings:
    return Settings(SECRET_KEY="test-secret", PLATFORM_ADMIN_USER_IDS=csv)


def test_admin_ids_parse_variants():
    assert _settings("").platform_admin_ids == set()
    assert _settings("1").platform_admin_ids == {1}
    assert _settings("1, 2 ,3").platform_admin_ids == {1, 2, 3}
    # junk / non-numeric entries are ignored, not crashed on
    assert _settings("1,foo,,7").platform_admin_ids == {1, 7}


@pytest.mark.asyncio
async def test_locked_when_unconfigured(monkeypatch):
    monkeypatch.setattr(deps, "settings", _settings(""), raising=False)
    # patch the module-level settings that require_platform_admin imports lazily
    monkeypatch.setattr("app.core.config.settings", _settings(""))
    with pytest.raises(HTTPException) as ei:
        await deps.require_platform_admin(user_id=1)
    assert ei.value.status_code == 403
    assert ei.value.detail["code"] == "PLATFORM_ADMIN_NOT_CONFIGURED"


@pytest.mark.asyncio
async def test_allows_listed_admin(monkeypatch):
    monkeypatch.setattr("app.core.config.settings", _settings("1,5"))
    assert await deps.require_platform_admin(user_id=5) == 5


@pytest.mark.asyncio
async def test_forbids_non_admin(monkeypatch):
    monkeypatch.setattr("app.core.config.settings", _settings("1,5"))
    with pytest.raises(HTTPException) as ei:
        await deps.require_platform_admin(user_id=99)
    assert ei.value.status_code == 403
    assert ei.value.detail["code"] == "FORBIDDEN"
