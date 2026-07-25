"""
app/core/env_file.py
--------------------
Atomic, comment-preserving read-modify-write of `backend/.env`.

Why this exists
---------------
Broker credentials (Fyers App ID/Secret, Nuvama API key/secret) and the daily
access token are persisted to `.env` so a restart keeps them. The previous
approach (`token_store._write_token_to_env`) used a single-line regex that only
knew about one key and rewrote the whole file with `Path.write_text`, risking
partial writes. This module centralizes it:

- **Preserves comments, blank lines, ordering, and unrelated keys** — it edits
  only the target lines in place and appends genuinely-new keys at the end.
- **Atomic** — writes a temp file in the same directory and `os.replace()`s it,
  so a crash mid-write can never leave a truncated `.env`.
- **Quote-safe** — values containing spaces, `#`, or `=` are wrapped in double
  quotes so the file round-trips through pydantic-settings' dotenv parser.

`.env` is a local convenience store, NOT the source of truth for tokens (that is
the encrypted `broker_connections` table). Secrets still must never be committed.
"""
from __future__ import annotations

import os
import re
import tempfile
from pathlib import Path


def get_env_path() -> Path:
    """Absolute path to backend/.env (…/backend/.env)."""
    # this file: …/backend/app/core/env_file.py → parents[2] == …/backend
    return Path(__file__).resolve().parents[2] / ".env"


def _needs_quoting(value: str) -> bool:
    return value == "" or any(c in value for c in (" ", "#", "\t", '"', "'")) or value != value.strip()


def _serialize(value: str) -> str:
    """Render a value for a `KEY=value` line, quoting when needed so the dotenv
    parser reads it back verbatim."""
    if _needs_quoting(value):
        escaped = value.replace("\\", "\\\\").replace('"', '\\"')
        return f'"{escaped}"'
    return value


_KEY_RE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=")


def _key_of(line: str) -> str | None:
    m = _KEY_RE.match(line)
    return m.group(1) if m else None


def _atomic_write(path: Path, content: str) -> None:
    """Write `content` to `path` atomically (temp file in the same dir + replace)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".env.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(content)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def set_env_values(updates: dict[str, str]) -> None:
    """Update or append the given KEY→value pairs in `.env`, preserving comments,
    blank lines, ordering, and every other key. Creates the file if absent."""
    if not updates:
        return
    path = get_env_path()
    remaining = dict(updates)

    lines: list[str] = []
    if path.exists():
        # Keep exact line endings out of the way; we normalize to "\n".
        lines = path.read_text(encoding="utf-8").splitlines()

    out: list[str] = []
    for line in lines:
        key = _key_of(line)
        if key is not None and key in remaining:
            out.append(f"{key}={_serialize(remaining.pop(key))}")
        else:
            out.append(line)

    # Append any keys that weren't already present.
    for key, value in remaining.items():
        out.append(f"{key}={_serialize(value)}")

    _atomic_write(path, "\n".join(out) + "\n")


def remove_env_keys(keys: list[str]) -> None:
    """Delete the given keys from `.env` (no-op for absent keys). Preserves
    everything else."""
    path = get_env_path()
    if not path.exists() or not keys:
        return
    drop = set(keys)
    kept = [line for line in path.read_text(encoding="utf-8").splitlines()
            if _key_of(line) not in drop]
    _atomic_write(path, "\n".join(kept) + "\n")
