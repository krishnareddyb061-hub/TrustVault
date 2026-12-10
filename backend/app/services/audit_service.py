"""Read-only audit query and chain-verification service."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.exceptions import AuthorizationError, NotFoundError
from app.models.audit_log import AuditLog
from app.models.document import Document
from app.models.document_share import DocumentShare
from app.models.user import User
from app.services.audit_chain import (
    AuditChainAnchor,
    AuditChainService,
    AuditChainVerificationResult,
)


class AuditService:
    """Enforces authorization on reading document/user/admin audit trails and chain verification."""

    @staticmethod
    def list_document_audit_logs(
        db: Session,
        *,
        actor: User,
        document_id: uuid.UUID,
        limit: int = 50,
        offset: int = 0,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> tuple[list[AuditLog], int]:
        """Return audit logs for a document (owner or admin only, including soft-deleted docs)."""
        doc = db.get(Document, document_id)
        if doc is None:
            raise NotFoundError("Document not found.")

        if not actor.is_active or (doc.owner_id != actor.id and actor.role != "admin"):
            AuditChainService.append_event(
                db,
                action="AUDIT_LOG_READ",
                resource_type="audit_log",
                resource_id=doc.id,
                document_id=doc.id,
                actor_id=actor.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise AuthorizationError(
                "Only the document owner or an authorized admin can view document audit logs."
            )

        total = int(
            db.execute(
                select(func.count(AuditLog.id)).where(AuditLog.document_id == doc.id)
            ).scalar_one()
        )
        rows = list(
            db.execute(
                select(AuditLog)
                .options(joinedload(AuditLog.actor), joinedload(AuditLog.document))
                .where(AuditLog.document_id == doc.id)
                .order_by(AuditLog.sequence_number.desc())
                .limit(limit)
                .offset(offset)
            )
            .scalars()
            .all()
        )
        return rows, total

    @staticmethod
    def list_user_audit_logs(
        db: Session,
        *,
        actor: User,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[AuditLog], int]:
        """Return audit logs for actions performed by the authenticated user or on their docs."""
        owned_doc_ids = select(Document.id).where(Document.owner_id == actor.id)
        scope = or_(
            AuditLog.actor_id == actor.id,
            AuditLog.document_id.in_(owned_doc_ids),
        )
        total = int(db.execute(select(func.count(AuditLog.id)).where(scope)).scalar_one())
        rows = list(
            db.execute(
                select(AuditLog)
                .options(joinedload(AuditLog.actor), joinedload(AuditLog.document))
                .where(scope)
                .order_by(AuditLog.sequence_number.desc())
                .limit(limit)
                .offset(offset)
            )
            .scalars()
            .all()
        )
        return rows, total

    @staticmethod
    def list_recent_audit_logs(
        db: Session,
        *,
        actor: User,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[AuditLog], int]:
        """Return global audit logs (admin role required)."""
        if not actor.is_active or actor.role != "admin":
            raise AuthorizationError("Admin role is required to view global audit logs.")

        total = int(db.execute(select(func.count(AuditLog.id))).scalar_one())
        rows = list(
            db.execute(
                select(AuditLog)
                .options(joinedload(AuditLog.actor), joinedload(AuditLog.document))
                .order_by(AuditLog.sequence_number.desc())
                .limit(limit)
                .offset(offset)
            )
            .scalars()
            .all()
        )
        return rows, total

    @staticmethod
    def verify_audit_chain(
        db: Session,
        *,
        actor: User,
    ) -> tuple[AuditChainVerificationResult, AuditChainAnchor | None]:
        """Verify global audit hash-chain integrity (admin role required)."""
        if not actor.is_active or actor.role != "admin":
            raise AuthorizationError("Admin role is required to verify the global audit chain.")

        result = AuditChainService.verify_chain(db)
        anchor = AuditChainService.get_latest_anchor(db)
        return result, anchor

    @staticmethod
    def get_admin_summary(
        db: Session,
        *,
        actor: User,
    ) -> tuple[int, int, int, int, int, AuditChainVerificationResult, AuditChainAnchor | None]:
        """Return system-wide entity counts and audit chain status (admin role required)."""
        if not actor.is_active or actor.role != "admin":
            raise AuthorizationError("Admin role is required to view the admin summary.")

        now = datetime.now(timezone.utc)
        total_users = int(db.execute(select(func.count(User.id))).scalar_one())
        active_users = int(
            db.execute(select(func.count(User.id)).where(User.is_active.is_(True))).scalar_one()
        )
        total_documents = int(
            db.execute(
                select(func.count(Document.id)).where(Document.deleted_at.is_(None))
            ).scalar_one()
        )
        active_shares = int(
            db.execute(
                select(func.count(DocumentShare.id)).where(
                    DocumentShare.is_active.is_(True),
                    DocumentShare.revoked_at.is_(None),
                    or_(
                        DocumentShare.expires_at.is_(None),
                        DocumentShare.expires_at > now,
                    ),
                )
            ).scalar_one()
        )
        total_audit_events = int(db.execute(select(func.count(AuditLog.id))).scalar_one())
        verification = AuditChainService.verify_chain(db)
        anchor = AuditChainService.get_latest_anchor(db)
        return (
            total_users,
            active_users,
            total_documents,
            active_shares,
            total_audit_events,
            verification,
            anchor,
        )
