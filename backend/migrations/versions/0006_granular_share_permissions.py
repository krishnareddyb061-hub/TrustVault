"""Add granular can_view, can_download, can_print, and can_copy permissions to document_shares.

Revision ID: 0006_granular_share_permissions
Revises: 0005_independent_tab_sessions
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_granular_share_permissions"
down_revision: str | None = "0005_independent_tab_sessions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "document_shares",
        sa.Column("can_view", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column(
        "document_shares",
        sa.Column("can_download", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "document_shares",
        sa.Column("can_print", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "document_shares",
        sa.Column("can_copy", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )

    op.execute(
        """
        UPDATE document_shares
        SET can_view = TRUE,
            can_download = CASE WHEN permission = 'download' THEN TRUE ELSE FALSE END
        """
    )

    op.drop_constraint("ck_document_shares_permission_valid", "document_shares", type_="check")
    op.create_check_constraint(
        "ck_document_shares_permission_valid",
        "document_shares",
        "permission IN ('view', 'download', 'download_only')",
    )
    op.create_check_constraint(
        "ck_document_shares_at_least_one_access",
        "document_shares",
        "can_view = TRUE OR can_download = TRUE",
    )


def downgrade() -> None:
    op.drop_constraint("ck_document_shares_at_least_one_access", "document_shares", type_="check")
    op.drop_constraint("ck_document_shares_permission_valid", "document_shares", type_="check")
    op.execute(
        "UPDATE document_shares SET permission = 'download' WHERE permission = 'download_only'"
    )
    op.create_check_constraint(
        "ck_document_shares_permission_valid",
        "document_shares",
        "permission IN ('view', 'download')",
    )
    op.drop_column("document_shares", "can_copy")
    op.drop_column("document_shares", "can_print")
    op.drop_column("document_shares", "can_download")
    op.drop_column("document_shares", "can_view")
