"""Shared Pytest, HTTPX, and real PostgreSQL disposable-schema fixtures."""

import os
import uuid
from collections.abc import AsyncGenerator, Generator
from pathlib import Path

import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import login_rate_limiter
from app.main import app

BACKEND_DIR = Path(__file__).resolve().parents[1]


def get_postgres_test_url() -> str:
    """Resolve the PostgreSQL connection URL for integration tests (never SQLite)."""
    url = (
        os.environ.get("TEST_DATABASE_URL")
        or os.environ.get("DATABASE_URL")
        or get_settings().database_url.get_secret_value()
    )
    if not url.startswith("postgresql"):
        raise RuntimeError("Integration tests require a real PostgreSQL URL.")
    return url


def build_alembic_config(database_url: str, schema_name: str | None = None) -> Config:
    """Build an Alembic Config bound to the target URL and optional isolated schema."""
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    # Escape '%' for configparser BasicInterpolation; env.py also reads DATABASE_URL directly.
    cfg.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    if schema_name:
        cfg.cmd_opts = type("CmdOpts", (), {"x": [f"schema={schema_name}"]})()
    return cfg


def create_schema_scoped_engine(database_url: str, schema_name: str) -> Engine:
    """Create a SQLAlchemy Engine whose connections always bind search_path to schema_name."""
    engine = create_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=10,
        connect_args={"connect_timeout": 3},
    )

    @event.listens_for(engine, "connect")
    def _set_search_path(dbapi_connection, _connection_record) -> None:
        with dbapi_connection.cursor() as cursor:
            cursor.execute(f'SET search_path TO "{schema_name}"')
        dbapi_connection.commit()

    return engine


@pytest.fixture
def anyio_backend() -> str:
    """Use asyncio backend for anyio-marked async HTTPX tests."""
    return "asyncio"


@pytest.fixture
async def async_client() -> AsyncGenerator[httpx.AsyncClient, None]:
    """Provide a direct HTTPX AsyncClient bound to the FastAPI ASGI app."""
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport,
        base_url="https://testserver",
    ) as client:
        yield client


@pytest.fixture
async def api_client(
    pg_session_factory: sessionmaker[Session],
) -> AsyncGenerator[httpx.AsyncClient, None]:
    """Provide an HTTPX AsyncClient backed by the isolated disposable PostgreSQL schema."""
    login_rate_limiter.reset()

    def _override_get_db() -> Generator[Session, None, None]:
        db = pg_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(
            transport=transport,
            base_url="https://testserver",
        ) as client:
            yield client
    finally:
        app.dependency_overrides.clear()
        login_rate_limiter.reset()


@pytest.fixture
def pg_schema() -> Generator[tuple[str, str], None, None]:
    """Create a disposable PostgreSQL schema migrated to head and drop it afterward."""
    database_url = get_postgres_test_url()
    schema_name = f"test_tv_{uuid.uuid4().hex[:12]}"
    admin_engine = create_engine(
        database_url,
        isolation_level="AUTOCOMMIT",
        connect_args={"connect_timeout": 3},
    )

    with admin_engine.connect() as conn:
        conn.execute(text(f'CREATE SCHEMA "{schema_name}"'))

    prev_db_url = os.environ.get("DATABASE_URL")
    prev_schema = os.environ.get("ALEMBIC_SCHEMA")
    os.environ["DATABASE_URL"] = database_url
    os.environ["ALEMBIC_SCHEMA"] = schema_name

    try:
        cfg = build_alembic_config(database_url, schema_name=schema_name)
        command.upgrade(cfg, "head")
        yield database_url, schema_name
    finally:
        if prev_db_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = prev_db_url

        if prev_schema is None:
            os.environ.pop("ALEMBIC_SCHEMA", None)
        else:
            os.environ["ALEMBIC_SCHEMA"] = prev_schema

        with admin_engine.connect() as conn:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{schema_name}" CASCADE'))
        admin_engine.dispose()


@pytest.fixture
def pg_engine(pg_schema: tuple[str, str]) -> Generator[Engine, None, None]:
    """Provide a SQLAlchemy Engine scoped to the disposable migrated PostgreSQL schema."""
    database_url, schema_name = pg_schema
    engine = create_schema_scoped_engine(database_url, schema_name)
    try:
        yield engine
    finally:
        engine.dispose()


@pytest.fixture
def pg_session_factory(pg_engine: Engine) -> sessionmaker[Session]:
    """Provide a SQLAlchemy sessionmaker bound to the disposable PostgreSQL schema."""
    return sessionmaker(
        bind=pg_engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )


@pytest.fixture
def db_session(pg_session_factory: sessionmaker[Session]) -> Generator[Session, None, None]:
    """Provide an isolated SQLAlchemy Session for a single test."""
    session = pg_session_factory()
    try:
        yield session
    finally:
        session.rollback()
        session.close()
