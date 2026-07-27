"""
core/log_context.py
-------------------
Request-scoped correlation identifiers for logging. Held in contextvars so any
log line — from any layer, sync or async — can be tagged with the request id and
the acting user without threading them through function signatures.

Set once per request by the RequestContextMiddleware; read by the logging
ContextFilter (core/logging.py).
"""
from __future__ import annotations

import uuid
from contextvars import ContextVar, Token

# "-" is the "no active request" placeholder (background loops, startup).
request_id_var: ContextVar[str] = ContextVar("strikfin_request_id", default="-")
user_id_var: ContextVar[str] = ContextVar("strikfin_log_user_id", default="-")


def new_request_id() -> str:
    return uuid.uuid4().hex[:12]


def bind(request_id: str, user_id: str | None) -> tuple[Token, Token]:
    """Bind correlation ids for the current task; returns reset tokens."""
    t1 = request_id_var.set(request_id or "-")
    t2 = user_id_var.set(user_id or "-")
    return t1, t2


def reset(tokens: tuple[Token, Token]) -> None:
    request_id_var.reset(tokens[0])
    user_id_var.reset(tokens[1])


def current_request_id() -> str:
    return request_id_var.get()


def current_user_id() -> str:
    return user_id_var.get()
