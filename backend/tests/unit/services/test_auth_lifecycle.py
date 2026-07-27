"""
Unit tests for the auth-lifecycle pure logic that needs no DB:
- link building from APP_BASE_URL,
- the dev-link gate (a real token link is exposed ONLY in development without
  SMTP, and NEVER in production or once email delivery is configured),
- email transport degrading safely when SMTP is unset.
"""
import pytest

from app.core.config import Settings
from app.services import email_service
from app.services.auth_service import AuthService, _RESET, _VERIFY


def _svc_with_settings(monkeypatch, **overrides):
    s = Settings(SECRET_KEY="x", **overrides)
    monkeypatch.setattr("app.services.auth_service.settings", s)
    return AuthService(db=None)  # helpers under test don't touch the db


def test_link_paths(monkeypatch):
    svc = _svc_with_settings(monkeypatch, APP_BASE_URL="https://app.strikfin.io/")
    assert svc._link(_VERIFY, "abc") == "https://app.strikfin.io/verify-email?token=abc"
    assert svc._link(_RESET, "xyz") == "https://app.strikfin.io/reset-password?token=xyz"


def test_dev_link_exposed_only_in_dev_without_smtp(monkeypatch):
    link = "https://app/verify-email?token=t"
    # dev + no SMTP → exposed
    svc = _svc_with_settings(monkeypatch, APP_ENV="development", SMTP_HOST="")
    assert svc._dev_link(link) == link
    # dev + SMTP configured → hidden (email actually goes out)
    svc = _svc_with_settings(monkeypatch, APP_ENV="development", SMTP_HOST="smtp.x")
    assert svc._dev_link(link) is None
    # production → always hidden
    svc = _svc_with_settings(monkeypatch, APP_ENV="production", SMTP_HOST="")
    assert svc._dev_link(link) is None


@pytest.mark.asyncio
async def test_email_not_sent_without_smtp(monkeypatch):
    monkeypatch.setattr("app.services.email_service.settings", Settings(SECRET_KEY="x", SMTP_HOST=""))
    sent = await email_service.send_email("a@b.com", "s", "t", "<p>t</p>")
    assert sent is False  # no mailer configured → not sent, but never raises
