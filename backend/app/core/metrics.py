"""
core/metrics.py
---------------
Tiny in-process metrics registry — counters and gauges — with no external
dependency. Enough to answer the operational questions this app actually has:

  • how often is market data falling back to mock (broker throttling / outage)?
  • how many WebSocket clients are connected right now, and how many total
    connects/disconnects have we seen?

Exposed via GET /metrics (JSON) for scraping / dashboards. Thread-safe for the
simple increment/set operations used here. Process-local (per worker) — fine for
the single-worker deployment; a multi-worker rollout would aggregate across
workers at the scrape layer.
"""
from __future__ import annotations

import threading
from collections import defaultdict

_lock = threading.Lock()
_counters: dict[str, float] = defaultdict(float)
_gauges: dict[str, float] = {}


def _key(name: str, labels: dict[str, str] | None) -> str:
    if not labels:
        return name
    parts = ",".join(f"{k}={v}" for k, v in sorted(labels.items()))
    return f"{name}{{{parts}}}"


def inc(name: str, value: float = 1.0, labels: dict[str, str] | None = None) -> None:
    with _lock:
        _counters[_key(name, labels)] += value


def set_gauge(name: str, value: float, labels: dict[str, str] | None = None) -> None:
    with _lock:
        _gauges[_key(name, labels)] = value


def snapshot() -> dict:
    """A JSON-serialisable copy of all metrics."""
    with _lock:
        return {
            "counters": dict(_counters),
            "gauges": dict(_gauges),
        }


def reset() -> None:
    """Clear all metrics — for tests only."""
    with _lock:
        _counters.clear()
        _gauges.clear()
