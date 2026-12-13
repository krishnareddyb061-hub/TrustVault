"""Entrypoint for the TrustVault FastAPI application."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.api.audit import router as audit_router
from app.api.auth import router as auth_router, users_router
from app.api.documents import router as documents_router
from app.api.notifications import router as notifications_router
from app.api.shares import router as shares_router
from app.api.shares import shared_alias_router
from app.core.config import get_settings
from app.core.database import check_database_connection
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.middleware.request_context import RequestContextMiddleware
from app.services.notification_realtime import notification_broker

settings = get_settings()
configure_logging(settings.log_level)


@asynccontextmanager
async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Run Alembic migrations in production and capture the asyncio loop on startup."""
    if settings.environment == "production":
        backend_dir = Path(__file__).resolve().parents[1]
        alembic_cfg = Config(str(backend_dir / "alembic.ini"))
        alembic_cfg.set_main_option("script_location", str(backend_dir / "migrations"))
        alembic_cfg.set_main_option(
            "sqlalchemy.url",
            settings.database_url.get_secret_value().replace("%", "%%"),
        )
        command.upgrade(alembic_cfg, "head")
    notification_broker.capture_loop()
    yield


app = FastAPI(
    title=settings.app_name,
    docs_url="/docs" if settings.environment != "production" else None,
    redoc_url="/redoc" if settings.environment != "production" else None,
    lifespan=_lifespan,
)

app.add_middleware(RequestContextMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_origin_regex=r"^https://trust-vault(-[a-z0-9-]+)?\.vercel\.app$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token", "X-Request-ID", "X-Tab-Session"],
)
register_exception_handlers(app)

app.include_router(auth_router)
app.include_router(users_router)
app.include_router(shares_router)
app.include_router(shared_alias_router)
app.include_router(documents_router)
app.include_router(notifications_router)
app.include_router(audit_router)


@app.get("/")
def home() -> dict[str, str]:
    """Return a basic service status message."""
    return {
        "message": "TrustVault API is running",
    }


@app.get("/health")
def health() -> JSONResponse:
    """Verify service and PostgreSQL database connectivity without leaking internals."""
    try:
        check_database_connection()
    except SQLAlchemyError:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"status": "unhealthy", "database": "disconnected"},
        )
    return JSONResponse(
        status_code=status.HTTP_200_OK,
        content={"status": "healthy", "database": "connected"},
    )
