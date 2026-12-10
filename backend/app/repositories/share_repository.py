"""Repository for document share persistence and active access queries."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, joinedload

from app.models.document import Document
from app.models.document_share import DocumentShare


class ShareRepository:
    """Encapsulates SQLAlchemy queries for DocumentShare records."""

    @staticmethod
    def get_active_share(
        db: Session,
        *,
        document_id: uuid.UUID,
        recipient_id: uuid.UUID,
    ) -> DocumentShare | None:
        return db.execute(
            select(DocumentShare).where(
                DocumentShare.document_id == document_id,
                DocumentShare.recipient_id == recipient_id,
                DocumentShare.is_active.is_(True),
                DocumentShare.revoked_at.is_(None),
            )
        ).scalar_one_or_none()

    @staticmethod
    def get_by_id_and_document(
        db: Session,
        *,
        share_id: uuid.UUID,
        document_id: uuid.UUID,
    ) -> DocumentShare | None:
        return db.execute(
            select(DocumentShare)
            .options(joinedload(DocumentShare.recipient))
            .where(
                DocumentShare.id == share_id,
                DocumentShare.document_id == document_id,
            )
        ).scalar_one_or_none()

    @staticmethod
    def list_active_for_document(
        db: Session,
        *,
        document_id: uuid.UUID,
    ) -> list[DocumentShare]:
        now = datetime.now(timezone.utc)
        return list(
            db.execute(
                select(DocumentShare)
                .options(joinedload(DocumentShare.recipient))
                .where(
                    DocumentShare.document_id == document_id,
                    DocumentShare.is_active.is_(True),
                    DocumentShare.revoked_at.is_(None),
                    or_(
                        DocumentShare.expires_at.is_(None),
                        DocumentShare.expires_at > now,
                    ),
                )
                .order_by(DocumentShare.created_at.desc())
            )
            .scalars()
            .all()
        )

    @staticmethod
    def list_shared_with_user(
        db: Session,
        *,
        recipient_id: uuid.UUID,
        include_inactive: bool = False,
    ) -> list[DocumentShare]:
        now = datetime.now(timezone.utc)
        filters = [
            DocumentShare.recipient_id == recipient_id,
            Document.deleted_at.is_(None),
        ]
        if not include_inactive:
            filters.extend(
                [
                    DocumentShare.is_active.is_(True),
                    DocumentShare.revoked_at.is_(None),
                    or_(
                        DocumentShare.expires_at.is_(None),
                        DocumentShare.expires_at > now,
                    ),
                ]
            )
        return list(
            db.execute(
                select(DocumentShare)
                .join(Document, Document.id == DocumentShare.document_id)
                .options(
                    joinedload(DocumentShare.document),
                    joinedload(DocumentShare.owner),
                )
                .where(*filters)
                .order_by(DocumentShare.created_at.desc())
            )
            .scalars()
            .all()
        )

    @staticmethod
    def create(
        db: Session,
        *,
        document_id: uuid.UUID,
        owner_id: uuid.UUID,
        recipient_id: uuid.UUID,
        permission: str,
        can_view: bool = True,
        can_download: bool = False,
        can_print: bool = False,
        can_copy: bool = False,
        expires_at: datetime | None = None,
    ) -> DocumentShare:
        share = DocumentShare(
            document_id=document_id,
            owner_id=owner_id,
            recipient_id=recipient_id,
            permission=permission,
            can_view=can_view,
            can_download=can_download,
            can_print=can_print,
            can_copy=can_copy,
            is_active=True,
            expires_at=expires_at,
        )
        db.add(share)
        db.flush()
        return share
