#!/bin/sh
# Strikfin backend entrypoint.
#
# Migrations are decoupled from app boot (finding 6.4): the FastAPI lifespan only
# auto-migrates in APP_ENV=development. In production, set RUN_MIGRATIONS=true to
# apply `alembic upgrade head` here BEFORE the server starts. For multi-replica
# rollouts, run migrations as a ONE-OFF job instead (RUN_MIGRATIONS=false on the
# app replicas) so N replicas don't race — see developementdocs/DEPLOYMENT.md.
set -e

if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
  echo "[entrypoint] applying database migrations (alembic upgrade head)…"
  alembic upgrade head
fi

echo "[entrypoint] starting: $*"
exec "$@"
