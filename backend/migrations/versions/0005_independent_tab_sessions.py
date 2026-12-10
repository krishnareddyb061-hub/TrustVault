"""Support unique per-tab session lookups and soft tab-close grace tracking.

Revision ID: 0005_independent_tab_sessions
Revises: 0004_notifications
Create Date: 2026-12-10
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0005_independent_tab_sessions"
down_revision: Union[str, Sequence[str], None] = "0004_notifications"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add unique index on tab_secret_hash and nullable pending_revoke_at timestamp."""
    op.create_unique_constraint(
        "uq_sessions_tab_secret_hash",
        "sessions",
        ["tab_secret_hash"],
    )
    op.add_column(
        "sessions",
        sa.Column("pending_revoke_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    """Remove pending_revoke_at and uq_sessions_tab_secret_hash from sessions."""
    op.drop_column("sessions", "pending_revoke_at")
    op.drop_constraint("uq_sessions_tab_secret_hash", "sessions", type_="unique")
