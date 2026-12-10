"""Document management service orchestrating validation, private R2 storage, streaming, and deletion."""

import uuid
from collections.abc import Iterator
from datetime import datetime, timezone
from typing import Literal

from sqlalchemy import update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.exceptions import AuthorizationError, StorageError
from app.core.logging import get_logger
from app.models.document import Document
from app.models.document_share import DocumentShare
from app.models.user import User
from app.repositories.document_repository import DocumentRepository
from app.services.audit_chain import AuditChainService
from app.services.authz_service import AuthorizationService
from app.storage.r2_client import StorageBackend
from app.utils.file_validation import validate_and_inspect_upload

logger = get_logger("trustvault.documents")


def _sanitize_title(raw_title: str | None, fallback_filename: str) -> str:
    if not raw_title:
        return fallback_filename
    cleaned = "".join(ch for ch in raw_title if ord(ch) >= 32 and ord(ch) != 127).strip()
    return (cleaned or fallback_filename)[:255]


class DocumentService:
    """Coordinates document upload, streaming, deletion, and 1:1 audit recording."""

    @staticmethod
    def upload_document(
        db: Session,
        storage: StorageBackend,
        *,
        actor: User,
        raw_filename: str | None,
        declared_content_type: str | None,
        content: bytes,
        title: str | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
        idempotency_key: str | None = None,
    ) -> Document:
        """Validate upload, store privately in R2 under UUID key, and commit metadata."""
        validated = validate_and_inspect_upload(
            raw_filename=raw_filename,
            declared_content_type=declared_content_type,
            content=content,
        )

        document_id = uuid.uuid4()
        # Security: opaque UUID-derived key prevents path traversal and cross-user overwrites.
        storage_key = f"documents/{actor.id}/{document_id}"
        safe_title = _sanitize_title(title, validated.sanitized_filename)

        try:
            storage.put_object(
                storage_key=storage_key,
                content=validated.content,
                content_type=validated.mime_type,
            )
        except StorageError:
            AuditChainService.append_event(
                db,
                action="DOCUMENT_UPLOADED",
                resource_type="document",
                actor_id=actor.id,
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "storage_put_failed"},
                commit=True,
            )
            raise

        try:
            doc = DocumentRepository.create(
                db,
                document_id=document_id,
                owner_id=actor.id,
                title=safe_title,
                original_filename=validated.sanitized_filename,
                storage_bucket=storage.bucket_name,
                storage_key=storage_key,
                mime_type=validated.mime_type,
                file_size=validated.file_size,
                checksum_sha256=validated.checksum_sha256,
            )
            AuditChainService.append_event(
                db,
                action="DOCUMENT_UPLOADED",
                resource_type="document",
                resource_id=doc.id,
                document_id=doc.id,
                actor_id=actor.id,
                outcome="SUCCESS",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                idempotency_key=idempotency_key,
                metadata={
                    "mime_type": validated.mime_type,
                    "file_size": validated.file_size,
                },
                commit=False,
            )
            db.commit()
            db.refresh(doc)
            logger.info(
                "Document uploaded",
                extra={"extra_fields": {"document_id": str(doc.id), "owner_id": str(actor.id)}},
            )
            return doc
        except SQLAlchemyError as exc:
            db.rollback()
            # Compensating cleanup so failed DB commits do not leave orphaned objects in R2.
            try:
                storage.delete_object(storage_key=storage_key)
            except StorageError:
                logger.error(
                    "Compensating R2 delete failed after DB error",
                    extra={"extra_fields": {"document_id": str(document_id)}},
                )
            raise StorageError("Failed to record document metadata.") from exc

    @staticmethod
    def list_owned_documents(db: Session, *, actor: User) -> list[Document]:
        """Return active documents owned exclusively by the authenticated user."""
        return DocumentRepository.list_owned_active(db, actor.id)

    @staticmethod
    def list_owned_documents_with_share_counts(
        db: Session,
        *,
        actor: User,
    ) -> list[tuple[Document, int]]:
        """Return active owned documents paired with active share counts."""
        return DocumentRepository.list_owned_active_with_share_counts(db, actor.id)

    @staticmethod
    def get_document_metadata(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> tuple[Document, str]:
        """Return document metadata after enforcing backend ownership/share/admin authorization."""
        try:
            doc, access_level = AuthorizationService.authorize_document_action(
                db,
                actor=actor,
                document_id=document_id,
                action="metadata",
            )
        except AuthorizationError:
            AuditChainService.append_event(
                db,
                action="DOCUMENT_VIEW_METADATA",
                resource_type="document",
                resource_id=document_id,
                document_id=document_id,
                actor_id=actor.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise

        AuditChainService.append_event(
            db,
            action="DOCUMENT_VIEW_METADATA",
            resource_type="document",
            resource_id=doc.id,
            document_id=doc.id,
            actor_id=actor.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={
                "access_level": access_level,
                "admin_access": access_level == "admin",
            },
            commit=True,
        )
        return doc, access_level

    @staticmethod
    def open_authorized_document_stream(
        db: Session,
        storage: StorageBackend,
        *,
        actor: User,
        document_id: uuid.UUID,
        mode: Literal["view", "download"],
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> tuple[Document, str, Iterator[bytes]]:
        """Authorize the request immediately before opening a private R2 byte stream."""
        audit_action = "DOCUMENT_VIEWED" if mode == "view" else "DOCUMENT_DOWNLOADED"
        disposition = "inline" if mode == "view" else "attachment"

        try:
            # Re-verify current PostgreSQL ownership/share permission right before streaming.
            doc, access_level = AuthorizationService.authorize_document_action(
                db,
                actor=actor,
                document_id=document_id,
                action=mode,
            )
        except AuthorizationError:
            AuditChainService.append_event(
                db,
                action=audit_action,
                resource_type="document",
                resource_id=document_id,
                document_id=document_id,
                actor_id=actor.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise

        try:
            stream = storage.open_stream(storage_key=doc.storage_key)
        except StorageError:
            AuditChainService.append_event(
                db,
                action=audit_action,
                resource_type="document",
                resource_id=doc.id,
                document_id=doc.id,
                actor_id=actor.id,
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "storage_stream_failed"},
                commit=True,
            )
            raise

        AuditChainService.append_event(
            db,
            action=audit_action,
            resource_type="document",
            resource_id=doc.id,
            document_id=doc.id,
            actor_id=actor.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={
                "access_level": access_level,
                "admin_access": access_level == "admin",
                "disposition": disposition,
            },
            commit=True,
        )
        return doc, access_level, stream

    @staticmethod
    def delete_document(
        db: Session,
        storage: StorageBackend,
        *,
        actor: User,
        document_id: uuid.UUID,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> None:
        """Soft-delete document metadata, revoke shares, delete private R2 object, and audit."""
        try:
            doc = AuthorizationService.require_owner_or_admin(
                db,
                actor=actor,
                document_id=document_id,
            )
        except AuthorizationError:
            AuditChainService.append_event(
                db,
                action="DOCUMENT_DELETED",
                resource_type="document",
                resource_id=document_id,
                document_id=document_id,
                actor_id=actor.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise

        now = datetime.now(timezone.utc)
        try:
            storage.delete_object(storage_key=doc.storage_key)
        except StorageError:
            AuditChainService.append_event(
                db,
                action="DOCUMENT_DELETED",
                resource_type="document",
                resource_id=doc.id,
                document_id=doc.id,
                actor_id=actor.id,
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "storage_delete_failed"},
                commit=True,
            )
            raise

        doc.deleted_at = now
        db.execute(
            update(DocumentShare)
            .where(
                DocumentShare.document_id == doc.id,
                DocumentShare.is_active.is_(True),
            )
            .values(is_active=False, revoked_at=now)
        )
        AuditChainService.append_event(
            db,
            action="DOCUMENT_DELETED",
            resource_type="document",
            resource_id=doc.id,
            document_id=doc.id,
            actor_id=actor.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={"admin_access": doc.owner_id != actor.id and actor.role == "admin"},
            commit=False,
        )
        db.commit()
