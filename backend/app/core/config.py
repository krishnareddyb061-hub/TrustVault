"""Application settings loaded from backend environment variables."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Typed backend configuration; fails closed when required secrets are missing."""

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )

    app_name: str = Field(default="TrustVault API", alias="APP_NAME")
    environment: Literal["development", "staging", "production"] = Field(
        default="development",
        alias="ENVIRONMENT",
    )
    debug: bool = Field(default=False, alias="DEBUG")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")
    cors_allowed_origins: str = Field(
        default="http://localhost:5173",
        alias="CORS_ALLOWED_ORIGINS",
    )

    # Database connection string (kept secret; never exposed to frontend)
    database_url: SecretStr = Field(..., alias="DATABASE_URL")

    # Cryptographic session/signing secrets (backend-only)
    secret_key: SecretStr = Field(..., alias="SECRET_KEY", min_length=32)
    audit_hmac_secret: SecretStr = Field(default=SecretStr(""), alias="AUDIT_HMAC_SECRET")

    # Session & cookie settings
    session_expire_minutes: int = Field(default=60, alias="SESSION_EXPIRE_MINUTES", ge=1)
    session_idle_ttl_minutes: int = Field(default=60, alias="SESSION_IDLE_TTL_MINUTES", ge=1)
    session_cookie_name: str = Field(default="tv_session", alias="SESSION_COOKIE_NAME")
    csrf_cookie_name: str = Field(default="tv_csrf", alias="CSRF_COOKIE_NAME")
    cookie_secure: bool = Field(default=True, alias="COOKIE_SECURE")
    cookie_samesite: Literal["lax", "strict", "none"] = Field(
        default="lax",
        alias="COOKIE_SAMESITE",
    )

    # Argon2id password hashing parameters
    argon2_time_cost: int = Field(default=2, alias="ARGON2_TIME_COST", ge=1)
    argon2_memory_cost: int = Field(default=65536, alias="ARGON2_MEMORY_COST", ge=8192)
    argon2_parallelism: int = Field(default=1, alias="ARGON2_PARALLELISM", ge=1)

    # Brute-force & rate limiting
    auth_max_failed_attempts: int = Field(default=5, alias="AUTH_MAX_FAILED_ATTEMPTS", ge=1)
    auth_lockout_minutes: int = Field(default=15, alias="AUTH_LOCKOUT_MINUTES", ge=1)
    login_rate_limit_max_attempts: int = Field(
        default=10,
        alias="LOGIN_RATE_LIMIT_MAX_ATTEMPTS",
        ge=1,
    )
    login_rate_limit_window_seconds: int = Field(
        default=60,
        alias="LOGIN_RATE_LIMIT_WINDOW_SECONDS",
        ge=1,
    )

    # Private Cloudflare R2 credentials (backend-only; never exposed to React)
    r2_account_id: str = Field(default="", alias="R2_ACCOUNT_ID")
    r2_access_key_id: SecretStr = Field(default=SecretStr(""), alias="R2_ACCESS_KEY_ID")
    r2_secret_access_key: SecretStr = Field(default=SecretStr(""), alias="R2_SECRET_ACCESS_KEY")
    r2_bucket_name: str = Field(default="", alias="R2_BUCKET_NAME")
    r2_endpoint_url: str = Field(default="", alias="R2_ENDPOINT_URL")
    r2_region: str = Field(default="auto", alias="R2_REGION")

    # Document upload & access policy
    max_upload_size_bytes: int = Field(
        default=26214400,  # 25 MiB
        alias="MAX_UPLOAD_SIZE_BYTES",
        ge=1,
    )
    allow_admin_document_access: bool = Field(
        default=True,
        alias="ALLOW_ADMIN_DOCUMENT_ACCESS",
    )

    @property
    def cors_origins_list(self) -> list[str]:
        """Return validated CORS origins as a stripped list (never wildcard)."""
        return [
            origin.strip().rstrip("/")
            for origin in self.cors_allowed_origins.split(",")
            if origin.strip() and origin.strip() != "*"
        ]


@lru_cache
def get_settings() -> Settings:
    """Return cached validated application settings."""
    return Settings()  # type: ignore[call-arg]
