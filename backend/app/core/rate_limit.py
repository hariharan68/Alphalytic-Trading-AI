"""
core/rate_limit.py
------------------
Rate limiting for sensitive endpoints (login, register, password reset,
verification resend) — brute-force / credential-stuffing / email-bombing guard.

Two-tier backend, mirroring core/cache.py:
- If REDIS_URL is set, a Redis fixed-window counter shares the limit across all
  workers/hosts (correct at scale). It FAILS FAST and trips a short circuit
  breaker on any Redis error.
- Otherwise (or when Redis is down) a per-process sliding-window deque is used.

Client key is proxy-aware: behind a trusted proxy (TRUST_PROXY_HEADERS=true) the
real IP is taken from X-Forwarded-For; otherwise the socket peer is used so a
client cannot spoof X-Forwarded-For to dodge the limit.
"""
from __future__ import annotations

import logging
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status

from app.core.config import settings

logger = logging.getLogger(__name__)

_REDIS_COOLDOWN = 30.0  # seconds to skip a known-down Redis before re-probing


def client_ip(request: Request) -> str:
    """Best-effort real client IP. Trusts X-Forwarded-For only when configured
    to (behind a known proxy); else uses the socket peer."""
    if settings.TRUST_PROXY_HEADERS:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            # First hop is the original client (proxies append on the right).
            return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


class RateLimiter:
    """Shared limiter: Redis fixed-window when available, else in-process
    sliding-window. Never raises on backend failure — degrades to the local
    window so a Redis outage can't lock users out or crash the request."""

    def __init__(self) -> None:
        self._mem: dict[str, deque[float]] = defaultdict(deque)
        self._redis = None
        self._down_until = 0.0
        if settings.REDIS_URL:
            try:
                import redis.asyncio as redis
                self._redis = redis.from_url(
                    settings.REDIS_URL,
                    decode_responses=True,
                    socket_connect_timeout=0.25,
                    socket_timeout=0.5,
                    retry_on_timeout=False,
                )
            except Exception:
                logger.warning("rate-limit Redis init failed — using in-process", exc_info=True)
                self._redis = None

    async def hit(self, key: str, max_requests: int, window_seconds: int) -> tuple[bool, int]:
        """Record a hit. Returns (allowed, retry_after_seconds)."""
        if self._redis is not None and time.time() >= self._down_until:
            try:
                rkey = f"rl:{key}"
                count = await self._redis.incr(rkey)
                if count == 1:
                    await self._redis.expire(rkey, window_seconds)
                if count > max_requests:
                    ttl = await self._redis.ttl(rkey)
                    return False, max(1, ttl if ttl and ttl > 0 else window_seconds)
                return True, 0
            except Exception:
                self._down_until = time.time() + _REDIS_COOLDOWN
                logger.warning("rate-limit Redis error — falling back to in-process", exc_info=True)

        # In-process sliding window.
        now = time.monotonic()
        window_start = now - window_seconds
        hits = self._mem[key]
        while hits and hits[0] < window_start:
            hits.popleft()
        if len(hits) >= max_requests:
            return False, int(window_seconds - (now - hits[0])) + 1
        hits.append(now)
        return True, 0


# Module-level shared limiter.
_limiter = RateLimiter()


async def enforce(request: Request, scope: str, max_requests: int, window_seconds: int,
                  *, extra: str = "") -> None:
    """Enforce `max_requests` per `window_seconds` for `scope`, keyed on client
    IP (+ optional `extra`, e.g. a target email). Raises 429 when exceeded."""
    key = f"{scope}:{client_ip(request)}"
    if extra:
        key = f"{key}:{extra}"
    allowed, retry_after = await _limiter.hit(key, max_requests, window_seconds)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "RATE_LIMITED", "message": "Too many attempts. Please try again later."},
            headers={"Retry-After": str(retry_after)},
        )


# ── Endpoint dependencies ─────────────────────────────────────
async def login_rate_limit(request: Request) -> None:
    """5 attempts / minute / IP on login + register."""
    await enforce(request, "auth", 5, 60)


async def password_reset_rate_limit(request: Request) -> None:
    """Guard the forgot-password + reset endpoints: 5 / 15 min / IP. Keeps a
    caller from email-bombing an address or brute-forcing reset tokens."""
    await enforce(request, "pwreset", 5, 15 * 60)


async def verification_resend_rate_limit(request: Request) -> None:
    """Guard resend-verification: 5 / 15 min / IP."""
    await enforce(request, "verifyresend", 5, 15 * 60)
