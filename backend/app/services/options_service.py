"""
services/options_service.py
----------------------------
Orchestrates:
    mock_provider → engine computations → DB persist → return schema
"""
import logging
import traceback
from datetime import datetime, timezone

from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import OptionChainRow, OptionChainSnapshot
from app.domain.schemas import OptionsMetrics
from app.engines.options_math import (
    ChainRow,
    atm_iv,
    atm_strike,
    classify_buildup,
    iv_percentile,
    iv_percentile_label,
    max_pain,
    oi_walls,
    pcr_oi,
    pcr_volume,
    writing_posture,
    net_gex,
    gamma_flip_strike,
    gex_label,
)
from app.instruments import snapshot as instrument_snapshot
from app.ingestion.providers import get_futures, get_option_chain, get_spot

_IV_HISTORY_MIN = 20  # minimum snapshots needed for real percentile

logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────────────────────
# HELPERS
# ─────────────────────────────────────────────────────────────

async def _historical_iv_percentile(
    db: AsyncSession,
    instrument_id: int,
    current_iv: float,
) -> tuple[float | None, str | None]:
    """
    Compute IV percentile as the fraction of historical ATM IV snapshots
    that are <= current_iv. Uses the stored option_chain_rows joined to
    snapshots where the row's strike == the snapshot's ATM strike.

    Falls back to the proxy-band formula when fewer than _IV_HISTORY_MIN
    data points exist (e.g. first day after deployment).
    """
    try:
        # All historical ATM IVs for this instrument (CE + PE averaged per snap).
        stmt = (
            select(func.avg(OptionChainRow.iv).label("atm_iv"))
            .join(OptionChainSnapshot, OptionChainRow.snapshot_id == OptionChainSnapshot.snapshot_id)
            .where(
                OptionChainSnapshot.instrument_id == instrument_id,
                OptionChainRow.strike == OptionChainSnapshot.atm_strike,
                OptionChainRow.iv > 0,
            )
            .group_by(OptionChainSnapshot.snapshot_id)
        )
        result = await db.execute(stmt)
        history = [float(row.atm_iv) for row in result.fetchall()]

        if len(history) < _IV_HISTORY_MIN:
            pct = iv_percentile(current_iv)
            return pct, iv_percentile_label(pct)

        below = sum(1 for v in history if v <= current_iv)
        pct   = round(below / len(history) * 100.0, 2)
        return pct, iv_percentile_label(pct)

    except Exception:
        logger.warning("Historical IV percentile query failed; using proxy", exc_info=True)
        pct = iv_percentile(current_iv)
        return pct, iv_percentile_label(pct)


def _to_engine_rows(
    raw_rows: list[dict],
    price_change: float,
) -> list[ChainRow]:
    """Converts raw provider dicts into typed engine ChainRow objects."""
    return [
        ChainRow(
            strike=r["strike"],
            opt_type=r["option_type"],
            oi=r.get("oi", 0) or 0,
            oi_change=r.get("oi_change", 0) or 0,
            ltp=r.get("ltp", 0.0) or 0.0,
            volume=r.get("volume", 0) or 0,
            price_change=price_change,
            iv=r.get("iv"),
        )
        for r in raw_rows
    ]


# ─────────────────────────────────────────────────────────────
# SERVICE
# ─────────────────────────────────────────────────────────────

