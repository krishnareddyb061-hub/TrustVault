"""Initial hardened TrustVault PostgreSQL schema.

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-09
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create core TrustVault tables, constraints, triggers, and privilege rules."""
    op.execute(
        "CREATE SEQUENCE IF NOT EXISTS audit_logs_sequence_number_seq "
        "START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1"
    )

    op.create_table(
        "users",
        sa.Column(
            "id",
            sa.Uuid(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("password_hash", sa.Text(), nullable=False),
        sa.Column(
            "role",
            sa.String(length=20),
            server_default=sa.text("'user'"),
            nullable=False,
        ),
        sa.Column(
            "is_active",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        sa.Column(
            "failed_login_attempts",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "email = lower(btrim(email)) AND length(btrim(email)) > 3 AND position('@' in email) > 1",
            name="ck_users_email_normalized",
        ),
        sa.CheckConstraint(
            "role IN ('user', 'admin')",
            name="ck_users_role_valid",
        ),
        sa.CheckConstraint(
            "failed_login_attempts >= 0",
            name="ck_users_failed_attempts_non_negative",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("email"),
    )

    op.create_table(
        "sessions",
        sa.Column(
            "id",
            sa.Uuid(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("session_token_hash", sa.String(length=64), nullable=False),
        sa.Column("ip_address", sa.String(length=45), nullable=True),
        sa.Column("user_agent", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column(
            "last_seen_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "session_token_hash ~ '^[0-9a-f]{64}$'",
            name="ck_sessions_token_hash_hex",
        ),
        sa.CheckConstraint(
            "expires_at > created_at",
            name="ck_sessions_expires_after_created",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("session_token_hash"),
    )
    op.create_index(
        "ix_sessions_user_active",
        "sessions",
        ["user_id", "revoked_at", "expires_at"],
        unique=False,
    )

    op.create_table(
        "documents",
        sa.Column(
            "id",
            sa.Uuid(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("owner_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=True),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column(
            "storage_bucket",
            sa.String(length=100),
            server_default=sa.text("'trustvault-private'"),
            nullable=False,
        ),
        sa.Column("storage_key", sa.String(length=512), nullable=False),
        sa.Column("mime_type", sa.String(length=128), nullable=False),
        sa.Column("file_size", sa.BigInteger(), nullable=False),
        sa.Column("checksum_sha256", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("file_size > 0", name="ck_documents_file_size_positive"),
        sa.CheckConstraint(
            "checksum_sha256 ~ '^[0-9a-f]{64}$'",
            name="ck_documents_checksum_sha256_hex",
        ),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("storage_key"),
    )
    op.create_index(
        "ix_documents_owner_active",
        "documents",
        ["owner_id", "deleted_at"],
        unique=False,
    )

    op.create_table(
        "document_shares",
        sa.Column(
            "id",
            sa.Uuid(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("owner_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("recipient_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("permission", sa.String(length=32), nullable=False),
        sa.Column(
            "is_active",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "permission IN ('view', 'download')",
            name="ck_document_shares_permission_valid",
        ),
        sa.CheckConstraint(
            "recipient_id <> owner_id",
            name="ck_document_shares_no_self_share",
        ),
        sa.CheckConstraint(
            "(is_active = TRUE AND revoked_at IS NULL) "
            "OR (is_active = FALSE AND revoked_at IS NOT NULL)",
            name="ck_document_shares_revocation_consistency",
        ),
        sa.ForeignKeyConstraint(["document_id"], ["documents.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["recipient_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "uq_document_shares_active",
        "document_shares",
        ["document_id", "recipient_id"],
        unique=True,
        postgresql_where=sa.text("is_active = TRUE"),
    )
    op.create_index(
        "ix_document_shares_recipient_active",
        "document_shares",
        ["recipient_id", "is_active", "expires_at"],
        unique=False,
    )
    op.create_index(
        "ix_document_shares_document_active",
        "document_shares",
        ["document_id", "is_active"],
        unique=False,
    )

    op.create_table(
        "audit_logs",
        sa.Column(
            "id",
            sa.Uuid(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column(
            "sequence_number",
            sa.BigInteger(),
            server_default=sa.text("nextval('audit_logs_sequence_number_seq')"),
            nullable=False,
        ),
        sa.Column("actor_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "resource_type",
            sa.String(length=64),
            server_default=sa.text("'system'"),
            nullable=False,
        ),
        sa.Column("resource_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "outcome",
            sa.String(length=16),
            server_default=sa.text("'SUCCESS'"),
            nullable=False,
        ),
        sa.Column("ip_address", sa.String(length=45), nullable=True),
        sa.Column("user_agent", sa.Text(), nullable=True),
        sa.Column("request_id", sa.String(length=64), nullable=True),
        sa.Column(
            "timestamp",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column(
            "metadata",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("previous_hash", sa.String(length=64), nullable=False),
        sa.Column("entry_hash", sa.String(length=64), nullable=False),
        sa.CheckConstraint(
            "sequence_number > 0",
            name="ck_audit_logs_sequence_positive",
        ),
        sa.CheckConstraint(
            "outcome IN ('SUCCESS', 'DENIED', 'FAILURE')",
            name="ck_audit_logs_outcome_valid",
        ),
        sa.CheckConstraint(
            "previous_hash ~ '^[0-9a-f]{64}$'",
            name="ck_audit_logs_previous_hash_hex",
        ),
        sa.CheckConstraint(
            "entry_hash ~ '^[0-9a-f]{64}$'",
            name="ck_audit_logs_entry_hash_hex",
        ),
        sa.ForeignKeyConstraint(["actor_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["document_id"], ["documents.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("entry_hash"),
        sa.UniqueConstraint("sequence_number"),
    )
    op.create_index(
        "ix_audit_logs_document_seq",
        "audit_logs",
        ["document_id", sa.literal_column("sequence_number DESC")],
        unique=False,
    )
    op.create_index(
        "ix_audit_logs_actor_seq",
        "audit_logs",
        ["actor_id", sa.literal_column("sequence_number DESC")],
        unique=False,
    )
    op.create_index(
        "ix_audit_logs_action_timestamp",
        "audit_logs",
        ["action", sa.literal_column("timestamp DESC")],
        unique=False,
    )

    # Security: prevent sharing a document to its owner even if another actor attempts it.
    op.execute(
        """
        CREATE OR REPLACE FUNCTION prevent_document_owner_self_share()
        RETURNS TRIGGER AS $$
        BEGIN
            IF EXISTS (
                SELECT 1
                FROM documents d
                WHERE d.id = NEW.document_id
                  AND d.owner_id = NEW.recipient_id
            ) THEN
                RAISE EXCEPTION 'Document owner cannot share a document with themselves';
            END IF;
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        """
        CREATE TRIGGER trg_document_shares_prevent_owner_self_share
        BEFORE INSERT OR UPDATE ON document_shares
        FOR EACH ROW
        EXECUTE FUNCTION prevent_document_owner_self_share();
        """
    )

    # Security: enforce append-only immutability on audit_logs (UPDATE, DELETE, TRUNCATE).
    op.execute(
        """
        CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
        RETURNS TRIGGER AS $$
        BEGIN
            RAISE EXCEPTION 'audit_logs is append-only: UPDATE and DELETE are forbidden';
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        """
        CREATE TRIGGER trg_audit_logs_prevent_update_delete
        BEFORE UPDATE OR DELETE ON audit_logs
        FOR EACH ROW
        EXECUTE FUNCTION prevent_audit_log_mutation();
        """
    )

    op.execute(
        """
        CREATE OR REPLACE FUNCTION prevent_audit_log_truncate()
        RETURNS TRIGGER AS $$
        BEGIN
            RAISE EXCEPTION 'audit_logs is append-only: TRUNCATE is forbidden';
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        """
        CREATE TRIGGER trg_audit_logs_prevent_truncate
        BEFORE TRUNCATE ON audit_logs
        FOR EACH STATEMENT
        EXECUTE FUNCTION prevent_audit_log_truncate();
        """
    )

    # Security: restrict privileges at DB level (and apply least-privilege to trustvault_app if present).
    op.execute("REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM PUBLIC;")
    op.execute(
        "REVOKE TRUNCATE ON TABLE users, sessions, documents, document_shares FROM PUBLIC;"
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trustvault_app') THEN
                REVOKE ALL ON TABLE users, sessions, documents, document_shares, audit_logs FROM trustvault_app;
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE users, sessions, documents, document_shares TO trustvault_app;
                GRANT SELECT, INSERT ON TABLE audit_logs TO trustvault_app;
                GRANT USAGE, SELECT ON SEQUENCE audit_logs_sequence_number_seq TO trustvault_app;
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    """Tear down TrustVault triggers, tables, and sequence."""
    op.execute(
        "DROP TRIGGER IF EXISTS trg_audit_logs_prevent_truncate ON audit_logs;"
    )
    op.execute("DROP FUNCTION IF EXISTS prevent_audit_log_truncate();")

    op.execute(
        "DROP TRIGGER IF EXISTS trg_audit_logs_prevent_update_delete ON audit_logs;"
    )
    op.execute("DROP FUNCTION IF EXISTS prevent_audit_log_mutation();")

    op.execute(
        "DROP TRIGGER IF EXISTS trg_document_shares_prevent_owner_self_share ON document_shares;"
    )
    op.execute("DROP FUNCTION IF EXISTS prevent_document_owner_self_share();")

    op.drop_index("ix_audit_logs_action_timestamp", table_name="audit_logs")
    op.drop_index("ix_audit_logs_actor_seq", table_name="audit_logs")
    op.drop_index("ix_audit_logs_document_seq", table_name="audit_logs")
    op.drop_table("audit_logs")

    op.drop_index("ix_document_shares_document_active", table_name="document_shares")
    op.drop_index("ix_document_shares_recipient_active", table_name="document_shares")
    op.drop_index("uq_document_shares_active", table_name="document_shares")
    op.drop_table("document_shares")

    op.drop_index("ix_documents_owner_active", table_name="documents")
    op.drop_table("documents")

    op.drop_index("ix_sessions_user_active", table_name="sessions")
    op.drop_table("sessions")

    op.drop_table("users")

    op.execute("DROP SEQUENCE IF EXISTS audit_logs_sequence_number_seq;")
