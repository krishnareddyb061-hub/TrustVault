"""Add notifications table for document sharing alerts.

Revision ID: 0004_notifications
Revises: 0003_session_tab_binding
Create Date: 2026-12-10
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0004_notifications"
down_revision: Union[str, Sequence[str], None] = "0003_session_tab_binding"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create recipient-scoped notifications table with indexes and consistency constraints."""
    op.execute("GRANT REFERENCES ON TABLE users, documents, document_shares TO CURRENT_USER;")
    op.create_table(
        "notifications",
        sa.Column(
            "id",
            sa.Uuid(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("recipient_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("sender_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("share_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column(
            "notification_type",
            sa.String(length=64),
            server_default=sa.text("'document_shared'"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column(
            "is_read",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["recipient_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["sender_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["document_id"], ["documents.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["share_id"], ["document_shares.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "notification_type IN ('document_shared')",
            name="ck_notifications_type_valid",
        ),
        sa.CheckConstraint(
            "recipient_id <> sender_id",
            name="ck_notifications_recipient_not_sender",
        ),
        sa.CheckConstraint(
            "(is_read = FALSE AND read_at IS NULL) OR (is_read = TRUE AND read_at IS NOT NULL)",
            name="ck_notifications_read_consistency",
        ),
    )
    op.create_index(
        "uq_notifications_share_type",
        "notifications",
        ["share_id", "notification_type"],
        unique=True,
    )
    op.create_index(
        "ix_notifications_recipient_created",
        "notifications",
        ["recipient_id", sa.literal_column("created_at DESC")],
        unique=False,
    )
    op.create_index(
        "ix_notifications_recipient_unread",
        "notifications",
        ["recipient_id", "is_read", sa.literal_column("created_at DESC")],
        unique=False,
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trustvault_app') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE notifications TO trustvault_app;
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    """Drop notifications indexes and table."""
    op.drop_index("ix_notifications_recipient_unread", table_name="notifications")
    op.drop_index("ix_notifications_recipient_created", table_name="notifications")
    op.drop_index("uq_notifications_share_type", table_name="notifications")
    op.drop_table("notifications")
