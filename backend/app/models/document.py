"""Document metadata ORM model backed by private Cloudflare R2 storage."""

import re
import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.audit_log import AuditLog
    from app.models.document_share import DocumentShare
    from app.models.user import User

_SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")


class Document(Base):
    """Document metadata record pointing to an opaque private R2 object key."""

    __tablename__ = "documents"
    __table_args__ = (
        CheckConstraint("file_size > 0", name="ck_documents_file_size_positive"),
        # Security: enforce canonical 64-char lowercase SHA-256 hex digest at DB level.
        CheckConstraint(
            "checksum_sha256 ~ '^[0-9a-f]{64}$'",
            name="ck_documents_checksum_sha256_hex",
        ),
        Index("ix_documents_owner_active", "owner_id", "deleted_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    # Security: RESTRICT prevents deleting users who own documents.
    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_bucket: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
        default="trustvault-private",
        server_default=text("'trustvault-private'"),
    )
    # Security: opaque UUID-derived R2 key, never constructed from user filenames.
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False, unique=True)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False)
    file_size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    checksum_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    owner: Mapped["User"] = relationship(back_populates="owned_documents")
    shares: Mapped[list["DocumentShare"]] = relationship(
        back_populates="document",
        passive_deletes=True,
    )
    audit_logs: Mapped[list["AuditLog"]] = relationship(
        back_populates="document",
        passive_deletes=True,
    )

    @validates("checksum_sha256")
    def _validate_checksum_sha256(self, _key: str, value: str) -> str:
        """Normalize and validate SHA-256 hex checksums before DB flush."""
        normalized = value.strip().lower()
        if not _SHA256_HEX_RE.match(normalized):
            raise ValueError(
                "checksum_sha256 must be a 64-character lowercase hexadecimal string."
            )
        return normalized
