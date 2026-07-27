"""
Unit tests for the rate limiter (in-process path) and proxy-aware client IP.
Redis is not exercised here — with REDIS_URL unset the limiter uses its
per-process sliding window, which is deterministic.
"""
import pytest
from fastapi import HTTPException

from app.core import rate_limit
from app.core.config import Settings


class _FakeClient:
    def __init__(self, host):
        self.host = host


class _FakeRequest:
    def __init__(self, host="1.2.3.4", headers=None):
        self.client = _FakeClient(host)
        self.headers = headers or {}


def _limiter():
    # A fresh limiter with no Redis configured → in-process window.
    lim = rate_limit.RateLimiter.__new__(rate_limit.RateLimiter)
    from collections import defaultdict, deque
    lim._mem = defaultdict(deque)
    lim._redis = None
    lim._down_until = 0.0
    return lim


@pytest.mark.asyncio
async def test_allows_up_to_limit_then_blocks():
    lim = _limiter()
    for _ in range(3):
        allowed, _ = await lim.hit("k", 3, 60)
        assert allowed
    allowed, retry = await lim.hit("k", 3, 60)
    assert not allowed
    assert retry >= 1


@pytest.mark.asyncio
async def test_separate_keys_independent():
    lim = _limiter()
    assert (await lim.hit("a", 1, 60))[0] is True
    assert (await lim.hit("a", 1, 60))[0] is False
    # Different key is unaffected.
    assert (await lim.hit("b", 1, 60))[0] is True


def test_client_ip_ignores_xff_by_default(monkeypatch):
    monkeypatch.setattr(rate_limit, "settings",
                        Settings(SECRET_KEY="x", TRUST_PROXY_HEADERS=False))
    req = _FakeRequest(host="10.0.0.1", headers={"x-forwarded-for": "9.9.9.9"})
    assert rate_limit.client_ip(req) == "10.0.0.1"


def test_client_ip_trusts_xff_when_enabled(monkeypatch):
    monkeypatch.setattr(rate_limit, "settings",
                        Settings(SECRET_KEY="x", TRUST_PROXY_HEADERS=True))
    req = _FakeRequest(host="10.0.0.1", headers={"x-forwarded-for": "9.9.9.9, 10.0.0.1"})
    assert rate_limit.client_ip(req) == "9.9.9.9"


@pytest.mark.asyncio
async def test_enforce_raises_429(monkeypatch):
    monkeypatch.setattr(rate_limit, "settings",
                        Settings(SECRET_KEY="x", TRUST_PROXY_HEADERS=False))
    # Point the module limiter at a fresh in-process one.
    monkeypatch.setattr(rate_limit, "_limiter", _limiter())
    req = _FakeRequest(host="5.5.5.5")
    await rate_limit.enforce(req, "test", 1, 60)  # first ok
    with pytest.raises(HTTPException) as ei:
        await rate_limit.enforce(req, "test", 1, 60)  # second blocked
    assert ei.value.status_code == 429
    assert ei.value.detail["code"] == "RATE_LIMITED"
