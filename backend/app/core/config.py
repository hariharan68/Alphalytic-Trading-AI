"""
core/config.py
--------------
All settings loaded from .env file.
Every module imports `settings` from here.
Never read os.environ directly anywhere else.
"""
from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ── Application ───────────────────────────────────────────
    APP_NAME: str = "Strikfin"
    APP_VERSION: str = "1.0.0"
    APP_ENV: Literal["development", "production"] = "development"
    DEBUG: bool = False
    # SQL echo is decoupled from DEBUG so app-level debug logs don't drown the
    # console in raw SQL. Set SQL_ECHO=true in .env to log every statement.
    SQL_ECHO: bool = False

    # ── Auth ──────────────────────────────────────────────────
    SECRET_KEY: str
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    # ── Database (PostgreSQL) ──────────────────────────────────
    DB_HOST: str = "localhost"
    DB_PORT: int = 5432
    DB_NAME: str = "StrikfinDB"
    DB_USER: str = "postgres"
    DB_PASSWORD: str = ""

    @property
    def DATABASE_URL(self) -> str:
        return (
            f"postgresql+asyncpg://{self.DB_USER}:{self.DB_PASSWORD}"
            f"@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}"
        )

    # ── Cache (Redis-ready) ───────────────────────────────────
    # Leave REDIS_URL empty to use the built-in in-process cache (good for
    # single-process dev). Set it (e.g. redis://localhost:6379/0) to use a
    # shared Redis hot cache across workers/restarts — no code change needed.
    REDIS_URL: str = ""
    CACHE_TTL_METRICS: int = 30   # option metrics / PCR — aligns with UI poll
    CACHE_TTL_CHAIN: int = 30     # full option chain rows
    CACHE_TTL_OI: int = 30        # options-lab OI view + multi-strike series

    # ── Market Data ───────────────────────────────────────────
    # DEFAULT / bootstrap vendor only. The LIVE active vendor is runtime state
    # (app.market_data.vendor_state), persisted in broker_connections and
    # switchable at runtime via /market-data/source. This value seeds the
    # in-memory state on first boot when no persisted choice exists.
    MARKET_DATA_VENDOR: Literal["mock", "fyers", "nuvama", "kite"] = "mock"

    # ── WebSockets ────────────────────────────────────────────
    # Cadence at which the WS publisher pushes fresh quotes/OI to subscribers.
    WS_PUBLISH_INTERVAL_SECONDS: int = 3

    # ── Ingestion & signal scoring ────────────────────────────
    # Background loop that snapshots index/option data into the history tables
    # (powers real ATR/ADX/IV-percentile and signal-outcome scoring).
    INGEST_ENABLED: bool = True
    INGEST_INTERVAL_SECONDS: int = 60          # 1-min index snapshots
    SCORER_INTERVAL_SECONDS: int = 900         # re-score signals every 15 min
    SIGNAL_EVAL_HORIZON_HOURS: int = 6         # one session before EXPIRED settle
    INGEST_MARKET_HOURS_ONLY: bool = True      # skip nights/weekends
    SIGNAL_PERSIST_MIN_INTERVAL_MINUTES: int = 5  # dedupe: min gap between same-bias rows

    # ── LLM ───────────────────────────────────────────────────
    LLM_PROVIDER: Literal["openai", "anthropic", "none"] = "none"
    OPENAI_API_KEY: str = ""
    ANTHROPIC_API_KEY: str = ""

    # ── Broker connections ────────────────────────────────────────
    # Fernet key used to encrypt broker access/refresh tokens at rest in the
    # broker_connections table. Leave empty to derive a stable key from
    # SECRET_KEY (fine for single-node dev). Set an explicit 32-byte urlsafe
    # base64 key in production and rotate it independently of SECRET_KEY.
    BROKER_TOKEN_ENC_KEY: str = ""

    # ── Fyers API ─────────────────────────────────────────────────
    FYERS_CLIENT_ID: str = ""
    FYERS_APP_ID: str = ""
    FYERS_SECRET_ID: str = ""
    FYERS_REDIRECT_URI: str = "http://127.0.0.1:8000/api/v1/auth/fyers/callback"
    FYERS_ACCESS_TOKEN: str = ""

    # ── Nuvama API Connect ─────────────────────────────────────────
    # Nuvama (formerly Edelweiss) API Connect. Auth is a redirect-login flow:
    # the user opens the login URL (api_key), logs in with Nuvama credentials,
    # and is redirected to NUVAMA_REDIRECT_URI carrying a one-day `request_id`.
    # The Python SDK (`APIConnect`) turns (api_key, api_secret, request_id) into
    # a live session. The durable credential we persist is the request_id (the
    # session is rebuilt from it); it is treated as the Nuvama "access token".
    NUVAMA_API_KEY: str = ""       # app "API Key" issued by Nuvama
    NUVAMA_API_SECRET: str = ""    # app "API Secret" (the app password)
    NUVAMA_CLIENT_ID: str = ""     # Nuvama Client ID (e.g. 70194097)
    NUVAMA_REDIRECT_URI: str = "https://127.0.0.1/"  # as configured in the Nuvama app
    NUVAMA_REQUEST_ID: str = ""    # last request_id (transient; refreshed daily)
    NUVAMA_ACCESS_TOKEN: str = ""  # last session/auth token, if the SDK exposes one

    # ── Zerodha Kite Connect ───────────────────────────────────────
    # Kite Connect (kiteconnect SDK). OAuth-like flow: open the login URL, the
    # user logs in with Zerodha + TOTP, Zerodha redirects to KITE_REDIRECT_URI
    # with a one-time `request_token`, which is exchanged (with the API secret,
    # SHA-256 checksum done by the SDK) for an `access_token`. The access token
    # expires ~06:00 IST next day → a daily re-login is required. Durable token
    # lives encrypted in broker_connections; these .env values are a fallback.
    KITE_API_KEY: str = ""
    KITE_API_SECRET: str = ""
    KITE_CLIENT_ID: str = ""       # Zerodha login id (e.g. AB1234), display only
    KITE_REDIRECT_URI: str = "http://127.0.0.1:8000/api/v1/auth/kite/callback"
    KITE_ACCESS_TOKEN: str = ""    # last access token (transient; refreshed daily)

    # ── CORS ──────────────────────────────────────────────────
    ALLOWED_ORIGINS: str = "http://localhost:5173"

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()

