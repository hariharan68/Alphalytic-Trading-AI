"""
app/brokers/connections.py
--------------------------
Durable, encrypted storage for broker access/refresh tokens — the replacement
for the single global in-memory + .env Fyers token (app/core/token_store.py).

- Tokens are encrypted at rest with Fernet. The key comes from
  settings.BROKER_TOKEN_ENC_KEY, or is derived deterministically from
  SECRET_KEY when that is unset (fine for single-node dev).
- `user_id=None` denotes the implicit single-user/global connection (the Fyers
  OAuth callback is unauthenticated, so it has no user to attach to yet). M5
  makes connections per-user/tenant.

Hot-path note: `token_store` remains the fast, sync, in-memory source the Fyers
provider reads on each call. These async DB helpers persist the token durably
and reload it into `token_store` on startup — so a restart no longer depends on
the .env value.
"""
from __future__ import annotations

import base64
import hashlib
import logging
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.models import BrokerConnection

logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────────────────────
# Encryption
# ─────────────────────────────────────────────────────────────

def _derived_key() -> bytes:
    """Legacy key derived from SECRET_KEY. Kept ONLY so tokens encrypted before a
    dedicated BROKER_TOKEN_ENC_KEY was set can still be decrypted."""
    digest = hashlib.sha256(settings.SECRET_KEY.encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest)


def _fernet():
    """Encryptor for broker tokens.

    Security: a dedicated BROKER_TOKEN_ENC_KEY is preferred so a SECRET_KEY leak
    (used for JWT signing) does NOT also expose broker tokens. When it is set, new
    tokens are encrypted with it; the SECRET_KEY-derived key is kept as a
    secondary DECRYPT-only key (via MultiFernet) so previously-stored tokens keep
    working — setting the dedicated key never disconnects a connected broker.
    When it is unset, we fall back to the derived key alone (dev convenience).
    """
    from cryptography.fernet import Fernet, MultiFernet

    explicit = settings.BROKER_TOKEN_ENC_KEY.strip()
    if explicit:
        # Primary (encrypt + decrypt) = dedicated key; secondary (decrypt only) =
        # legacy derived key. MultiFernet encrypts with the first, decrypts with any.
        return MultiFernet([Fernet(explicit.encode("ascii")), Fernet(_derived_key())])
    return Fernet(_derived_key())


def encrypt(plaintext: Optional[str]) -> Optional[str]:
    if not plaintext:
        return None
    return _fernet().encrypt(plaintext.encode("utf-8")).decode("ascii")


def decrypt(ciphertext: Optional[str]) -> Optional[str]:
    if not ciphertext:
        return None
    try:
        return _fernet().decrypt(ciphertext.encode("ascii")).decode("utf-8")
    except Exception:
        # Wrong/rotated key or corrupt value — treat as "no token" rather than
        # crashing the request; the user simply re-authenticates.
        logger.warning("broker token decrypt failed — treating as unset", exc_info=True)
        return None


# ─────────────────────────────────────────────────────────────
# Persistence
# ─────────────────────────────────────────────────────────────

async def _find(db: AsyncSession, broker: str, user_id: Optional[int]) -> Optional[BrokerConnection]:
    stmt = select(BrokerConnection).where(BrokerConnection.broker == broker)
    stmt = stmt.where(
        BrokerConnection.user_id == user_id if user_id is not None
        else BrokerConnection.user_id.is_(None)
    )
    return (await db.execute(stmt.order_by(BrokerConnection.updated_at.desc()))).scalars().first()


async def save_broker_token(
    db: AsyncSession,
    broker: str,
    access_token: str,
    *,
    user_id: Optional[int] = None,
    refresh_token: Optional[str] = None,
    meta: Optional[dict] = None,
    expires_at: Optional[datetime] = None,
) -> BrokerConnection:
    """Upsert the (user_id, broker) connection with an encrypted token. Caller commits."""
    row = await _find(db, broker, user_id)
    now = datetime.now(timezone.utc)
    if row is None:
        row = BrokerConnection(broker=broker, user_id=user_id)
        db.add(row)
    row.access_token_enc = encrypt(access_token)
    row.refresh_token_enc = encrypt(refresh_token)
    if meta is not None:
        row.meta = meta
    row.status = "ACTIVE"
    row.generated_at = now
    row.expires_at = expires_at
    await db.flush()
    logger.info("saved %s broker token for user_id=%s", broker, user_id)
    return row


async def get_broker_token(
    db: AsyncSession, broker: str, *, user_id: Optional[int] = None
) -> Optional[str]:
    """Return the decrypted access token for a connection, or None."""
    row = await _find(db, broker, user_id)
    if row is None or row.status != "ACTIVE":
        return None
    return decrypt(row.access_token_enc)


async def revoke_broker_token(
    db: AsyncSession, broker: str, *, user_id: Optional[int] = None
) -> None:
    """Mark a connection revoked and wipe its ciphertext. Caller commits.
    Also clears the active-data-source flag — a revoked broker can't be the
    source."""
    row = await _find(db, broker, user_id)
    if row is not None:
        row.access_token_enc = None
        row.refresh_token_enc = None
        row.status = "REVOKED"
        row.meta = {**(row.meta or {}), "is_active_source": False}
        await db.flush()


async def deactivate_broker(
    db: AsyncSession, broker: str, *, user_id: Optional[int] = None
) -> None:
    """Stop a broker from being the data source WITHOUT discarding its token.

    Deactivate ≠ revoke: the encrypted token stays put and `status` remains
    ACTIVE, so re-selecting this broker as the source later needs no re-login
    (until the token naturally expires). Only the `is_active_source` flag drops.
    Caller commits."""
    row = await _find(db, broker, user_id)
    if row is not None:
        row.meta = {**(row.meta or {}), "is_active_source": False}
        await db.flush()


