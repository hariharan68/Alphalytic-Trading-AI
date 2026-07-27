"""
core/middleware.py
------------------
RequestContextMiddleware — the entry point for observability on every request:

  • assigns/propagates a request id (honours an inbound X-Request-ID),
  • best-effort decodes the bearer token to tag logs with the acting user id
    (never fails the request if the token is missing/invalid),
  • binds both into logging contextvars for the duration of the request,
  • times the request and emits one structured access-log line,
  • echoes the request id back in the X-Request-ID response header so clients /
    proxies can correlate.
"""
from __future__ import annotations

import logging
import time

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.core import log_context, metrics
from app.core.security import decode_access_token

logger = logging.getLogger("app.access")


def _user_from_auth(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        return None
    try:
        payload = decode_access_token(auth.split(" ", 1)[1])
        sub = payload.get("sub")
        return str(sub) if sub else None
    except Exception:
        return None


class RequestContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        request_id = request.headers.get("x-request-id") or log_context.new_request_id()
        user_id = _user_from_auth(request)
        tokens = log_context.bind(request_id, user_id)

        metrics.inc("http_requests_total")
        start = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = request_id
            return response
        finally:
            elapsed_ms = (time.perf_counter() - start) * 1000
            if status_code >= 500:
                metrics.inc("http_errors_total")
            logger.info(
                "%s %s -> %s (%.1fms)",
                request.method, request.url.path, status_code, elapsed_ms,
            )
            log_context.reset(tokens)
