"""PostgreSQL migration upgrade and downgrade tests on a disposable schema."""

import os
import uuid

import pytest
from alembic import command
from alembic.runtime.migration import MigrationContext
from sqlalchemy import create_engine, inspect, text

from tests.conftest import (
    build_alembic_config,
    create_schema_scoped_engine,
    get_postgres_test_url,
)


@pytest.mark.integration
def test_alembic_upgrade_and_downgrade_disposable_postgres() -> None:
    """Verify 0001_initial upgrades cleanly, creates triggers/objects, and downgrades to base."""
    database_url = get_postgres_test_url()
    schema_name = f"test_mig_{uuid.uuid4().hex[:12]}"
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

    scoped_engine = create_schema_scoped_engine(database_url, schema_name)
    try:
        cfg = build_alembic_config(database_url, schema_name=schema_name)

        # 1. Upgrade to head
        command.upgrade(cfg, "head")

        with scoped_engine.connect() as conn:
            mig_ctx = MigrationContext.configure(
                conn, opts={"version_table_schema": schema_name}
            )
            assert mig_ctx.get_current_revision() == "0006_granular_share_permissions"

            inspector = inspect(conn)
            audit_cols = {c["name"] for c in inspector.get_columns("audit_logs", schema=schema_name)}
            assert "idempotency_key" in audit_cols
            session_cols = {c["name"] for c in inspector.get_columns("sessions", schema=schema_name)}
            assert "tab_secret_hash" in session_cols
            assert "pending_revoke_at" in session_cols
            tables = set(inspector.get_table_names(schema=schema_name))
            assert {
                "users",
                "sessions",
                "documents",
                "document_shares",
                "notifications",
                "audit_logs",
            }.issubset(tables)

            triggers = conn.execute(
                text(
                    """
                    SELECT t.tgname
                    FROM pg_trigger t
                    JOIN pg_class c ON c.oid = t.tgrelid
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = :schema_name
                      AND NOT t.tgisinternal
                    """
                ),
                {"schema_name": schema_name},
            ).scalars().all()
            assert {
                "trg_audit_logs_prevent_update_delete",
                "trg_audit_logs_prevent_truncate",
                "trg_document_shares_prevent_owner_self_share",
            }.issubset(set(triggers))

            seq_exists = conn.execute(
                text(
                    """
                    SELECT 1
                    FROM information_schema.sequences
                    WHERE sequence_schema = :schema_name
                      AND sequence_name = 'audit_logs_sequence_number_seq'
                    """
                ),
                {"schema_name": schema_name},
            ).scalar_one_or_none()
            assert seq_exists == 1

        # 2. Downgrade to base
        command.downgrade(cfg, "base")

        with scoped_engine.connect() as conn:
            mig_ctx = MigrationContext.configure(
                conn, opts={"version_table_schema": schema_name}
            )
            assert mig_ctx.get_current_revision() is None

            inspector = inspect(conn)
            remaining_tables = set(inspector.get_table_names(schema=schema_name))
            assert remaining_tables.intersection(
                {"users", "sessions", "documents", "document_shares", "notifications", "audit_logs"}
            ) == set()

            remaining_triggers = conn.execute(
                text(
                    """
                    SELECT t.tgname
                    FROM pg_trigger t
                    JOIN pg_class c ON c.oid = t.tgrelid
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = :schema_name
                      AND NOT t.tgisinternal
                    """
                ),
                {"schema_name": schema_name},
            ).scalars().all()
            assert remaining_triggers == []

            seq_after_downgrade = conn.execute(
                text(
                    """
                    SELECT 1
                    FROM information_schema.sequences
                    WHERE sequence_schema = :schema_name
                      AND sequence_name = 'audit_logs_sequence_number_seq'
                    """
                ),
                {"schema_name": schema_name},
            ).scalar_one_or_none()
            assert seq_after_downgrade is None

        # 3. Re-upgrade to head to confirm clean repeatability
        command.upgrade(cfg, "head")
        with scoped_engine.connect() as conn:
            mig_ctx = MigrationContext.configure(
                conn, opts={"version_table_schema": schema_name}
            )
            assert mig_ctx.get_current_revision() == "0006_granular_share_permissions"
    finally:
        scoped_engine.dispose()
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
