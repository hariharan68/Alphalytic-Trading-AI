"""email verification + password reset

Revision ID: d4e2b8c1f6a7
Revises: c3f1a9b7e2d4
Create Date: 2026-07-25 14:00:00.000000

Phase-2 auth lifecycle. Adds:
- users.email_verified (new sign-ups start unverified; EXISTING users are
  backfilled True so the upgrade never locks anyone out).
- email_tokens: single-use hashed tokens for email verification + password
  reset (only the SHA-256 hash is stored, like refresh_tokens).
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

import app.db.models  # for app.db.models.UTCDateTime

revision: str = "d4e2b8c1f6a7"
down_revision: Union[str, None] = "c3f1a9b7e2d4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    # Backfill: existing accounts predate verification — treat them as verified so
    # the change is non-breaking. New rows still default False at the app layer.
    op.execute("UPDATE users SET email_verified = true")

    op.create_table(
        "email_tokens",
        sa.Column("id", sa.BIGINT(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.BIGINT(), nullable=False),
        sa.Column("purpose", sa.String(length=20), nullable=False),
        sa.Column("token_hash", sa.String(length=255), nullable=False),
        sa.Column("expires_at", app.db.models.UTCDateTime(), nullable=False),
        sa.Column("consumed_at", app.db.models.UTCDateTime(), nullable=True),
        sa.Column("created_at", app.db.models.UTCDateTime(), nullable=False,
                  server_default=sa.text("(now() at time zone 'utc')")),
        sa.ForeignKeyConstraint(["user_id"], ["users.user_id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash", name="uq_email_tokens_hash"),
    )
    op.create_index("ix_email_tokens_user_purpose", "email_tokens", ["user_id", "purpose"])


def downgrade() -> None:
    op.drop_index("ix_email_tokens_user_purpose", table_name="email_tokens")
    op.drop_table("email_tokens")
    op.drop_column("users", "email_verified")
