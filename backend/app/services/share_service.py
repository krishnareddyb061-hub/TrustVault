"""Document sharing and permission lifecycle service."""

import uuid
from datetime import datetime, timezone

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import (
    AuthorizationError,
    BadRequestError,
    ConflictError,
    NotFoundError,
)
from app.core.logging import get_logger
from app.models.document_share import DocumentShare
from app.models.user import User
from app.repositories.share_repository import ShareRepository
from app.repositories.user_repository import UserRepository
from app.schemas.share import CreateShareRequest, UpdateShareRequest
from app.services.audit_chain import AuditChainService
from app.services.authz_service import AuthorizationService
from app.services.notification_service import NotificationService

logger = get_logger("trustvault.shares")


class ShareService:
    """Enforces owner/admin sharing rules, atomic DB transactions, and 1:1 audit logging."""

    @staticmethod
    def create_share(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
        payload: CreateShareRequest,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> tuple[DocumentShare, User]:
        """Grant view or download access to an existing registered user."""
        try:
            doc = AuthorizationService.require_owner_or_admin(
                db,
                actor=actor,
                document_id=document_id,
            )
        except AuthorizationError:
            AuditChainService.append_event(
                db,
                action="DOCUMENT_SHARED",
                resource_type="share",
                document_id=document_id,
                actor_id=actor.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise

        recipient = (
            UserRepository.get_by_id(db, payload.recipient_id)
            if payload.recipient_id is not None
            else UserRepository.get_by_email(db, payload.recipient_email or "")
        )
        if recipient is None or not recipient.is_active:
            raise NotFoundError("Target user not found.")

        if recipient.id == doc.owner_id:
            raise BadRequestError("Document owner cannot share a document with themselves.")

        existing = ShareRepository.get_active_share(
            db,
            document_id=doc.id,
            recipient_id=recipient.id,
        )
        now = datetime.now(timezone.utc)
        if existing is not None:
            exp = (
                existing.expires_at.replace(tzinfo=timezone.utc)
                if existing.expires_at is not None and existing.expires_at.tzinfo is None
                else existing.expires_at
            )
            if exp is not None and exp <= now:
                # Auto-retire expired share so owner can cleanly issue a fresh share.
                existing.is_active = False
                existing.revoked_at = now
                db.flush()
            else:
                raise ConflictError("An active share already exists for this recipient.")

        try:
            share = ShareRepository.create(
                db,
                document_id=doc.id,
                owner_id=doc.owner_id,
                recipient_id=recipient.id,
                permission=payload.permission or "view",
                can_view=bool(payload.can_view),
                can_download=bool(payload.can_download),
                can_print=payload.can_print,
                can_copy=payload.can_copy,
                expires_at=payload.expires_at,
            )
            AuditChainService.append_event(
                db,
                action="DOCUMENT_SHARED",
                resource_type="share",
                resource_id=share.id,
                document_id=doc.id,
                actor_id=actor.id,
                outcome="SUCCESS",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={
                    "recipient_id": str(recipient.id),
                    "permission": payload.permission,
                },
                commit=False,
            )
            notif = NotificationService.build_document_shared_notification(
                db,
                sender=actor,
                recipient=recipient,
                document=doc,
                share=share,
            )
            db.commit()
            db.refresh(share)
            if notif is not None:
                NotificationService.publish_share_notification(db, notif.id)
            logger.info(
                "Document shared",
                extra={
                    "extra_fields": {
                        "document_id": str(doc.id),
                        "share_id": str(share.id),
                        "actor_id": str(actor.id),
                    }
                },
            )
            return share, recipient
        except IntegrityError as exc:
            db.rollback()
            raise ConflictError("An active share already exists for this recipient.") from exc

    @staticmethod
    def list_document_shares(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> list[DocumentShare]:
        """List active shares for a document (owner or admin only)."""
        try:
            doc = AuthorizationService.require_owner_or_admin(
                db,
                actor=actor,
                document_id=document_id,
            )
        except AuthorizationError:
            AuditChainService.append_event(
                db,
                action="SHARE_LIST",
                resource_type="share",
                document_id=document_id,
                actor_id=actor.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise

        return ShareRepository.list_active_for_document(db, document_id=doc.id)

    @staticmethod
    def update_share_permission(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
        share_id: uuid.UUID,
        payload: UpdateShareRequest,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> DocumentShare:
        """Update an active share's permission inside an atomic transaction."""
        try:
            doc = AuthorizationService.require_owner_or_admin(
                db,
                actor=actor,
                document_id=document_id,
            )
        except AuthorizationError:
            AuditChainService.append_event(
                db,
                action="PERMISSION_CHANGED",
                resource_type="share",
                resource_id=share_id,
                document_id=document_id,
                actor_id=actor.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise

        # Security: scope lookup by BOTH share_id and document_id to defeat cross-document IDOR.
        share = ShareRepository.get_by_id_and_document(
            db,
            share_id=share_id,
            document_id=doc.id,
        )
        if share is None:
            raise NotFoundError("Share not found for this document.")
        if not share.is_active or share.revoked_at is not None:
            raise BadRequestError("Revoked shares cannot be modified or reused.")
        if share.expires_at is not None:
            exp = (
                share.expires_at.replace(tzinfo=timezone.utc)
                if share.expires_at.tzinfo is None
                else share.expires_at
            )
            if exp <= datetime.now(timezone.utc):
                raise BadRequestError("Expired shares cannot be modified; create a new share.")

        old_permission = share.permission
        if payload.permission is not None:
            share.permission = payload.permission
        if payload.can_view is not None:
            share.can_view = payload.can_view
        if payload.can_download is not None:
            share.can_download = payload.can_download
        if payload.can_print is not None:
            share.can_print = payload.can_print
        if payload.can_copy is not None:
            share.can_copy = payload.can_copy
        db.flush()

        AuditChainService.append_event(
            db,
            action="PERMISSION_CHANGED",
            resource_type="share",
            resource_id=share.id,
            document_id=doc.id,
            actor_id=actor.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={
                "recipient_id": str(share.recipient_id),
                "old_permission": old_permission,
                "new_permission": payload.permission,
            },
            commit=False,
        )
        db.commit()
        db.refresh(share)
        return share

    @staticmethod
    def revoke_share(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
        share_id: uuid.UUID,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> None:
        """Immediately revoke an active share inside an atomic transaction."""
        try:
            doc = AuthorizationService.require_owner_or_admin(
                db,
                actor=actor,
                document_id=document_id,
            )
        except AuthorizationError:
            AuditChainService.append_event(
                db,
                action="ACCESS_REVOKED",
                resource_type="share",
                resource_id=share_id,
                document_id=document_id,
                actor_id=actor.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise

        share = ShareRepository.get_by_id_and_document(
            db,
            share_id=share_id,
            document_id=doc.id,
        )
        if share is None:
            raise NotFoundError("Share not found for this document.")
        if not share.is_active or share.revoked_at is not None:
            raise BadRequestError("Share has already been revoked.")

        share.is_active = False
        share.revoked_at = datetime.now(timezone.utc)
        db.flush()

        AuditChainService.append_event(
            db,
            action="ACCESS_REVOKED",
            resource_type="share",
            resource_id=share.id,
            document_id=doc.id,
            actor_id=actor.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={"recipient_id": str(share.recipient_id)},
            commit=False,
        )
        db.commit()

    @staticmethod
    def list_shared_with_me(
        db: Session,
        *,
        actor: User,
        include_inactive: bool = False,
    ) -> list[DocumentShare]:
        """Return documents shared with actor (active-only by default, or full share history)."""
        return ShareRepository.list_shared_with_user(
            db,
            recipient_id=actor.id,
            include_inactive=include_inactive,
        )
