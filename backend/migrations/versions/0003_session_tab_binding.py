"""Add tab_secret_hash binding column and check constraint to sessions.

Revision ID: 0003_session_tab_binding
Revises: 0002_audit_idempotency_key
Create Date: 2026-12-10
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003_session_tab_binding"
down_revision: Union[str, Sequence[str], None] = "0002_audit_idempotency_key"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Clear unbound legacy dev sessions and require per-tab cryptographic binding."""
    op.execute("DELETE FROM sessions")
    op.add_column(
        "sessions",
        sa.Column("tab_secret_hash", sa.String(length=64), nullable=False),
    )
    op.create_check_constraint(
        "ck_sessions_tab_secret_hash_hex",
        "sessions",
        "tab_secret_hash ~ '^[0-9a-f]{64}$'",
    )


def downgrade() -> None:
    """Remove tab_secret_hash constraint and column from sessions."""
    op.drop_constraint("ck_sessions_tab_secret_hash_hex", "sessions", type_="check")
    op.drop_column("sessions", "tab_secret_hash")
