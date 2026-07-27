"""RLS on user-owned tables + non-superuser app role

Revision ID: c3f1a9b7e2d4
Revises: b7c41f9a2d05
Create Date: 2026-07-25 12:00:00.000000

Phase-1 tenant-safety hardening. Adds Postgres Row-Level Security to the
USER-OWNED tables so a missed app-layer `WHERE user_id = :uid` filter can no
longer leak one tenant's rows to another — defense-in-depth behind the app-layer
scoping that stays primary.

Design
------
- Policies key on a per-request session var `app.user_id` (the numeric user id),
  set transaction-local by `core/deps.get_tenant_context` — a sibling of the
  existing org-plane `app.tenant_id` var (migration 359a6ec8421d).
- The `app.user_id IS NULL / ''` branch keeps SYSTEM paths working: the ingestion
  scheduler and startup hydration open sessions with no user context, and the
  global/platform broker_connections row (user_id IS NULL) must stay reachable to
  them. A scoped request (app.user_id set) sees ONLY its own rows — the global
  platform row (user_id NULL) does NOT match `user_id = :uid`, so tenants can't
  read the shared feed's token ciphertext.
- RLS is NOT forced: the table OWNER (the migration/admin superuser) bypasses it,
  so migrations and ops keep working. It bites only for the NON-OWNER app login
  role created below — which is the whole point.

Activation is a deploy step, not automatic
-------------------------------------------
This migration creates `strikfin_app` as a NOLOGIN role with DML grants. It does
NOT switch the app onto it. To turn RLS on in an environment:

    ALTER ROLE strikfin_app WITH LOGIN PASSWORD '<strong-secret>';
    -- then point the app at it:
    DB_USER=strikfin_app   (backend/.env)

Until then the app keeps connecting as the superuser (RLS bypassed) and behaves
exactly as before. See developementdocs/RLS_DEPLOYMENT.md.
"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3f1a9b7e2d4"
down_revision: Union[str, None] = "b7c41f9a2d05"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# User-owned tables → the column carrying the owning user id. All are BIGINT.
_RLS_TABLES = {
    "broker_connections": "user_id",  # user_id nullable → global platform row stays system-only
    "refresh_tokens":     "user_id",
    "user_preferences":   "user_id",
    "audit_logs":         "user_id",  # nullable for system events
}

_APP_ROLE = "strikfin_app"


def _enable_rls() -> None:
    for tbl, col in _RLS_TABLES.items():
        op.execute(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY")
        op.execute(
            f"""
            CREATE POLICY {tbl}_user_isolation ON {tbl}
            USING (
                current_setting('app.user_id', true) IS NULL
                OR current_setting('app.user_id', true) = ''
                OR {col} = current_setting('app.user_id', true)::bigint
            )
            WITH CHECK (
                current_setting('app.user_id', true) IS NULL
                OR current_setting('app.user_id', true) = ''
                OR {col} = current_setting('app.user_id', true)::bigint
            )
            """
        )


def _create_app_role() -> None:
    # Idempotent NOLOGIN role with only DML grants — the operator flips it to
    # LOGIN with a password at deploy time. Never a superuser, never a table
    # owner, so RLS applies to it.
    op.execute(
        f"""
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{_APP_ROLE}') THEN
                CREATE ROLE {_APP_ROLE} NOLOGIN;
            END IF;
        END
        $$;
        """
    )
    op.execute(f"GRANT USAGE ON SCHEMA public TO {_APP_ROLE}")
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {_APP_ROLE}")
    op.execute(f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {_APP_ROLE}")
    op.execute(
        f"ALTER DEFAULT PRIVILEGES IN SCHEMA public "
        f"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {_APP_ROLE}"
    )
    op.execute(
        f"ALTER DEFAULT PRIVILEGES IN SCHEMA public "
        f"GRANT USAGE, SELECT ON SEQUENCES TO {_APP_ROLE}"
    )


def upgrade() -> None:
    _create_app_role()
    _enable_rls()


def downgrade() -> None:
    for tbl in _RLS_TABLES:
        op.execute(f"DROP POLICY IF EXISTS {tbl}_user_isolation ON {tbl}")
        op.execute(f"ALTER TABLE {tbl} DISABLE ROW LEVEL SECURITY")
    # The strikfin_app role + its grants are left in place: a NOLOGIN role holding
    # only DML grants is harmless, and dropping a role other objects may reference
    # can fail. Remove it manually if desired:
    #   REVOKE ALL ON ALL TABLES IN SCHEMA public FROM strikfin_app;
    #   DROP ROLE IF EXISTS strikfin_app;
