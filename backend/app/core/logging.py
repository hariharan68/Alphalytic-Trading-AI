"""
core/logging.py
---------------
Central logging configuration. Every log line is stamped with the request id and
acting user id (from core/log_context contextvars) so logs are correlatable —
you can grep one request across all layers, and every line in a fintech app
carries who it was for.

Two output modes (settings.LOG_JSON):
  • text (default) — human-readable, e.g.
      2026-… | INFO | app.x | req=ab12 user=1 | message
  • json           — one JSON object per line, for log shippers / ELK / Loki.
"""
from __future__ import annotations

import json
import logging

from app.core.config import settings
from app.core.log_context import current_request_id, current_user_id


class ContextFilter(logging.Filter):
    """Injects request_id + user_id from contextvars onto every record."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = current_request_id()
        record.user_id = current_user_id()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", "-"),
            "user_id": getattr(record, "user_id", "-"),
            "message": record.getMessage(),
        }
        if record.exc_info:
            payload["exc"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


_TEXT_FORMAT = "%(asctime)s | %(levelname)-8s | %(name)s | req=%(request_id)s user=%(user_id)s | %(message)s"


def configure_logging() -> None:
    """Install the context filter + formatter on the root logger. Idempotent."""
    level = logging.DEBUG if settings.DEBUG else getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)

    handler = logging.StreamHandler()
    handler.addFilter(ContextFilter())
    if settings.LOG_JSON:
        handler.setFormatter(JsonFormatter())
    else:
        handler.setFormatter(logging.Formatter(_TEXT_FORMAT))

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)

    # Keep chatty third-party loggers quiet regardless of level.
    for noisy in ("urllib3", "httpx", "httpcore", "sqlalchemy.engine"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
