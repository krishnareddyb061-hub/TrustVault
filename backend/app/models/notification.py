"""Notification ORM model for recipient-scoped document sharing alerts."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Uuid,
    desc,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.document import Document
    from app.models.document_share import DocumentShare
    from app.models.user import User


class Notification(Base):
    """Persistent, recipient-scoped notification emitted when a share succeeds."""

    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint(
            "notification_type IN ('document_shared')",
            name="ck_notifications_type_valid",
        ),
        CheckConstraint(
            "recipient_id <> sender_id",
            name="ck_notifications_recipient_not_sender",
        ),
        CheckConstraint(
            "(is_read = FALSE AND read_at IS NULL) "
            "OR (is_read = TRUE AND read_at IS NOT NULL)",
            name="ck_notifications_read_consistency",
        ),
        # Prevent duplicate notifications for the same share grant on retries.
        Index(
            "uq_notifications_share_type",
            "share_id",
            "notification_type",
            unique=True,
        ),
        Index("ix_notifications_recipient_created", "recipient_id", desc("created_at")),
        Index(
            "ix_notifications_recipient_unread",
            "recipient_id",
            "is_read",
            desc("created_at"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    recipient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    sender_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("documents.id", ondelete="RESTRICT"),
        nullable=False,
    )
    share_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("document_shares.id", ondelete="RESTRICT"),
        nullable=False,
    )
    notification_type: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default="document_shared",
        server_default=text("'document_shared'"),
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    is_read: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )
    read_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    recipient: Mapped["User"] = relationship(foreign_keys=[recipient_id])
    sender: Mapped["User"] = relationship(foreign_keys=[sender_id])
    document: Mapped["Document"] = relationship()
    share: Mapped["DocumentShare"] = relationship()
