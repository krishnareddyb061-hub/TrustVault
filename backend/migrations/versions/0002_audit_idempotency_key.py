"""Add idempotency_key column and partial unique index on audit_logs.

Revision ID: 0002_audit_idempotency_key
Revises: 0001_initial
Create Date: 2026-12-09
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0002_audit_idempotency_key"
down_revision: Union[str, Sequence[str], None] = "0001_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add nullable idempotency_key and partial unique index for retry deduplication."""
    op.add_column(
        "audit_logs",
        sa.Column("idempotency_key", sa.String(length=128), nullable=True),
    )
    op.create_index(
        "uq_audit_logs_idempotency_key",
        "audit_logs",
        ["idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
    )


def downgrade() -> None:
    """Remove idempotency_key index and column from audit_logs."""
    op.drop_index("uq_audit_logs_idempotency_key", table_name="audit_logs")
    op.drop_column("audit_logs", "idempotency_key")