class OptionsService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_latest_metrics(
        self,
        instrument_id: int,
        persist: bool = False,
    ) -> OptionsMetrics:
        try:
            return await self._get_latest_metrics(instrument_id, persist=persist)
        except Exception:
            logger.error(
                "get_latest_metrics failed for instrument %s\n%s",
                instrument_id, traceback.format_exc(),
            )
            raise

    async def _get_latest_metrics(
        self,
        instrument_id: int,
        persist: bool = False,
    ) -> OptionsMetrics:
        """
        1. Fetch spot + chain from provider
        2. Run all engine computations
        3. Persist snapshot to DB — ONLY when persist=True (the scheduler).
           Read requests pass persist=False and are cached at the router, so a
           dashboard poll no longer triggers a snapshot+rows write.
        4. Return OptionsMetrics schema
        """

        # ── 1. Fetch data ─────────────────────────────────────
        spot_data  = get_spot(instrument_id)
        spot       = spot_data["last_price"]
        change_pct = spot_data.get("change_pct", 0.0) or 0.0

        chain_data = get_option_chain(instrument_id)
        raw_rows   = chain_data["rows"]

        # ── 2. Engine computations ────────────────────────────
        engine_rows = _to_engine_rows(raw_rows, change_pct)

        strikes        = sorted({r.strike for r in engine_rows})
        atm            = atm_strike(spot, strikes, instrument_snapshot.strike_step(instrument_id))
        pcr_oi_val     = pcr_oi(engine_rows)
        pcr_vol_val    = pcr_volume(engine_rows)
        max_pain_val   = max_pain(engine_rows, strikes)
        walls          = oi_walls(engine_rows, spot)
        posture        = writing_posture(engine_rows)
        atm_iv_val                = atm_iv(engine_rows, atm)  #need changes 
        iv_pct_val, iv_pct_label  = await _historical_iv_percentile(
            self.db, instrument_id, atm_iv_val
        ) if atm_iv_val is not None else (None, None)
        
        # Gamma exposure (raw_rows now carry per-strike gamma from provider)
        lot          = instrument_snapshot.lot_size(instrument_id)
        net_gex_val  = net_gex(raw_rows, spot, lot)
        gamma_flip   = gamma_flip_strike(raw_rows, spot)
        gex_lbl      = gex_label(net_gex_val)

        total_call = sum(r.oi for r in engine_rows if r.opt_type == "CE")
        total_put  = sum(r.oi for r in engine_rows if r.opt_type == "PE")

        # Per-row buildup classification.
        # PE options move opposite to the underlying, so invert the price
        # direction signal for puts to get correct buildup labels.
        classified_rows = []
        for r in raw_rows:
            opt_type = r.get("option_type", "CE")
            effective_chg = change_pct if opt_type == "CE" else -change_pct
            code, label = classify_buildup(
                effective_chg,
                r.get("oi_change", 0) or 0,
            )
            classified_rows.append({
                **r,
                "buildup_type":  code,
                "buildup_label": label,
            })

        # ── 3. Persist snapshot (scheduler only) ──────────────
        now = datetime.now(timezone.utc)

        # Never persist a no-data snapshot: an empty chain or the Kite
        # "unavailable" sentinel would write a junk row (atm 0, no strikes) and
        # pollute the OI/GEX history. Read requests (persist=False) still return
        # the computed payload.
        if persist and raw_rows and chain_data.get("source") != "unavailable":
            expiry_str = chain_data.get("expiry_date") or "2026-06-26"
            try:
                expiry_dt = datetime.strptime(expiry_str, "%Y-%m-%d").date()
            except (ValueError, TypeError):
                expiry_dt = now.date()

            # Capture the tradable current-month FUTURES price alongside the
            # snapshot so Options Lab price overlays plot the futures curve (not
            # index spot). Guard against the provider's mock/failed fallback
            # (mock futures returns last_price 0) — store NULL rather than a bad
            # value, so the read side falls back to spot for that point.
            future_price = None
            try:
                fut = get_futures(instrument_id)
                if fut.get("source") not in ("mock_fallback", "unavailable") and (fut.get("last_price") or 0) > 0:
                    future_price = fut["last_price"]
            except Exception:
                logger.warning("futures fetch for snapshot failed for instrument %s", instrument_id, exc_info=True)

            snapshot = OptionChainSnapshot(
                instrument_id=instrument_id,
                trade_date=now.date(),
                expiry_date=expiry_dt,
                snap_ts=now,
                spot=spot,
                future_price=future_price,
                # Freeze the lot size in effect NOW — SEBI changes it over time,
                # and historical lot-scaled reads must not rescale retroactively.
                lot_size=instrument_snapshot.lot_size(instrument_id),
                atm_strike=atm,
                total_call_oi=total_call,
                total_put_oi=total_put,
                pcr_oi=pcr_oi_val,
                pcr_volume=pcr_vol_val,
                max_pain_strike=max_pain_val,
            )
            self.db.add(snapshot)
            await self.db.flush()  # get snapshot_id before rows

            for r in classified_rows:
                # The DB enforces `ck_ocr_iv`: iv IS NULL OR iv > 0. Fyers (and the
                # Black-76 solver) yield iv = 0 for deep ITM/OTM strikes where IV is
                # unrecoverable — writing that 0 would violate the constraint and
                # reject the ENTIRE snapshot. Store NULL (= "no IV") instead.
                _iv = r.get("iv")
                iv_val = _iv if (_iv is not None and _iv > 0) else None
                self.db.add(OptionChainRow(
                    snapshot_id=snapshot.snapshot_id,
                    trade_date=now.date(),
                    strike=r["strike"],
                    option_type=r["option_type"],
                    ltp=r.get("ltp"),
                    oi=r.get("oi"),
                    oi_change=r.get("oi_change"),
                    volume=r.get("volume"),
                    iv=iv_val,
                    delta=r.get("delta"),
                    theta=r.get("theta"),
                    vega=r.get("vega"),
                    gamma=r.get("gamma"),
                    buildup_type=r.get("buildup_type"),
                ))

            await self.db.commit()

        # ── 4. Return schema ──────────────────────────────────
        return OptionsMetrics(
            instrument_id=instrument_id,
            snap_ts=now,
            spot=spot,
            atm_strike=atm,
            pcr_oi=pcr_oi_val,
            pcr_volume=pcr_vol_val,
            max_pain_strike=max_pain_val,
            support_strike=walls.get("support"),
            resistance_strike=walls.get("resistance"),
            total_call_oi=total_call,
            total_put_oi=total_put,
            writing_posture=posture,
            atm_iv=atm_iv_val,
            iv_percentile=iv_pct_val,
            iv_percentile_label=iv_pct_label,
            net_gex=net_gex_val,
            gamma_flip=gamma_flip,
            gex_label=gex_lbl,
        )

    async def get_chain_rows(
        self,
        instrument_id: int,
    ) -> dict:
        try:
            return await self._get_chain_rows(instrument_id)
        except Exception:
            logger.error(
                "get_chain_rows failed for instrument %s\n%s",
                instrument_id, traceback.format_exc(),
            )
            raise

    async def _get_chain_rows(
        self,
        instrument_id: int,
    ) -> dict:
        """
        Returns full chain with per-strike buildup labels.
        Used by the /options/{id}/chain endpoint.
        """
        spot_data  = get_spot(instrument_id)
        spot       = spot_data["last_price"]
        change_pct = spot_data.get("change_pct", 0.0) or 0.0

        chain_data = get_option_chain(instrument_id)
        raw_rows   = chain_data["rows"]

        classified = []
        for r in raw_rows:
            opt_type = r.get("option_type", "CE")
            effective_chg = change_pct if opt_type == "CE" else -change_pct
            code, label = classify_buildup(
                effective_chg,
                r.get("oi_change", 0) or 0,
            )
            classified.append({
                **r,
                "buildup_type":  code,
                "buildup_label": label,
            })

        return {
            "instrument_id": instrument_id,
            "spot":          spot,
            "atm_strike":    atm_strike(spot, sorted({r["strike"] for r in raw_rows}), instrument_snapshot.strike_step(instrument_id)),
            "snap_ts":       datetime.now(timezone.utc).isoformat(),
            "expiry_date":   chain_data.get("expiry_date"),
            "chain_rows":    classified,
        }