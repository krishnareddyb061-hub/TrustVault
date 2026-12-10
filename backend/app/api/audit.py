"""Read-only audit trail and hash-chain verification endpoints (no mutation routes)."""

import uuid

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user, get_user_agent
from app.core.database import get_db
from app.core.logging import request_id_ctx
from app.models.audit_log import AuditLog
from app.models.user import User
from app.schemas.audit import (
    AdminSummaryResponse,
    AuditAnchorResponse,
    AuditChainVerifyResponse,
    AuditFeedResponse,
    AuditLogEntryResponse,
    DocumentAuditListResponse,
)
from app.services.audit_service import AuditService

router = APIRouter(prefix="/api/audit", tags=["Audit"])


def _to_audit_entry(row: AuditLog) -> AuditLogEntryResponse:
    return AuditLogEntryResponse(
        id=row.id,
        sequence_number=row.sequence_number,
        actor_id=row.actor_id,
        actor_email=row.actor.email if row.actor is not None else None,
        action=row.action,
        document_id=row.document_id,
        document_filename=row.document.original_filename if row.document is not None else None,
        resource_type=row.resource_type,
        resource_id=row.resource_id,
        outcome=row.outcome,
        ip_address=row.ip_address,
        request_id=row.request_id,
        timestamp=row.timestamp,
        metadata=row.event_metadata,
        previous_hash=row.previous_hash,
        entry_hash=row.entry_hash,
    )


def _to_verify_response(result, anchor) -> AuditChainVerifyResponse:
    return AuditChainVerifyResponse(
        valid=result.valid,
        checked_count=result.checked_count,
        first_broken_sequence=result.first_broken_sequence,
        reason=result.reason,
        latest_anchor=(
            AuditAnchorResponse(
                sequence_number=anchor.sequence_number,
                entry_hash=anchor.entry_hash,
                timestamp=anchor.timestamp,
            )
            if anchor is not None
            else None
        ),
    )


@router.get("/me", response_model=AuditFeedResponse)
def get_my_audit_logs(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuditFeedResponse:
    """Return paginated audit events for the authenticated user and their owned documents."""
    rows, total = AuditService.list_user_audit_logs(
        db,
        actor=current_user,
        limit=limit,
        offset=offset,
    )
    return AuditFeedResponse(
        items=[_to_audit_entry(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/recent", response_model=AuditFeedResponse)
def get_recent_audit_logs(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuditFeedResponse:
    """Return global recent audit events (admin only)."""
    rows, total = AuditService.list_recent_audit_logs(
        db,
        actor=current_user,
        limit=limit,
        offset=offset,
    )
    return AuditFeedResponse(
        items=[_to_audit_entry(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/admin/summary", response_model=AdminSummaryResponse)
def get_admin_summary(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AdminSummaryResponse:
    """Return system-wide metrics and hash-chain verification status (admin only)."""
    (
        total_users,
        active_users,
        total_documents,
        active_shares,
        total_audit_events,
        verification,
        anchor,
    ) = AuditService.get_admin_summary(db, actor=current_user)
    return AdminSummaryResponse(
        total_users=total_users,
        active_users=active_users,
        total_documents=total_documents,
        active_shares=active_shares,
        total_audit_events=total_audit_events,
        chain_verification=_to_verify_response(verification, anchor),
    )


@router.get("/documents/{document_id}", response_model=DocumentAuditListResponse)
def get_document_audit_logs(
    document_id: uuid.UUID,
    request: Request,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentAuditListResponse:
    """Return paginated audit events for a document (owner or admin only)."""
    rows, total = AuditService.list_document_audit_logs(
        db,
        actor=current_user,
        document_id=document_id,
        limit=limit,
        offset=offset,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return DocumentAuditListResponse(
        document_id=document_id,
        items=[_to_audit_entry(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/verify", response_model=AuditChainVerifyResponse)
def verify_audit_chain(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuditChainVerifyResponse:
    """Verify full audit hash-chain integrity and return latest anchor checkpoint (admin only)."""
    result, anchor = AuditService.verify_audit_chain(db, actor=current_user)
    return _to_verify_response(result, anchor)
