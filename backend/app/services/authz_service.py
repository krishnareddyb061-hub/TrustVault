"""Centralized backend authorization service enforcing per-request document access control."""

import uuid
from datetime import datetime, timezone
from typing import Literal

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import AuthorizationError, NotFoundError
from app.models.document import Document
from app.models.document_share import DocumentShare
from app.models.user import User
from app.repositories.document_repository import DocumentRepository

DocumentAction = Literal["metadata", "view", "download"]


class AuthorizationService:
    """Authoritative backend policy engine for document ownership, shares, and admin access."""

    @staticmethod
    def resolve_effective_permissions(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
    ) -> tuple[Document, str, bool, bool, bool, bool]:
        """Resolve document and effective (can_view, can_download, can_print, can_copy) flags."""
        db.expire_all()

        doc = DocumentRepository.get_active_by_id(db, document_id)
        if doc is None:
            raise NotFoundError("Document not found.")

        if not actor.is_active:
            raise AuthorizationError("User account is inactive.")

        if doc.owner_id == actor.id:
            return doc, "owner", True, True, True, True

        now = datetime.now(timezone.utc)
        share = db.execute(
            select(DocumentShare)
            .where(
                DocumentShare.document_id == doc.id,
                DocumentShare.recipient_id == actor.id,
                DocumentShare.is_active.is_(True),
                DocumentShare.revoked_at.is_(None),
                or_(
                    DocumentShare.expires_at.is_(None),
                    DocumentShare.expires_at > now,
                ),
            )
            .with_for_update(of=DocumentShare, read=True)
        ).scalar_one_or_none()

        if share is not None:
            return (
                doc,
                share.permission,
                share.can_view,
                share.can_download,
                share.can_print,
                share.can_copy,
            )

        if actor.role == "admin" and get_settings().allow_admin_document_access:
            return doc, "admin", True, True, True, True

        raise AuthorizationError("You do not have permission to access this document.")

    @staticmethod
    def resolve_document_access(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
    ) -> tuple[Document, str]:
        """Resolve current access level from PostgreSQL (never trusts cached/token claims)."""
        doc, access_level, _, _, _, _ = AuthorizationService.resolve_effective_permissions(
            db,
            actor=actor,
            document_id=document_id,
        )
        return doc, access_level

    @staticmethod
    def authorize_document_action(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
        action: DocumentAction,
    ) -> tuple[Document, str]:
        """Enforce action-level permission independently for view and download."""
        (
            doc,
            access_level,
            can_view,
            can_download,
            _can_print,
            _can_copy,
        ) = AuthorizationService.resolve_effective_permissions(
            db,
            actor=actor,
            document_id=document_id,
        )

        if action == "view" and not can_view:
            raise AuthorizationError(
                "Your share permission does not permit viewing this document."
            )

        if action == "download" and not can_download:
            raise AuthorizationError(
                "View-only share permission does not permit downloading this document."
            )

        return doc, access_level

    @staticmethod
    def require_owner_or_admin(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
    ) -> Document:
        """Verify actor is the document owner or an authorized admin; never trusts client owner_id."""
        db.expire_all()
        doc = DocumentRepository.get_active_by_id(db, document_id)
        if doc is None:
            raise NotFoundError("Document not found.")

        if not actor.is_active or (doc.owner_id != actor.id and actor.role != "admin"):
            raise AuthorizationError(
                "Only the document owner or an authorized admin can manage sharing."
            )
        return doc
