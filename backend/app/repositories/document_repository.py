"""Repository for Document metadata persistence and ownership queries."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.models.document import Document
from app.models.document_share import DocumentShare


class DocumentRepository:
    """Encapsulates SQLAlchemy queries for Document records."""

    @staticmethod
    def get_active_by_id(db: Session, document_id: uuid.UUID) -> Document | None:
        return db.execute(
            select(Document).where(
                Document.id == document_id,
                Document.deleted_at.is_(None),
            )
        ).scalar_one_or_none()

    @staticmethod
    def list_owned_active(db: Session, owner_id: uuid.UUID) -> list[Document]:
        return list(
            db.execute(
                select(Document)
                .where(
                    Document.owner_id == owner_id,
                    Document.deleted_at.is_(None),
                )
                .order_by(Document.created_at.desc())
            )
            .scalars()
            .all()
        )

    @staticmethod
    def list_owned_active_with_share_counts(
        db: Session,
        owner_id: uuid.UUID,
    ) -> list[tuple[Document, int]]:
        now = datetime.now(timezone.utc)
        rows = db.execute(
            select(Document, func.count(DocumentShare.id))
            .outerjoin(
                DocumentShare,
                and_(
                    DocumentShare.document_id == Document.id,
                    DocumentShare.is_active.is_(True),
                    DocumentShare.revoked_at.is_(None),
                    or_(
                        DocumentShare.expires_at.is_(None),
                        DocumentShare.expires_at > now,
                    ),
                ),
            )
            .where(
                Document.owner_id == owner_id,
                Document.deleted_at.is_(None),
            )
            .group_by(Document.id)
            .order_by(Document.created_at.desc())
        ).all()
        return [(doc, int(count)) for doc, count in rows]

    @staticmethod
    def create(
        db: Session,
        *,
        document_id: uuid.UUID,
        owner_id: uuid.UUID,
        title: str | None,
        original_filename: str,
        storage_bucket: str,
        storage_key: str,
        mime_type: str,
        file_size: int,
        checksum_sha256: str,
    ) -> Document:
        doc = Document(
            id=document_id,
            owner_id=owner_id,
            title=title,
            original_filename=original_filename,
            storage_bucket=storage_bucket,
            storage_key=storage_key,
            mime_type=mime_type,
            file_size=file_size,
            checksum_sha256=checksum_sha256,
        )
        db.add(doc)
        db.flush()
        return doc