# ─────────────────────────────────────────────────────────────
# Active data-source pointer (which vendor serves market data)
# ─────────────────────────────────────────────────────────────
#
# The active vendor is derived from broker_connections: exactly one row may
# carry meta.is_active_source == True. "mock" has no connection row, so when no
# row is flagged the app falls back to the settings bootstrap default. This
# reuses the durable, encrypted broker store instead of a separate settings
# table — no extra migration.

async def set_active_source(
    db: AsyncSession, vendor: str, *, user_id: Optional[int] = None
) -> None:
    """Make `vendor` the sole active data source. Sets meta.is_active_source on
    the target broker's row and clears it on every other row. For "mock" (no
    connection row) this simply clears the flag everywhere. Caller commits."""
    stmt = select(BrokerConnection).where(
        BrokerConnection.user_id == user_id if user_id is not None
        else BrokerConnection.user_id.is_(None)
    )
    rows = (await db.execute(stmt)).scalars().all()
    target = (vendor or "").strip().lower()
    for row in rows:
        flag = (row.broker == target)
        if bool((row.meta or {}).get("is_active_source")) != flag:
            row.meta = {**(row.meta or {}), "is_active_source": flag}
    await db.flush()


async def get_active_source(
    db: AsyncSession, *, user_id: Optional[int] = None
) -> Optional[str]:
    """The broker currently flagged as the active data source, or None.

    Only a still-ACTIVE (token-bearing) row counts — a revoked broker can't
    serve, so its stale flag is ignored and the caller falls back to mock."""
    stmt = select(BrokerConnection).where(
        BrokerConnection.user_id == user_id if user_id is not None
        else BrokerConnection.user_id.is_(None)
    )
    rows = (await db.execute(stmt)).scalars().all()
    for row in rows:
        if (row.meta or {}).get("is_active_source") and row.status == "ACTIVE":
            return row.broker
    return None


async def list_broker_connections(
    db: AsyncSession, *, user_id: Optional[int] = None
) -> list[BrokerConnection]:
    """All connection rows for the (global) user, newest first — for the
    data-source status endpoint."""
    stmt = select(BrokerConnection).where(
        BrokerConnection.user_id == user_id if user_id is not None
        else BrokerConnection.user_id.is_(None)
    ).order_by(BrokerConnection.updated_at.desc())
    return list((await db.execute(stmt)).scalars().all())


# ─────────────────────────────────────────────────────────────
# Bridge to the sync hot-path token store
# ─────────────────────────────────────────────────────────────

async def load_fyers_token_into_store(db: AsyncSession) -> bool:
    """On startup: hydrate the in-memory token_store from the durable DB token.

    Precedence: DB (persisted via OAuth) → falls back to the .env value already
    loaded into token_store. Returns True if a DB token was loaded.
    """
    token = await get_broker_token(db, "fyers", user_id=None)
    if token:
        # Import here to avoid a cycle at module load.
        from app.core import token_store
        token_store.set_in_memory(token)
        logger.info("Fyers token loaded from broker_connections into token_store")
        return True
    return False


async def load_nuvama_token_into_store(db: AsyncSession) -> bool:
    """On startup: hydrate the in-memory Nuvama session store from the durable
    DB token (the persisted `request_id` + any session token in meta). The
    provider rebuilds its live SDK client from these. Returns True if loaded."""
    row = await _find(db, "nuvama", None)
    if row is None or row.status != "ACTIVE":
        return False
    request_id = decrypt(row.access_token_enc)
    if not request_id:
        return False
    from app.core import nuvama_token_store
    nuvama_token_store.set_in_memory(
        request_id=request_id,
        session_token=(row.meta or {}).get("session_token"),
    )
    logger.info("Nuvama session loaded from broker_connections into nuvama_token_store")
    return True


async def activate_broker(db: AsyncSession, vendor: str, *, user_id: Optional[int] = None) -> str:
    """Make `vendor` the live data source and reroute everything to it.

    This is the single "switch" primitive: it flags `vendor` as the active
    source in the DB (which implicitly DEACTIVATES every other broker's source
    flag while KEEPING their tokens — so switching back needs no re-login) and
    updates the in-memory vendor_state the provider dispatcher reads. Revoking a
    broker's token is a separate, explicit action (revoke_broker_token). Caller
    commits. Returns the resolved active vendor.
    """
    from app.market_data import vendor_state

    await set_active_source(db, vendor, user_id=user_id)
    return vendor_state.set_active_vendor(vendor)


async def load_kite_token_into_store(db: AsyncSession) -> bool:
    """On startup: hydrate the in-memory Kite session from the durable DB token
    (the encrypted access token). Returns True if loaded. The token may already
    be expired (Kite expires ~06:00 IST) — the provider's live probe handles that."""
    token = await get_broker_token(db, "kite", user_id=None)
    if token:
        from app.core import kite_token_store
        kite_token_store.set_in_memory(token, source="broker_connections")
        logger.info("Kite session loaded from broker_connections into kite_token_store")
        return True
    return False


async def load_active_vendor_into_state(db: AsyncSession) -> str:
    """On startup: hydrate the in-memory active-vendor holder from the durable
    broker_connections flag. Falls back to the settings bootstrap default when
    nothing is flagged. Returns the resolved vendor."""
    from app.core.config import settings
    from app.market_data import vendor_state

    vendor = await get_active_source(db, user_id=None)
    resolved = vendor_state.set_active_vendor(vendor or settings.MARKET_DATA_VENDOR)
    logger.info("Active market-data vendor hydrated: %s", resolved)
    return resolved
