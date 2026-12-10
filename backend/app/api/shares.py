"""Document sharing and permission management API endpoints."""

import uuid

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import (
    get_client_ip,
    get_current_user,
    get_user_agent,
    require_csrf,
)
from app.core.database import get_db
from app.core.logging import request_id_ctx
from app.models.document_share import DocumentShare
from app.models.user import User
from app.repositories.notification_repository import NotificationRepository
from app.schemas.share import (
    CreateShareRequest,
    DocumentShareResponse,
    DocumentSharesListResponse,
    SharedWithMeItemResponse,
    SharedWithMeListResponse,
    ShareRecipientInfo,
    UpdateShareRequest,
)
from app.services.notification_service import compute_share_status
from app.services.share_service import ShareService

router = APIRouter(prefix="/api/documents", tags=["Document Sharing"])
shared_alias_router = APIRouter(prefix="/api", tags=["Document Sharing"])


def _to_share_response(share: DocumentShare, recipient: User) -> DocumentShareResponse:
    return DocumentShareResponse(
        id=share.id,
        document_id=share.document_id,
        owner_id=share.owner_id,
        recipient=ShareRecipientInfo.model_validate(recipient),
        permission=share.permission,  # type: ignore[arg-type]
        can_view=share.can_view,
        can_download=share.can_download,
        can_print=share.can_print,
        can_copy=share.can_copy,
        is_active=share.is_active,
        expires_at=share.expires_at,
        created_at=share.created_at,
        revoked_at=share.revoked_at,
    )


@shared_alias_router.get("/shared-with-me", response_model=SharedWithMeListResponse)
@router.get("/shared-with-me", response_model=SharedWithMeListResponse)
def list_shared_with_me(
    include_inactive: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SharedWithMeListResponse:
    """List documents shared with the authenticated user (with unread & share-status flags)."""
    shares = ShareService.list_shared_with_me(
        db,
        actor=current_user,
        include_inactive=include_inactive,
    )
    notif_map = NotificationRepository.get_unread_share_map(
        db,
        recipient_id=current_user.id,
        share_ids=[share.id for share in shares],
    )
    items = []
    for share in shares:
        computed = compute_share_status(share, share.document)
        status_label = computed if computed in ("active", "expired", "revoked") else "revoked"
        notif = notif_map.get(share.id)
        items.append(
            SharedWithMeItemResponse(
                share_id=share.id,
                document_id=share.document_id,
                owner_id=share.owner_id,
                owner_name=share.owner.name,
                owner_email=share.owner.email,
                title=share.document.title,
                original_filename=share.document.original_filename,
                mime_type=share.document.mime_type,
                file_size=share.document.file_size,
                checksum_sha256=share.document.checksum_sha256,
                permission=share.permission,  # type: ignore[arg-type]
                can_view=share.can_view,
                can_download=share.can_download,
                can_print=share.can_print,
                can_copy=share.can_copy,
                status=status_label,  # type: ignore[arg-type]
                is_unread=bool(notif and not notif.is_read),
                notification_id=notif.id if notif is not None else None,
                shared_at=share.created_at,
                expires_at=share.expires_at,
            )
        )
    return SharedWithMeListResponse(items=items, total=len(items))


@router.post(
    "/{document_id}/share",
    response_model=DocumentShareResponse,
    status_code=status.HTTP_201_CREATED,
)
def share_document(
    document_id: uuid.UUID,
    payload: CreateShareRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> DocumentShareResponse:
    """Grant view or download access to an existing registered user (owner/admin only)."""
    share, recipient = ShareService.create_share(
        db,
        actor=current_user,
        document_id=document_id,
        payload=payload,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return _to_share_response(share, recipient)


@router.get("/{document_id}/shares", response_model=DocumentSharesListResponse)
def list_document_shares(
    document_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentSharesListResponse:
    """List users currently holding active shares on a document (owner/admin only)."""
    shares = ShareService.list_document_shares(
        db,
        actor=current_user,
        document_id=document_id,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    items = [_to_share_response(share, share.recipient) for share in shares]
    return DocumentSharesListResponse(items=items, total=len(items))


@router.patch(
    "/{document_id}/shares/{share_id}",
    response_model=DocumentShareResponse,
)
def update_share_permission(
    document_id: uuid.UUID,
    share_id: uuid.UUID,
    payload: UpdateShareRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> DocumentShareResponse:
    """Update an active recipient's permission level (owner/admin only)."""
    share = ShareService.update_share_permission(
        db,
        actor=current_user,
        document_id=document_id,
        share_id=share_id,
        payload=payload,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return _to_share_response(share, share.recipient)


@router.delete(
    "/{document_id}/shares/{share_id}",
    status_code=status.HTTP_200_OK,
)
def revoke_share(
    document_id: uuid.UUID,
    share_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Immediately revoke an active share (owner/admin only)."""
    ShareService.revoke_share(
        db,
        actor=current_user,
        document_id=document_id,
        share_id=share_id,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return {"message": "Share revoked successfully."}
