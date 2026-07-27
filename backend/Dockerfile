# Strikfin backend — FastAPI on the uv-managed Python 3.11 runtime.
# Pinned to 3.11 (asyncpg / broker SDKs don't build on 3.14).
FROM ghcr.io/astral-sh/uv:python3.11-bookworm-slim

WORKDIR /app

# Reproducible, byte-compiled installs; copy (not hardlink) into the layer.
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PATH="/app/.venv/bin:$PATH"

# 1) Dependencies first (cached layer) — only pyproject + lockfile invalidate it.
#    --no-dev drops pytest etc. from the production image.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

# 2) Application code.
COPY . .

# Entrypoint runs migrations (opt-in) then execs the server — migrations are a
# deliberate deploy step, NOT coupled to app boot (see developementdocs/DEPLOYMENT.md).
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 8000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
