"""
Unit tests for the observability primitives: metrics registry + log context.
"""
import logging

from app.core import log_context, metrics
from app.core.logging import ContextFilter


def test_counter_increment_and_labels():
    metrics.reset()
    metrics.inc("http_requests_total")
    metrics.inc("http_requests_total", 2)
    metrics.inc("market_data_fallback_total", labels={"source": "mock_fallback"})
    snap = metrics.snapshot()
    assert snap["counters"]["http_requests_total"] == 3
    assert snap["counters"]["market_data_fallback_total{source=mock_fallback}"] == 1


def test_gauge_set_overwrites():
    metrics.reset()
    metrics.set_gauge("ws_active_connections", 5)
    metrics.set_gauge("ws_active_connections", 2)
    assert metrics.snapshot()["gauges"]["ws_active_connections"] == 2


def test_log_context_bind_and_reset():
    assert log_context.current_request_id() == "-"
    tokens = log_context.bind("req42", "9")
    assert log_context.current_request_id() == "req42"
    assert log_context.current_user_id() == "9"
    log_context.reset(tokens)
    assert log_context.current_request_id() == "-"
    assert log_context.current_user_id() == "-"


def test_context_filter_stamps_record():
    tokens = log_context.bind("abc", "3")
    try:
        rec = logging.LogRecord("t", logging.INFO, __file__, 1, "msg", None, None)
        assert ContextFilter().filter(rec) is True
        assert rec.request_id == "abc"
        assert rec.user_id == "3"
    finally:
        log_context.reset(tokens)
