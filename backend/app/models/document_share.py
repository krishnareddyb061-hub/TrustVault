"""Document sharing ORM model with revocation consistency and self-share protection."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, String, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.document import Document
    from app.models.user import User


class DocumentShare(Base):
    """Explicit per-user share permission for a document."""

    __tablename__ = "document_shares"
    __table_args__ = (
        CheckConstraint(
            "permission IN ('view', 'download', 'download_only')",
            name="ck_document_shares_permission_valid",
        ),
        CheckConstraint(
            "can_view = TRUE OR can_download = TRUE",
            name="ck_document_shares_at_least_one_access",
        ),
        # Security: prevent users from sharing a document with themselves.
        CheckConstraint(
            "recipient_id <> owner_id",
            name="ck_document_shares_no_self_share",
        ),
        # Security: enforce strict consistency between is_active and revoked_at.
        CheckConstraint(
            "(is_active = TRUE AND revoked_at IS NULL) "
            "OR (is_active = FALSE AND revoked_at IS NOT NULL)",
            name="ck_document_shares_revocation_consistency",
        ),
        # Prevent duplicate active shares for the same recipient and document.
        Index(
            "uq_document_shares_active",
            "document_id",
            "recipient_id",
            unique=True,
            postgresql_where=text("is_active = TRUE"),
        ),
        Index(
            "ix_document_shares_recipient_active",
            "recipient_id",
            "is_active",
            "expires_at",
        ),
        Index(
            "ix_document_shares_document_active",
            "document_id",
            "is_active",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("documents.id", ondelete="RESTRICT"),
        nullable=False,
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    recipient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    permission: Mapped[str] = mapped_column(String(32), nullable=False)
    can_view: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
    )
    can_download: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
    )
    can_print: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
    )
    can_copy: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    document: Mapped["Document"] = relationship(back_populates="shares")
    owner: Mapped["User"] = relationship(
        back_populates="shares_granted",
        foreign_keys=[owner_id],
    )
    recipient: Mapped["User"] = relationship(
        back_populates="shares_received",
        foreign_keys=[recipient_id],
    )
