"""Notification REST API and authenticated per-user WebSocket endpoint."""

import uuid

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_csrf
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import TrustVaultError
from app.models.user import User
from app.schemas.notification import (
    NotificationItemResponse,
    NotificationListResponse,
    UnreadCountResponse,
)
from app.services.auth_service import AuthService
from app.services.notification_realtime import notification_broker
from app.services.notification_service import NotificationService

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


@router.get("", response_model=NotificationListResponse)
def list_notifications(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    unread_only: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationListResponse:
    """List paginated notifications belonging strictly to the authenticated user."""
    items, total, unread_count = NotificationService.list_notifications(
        db,
        actor=current_user,
        limit=limit,
        offset=offset,
        unread_only=unread_only,
    )
    return NotificationListResponse(
        items=items,
        total=total,
        unread_count=unread_count,
        limit=limit,
        offset=offset,
    )


@router.get("/unread-count", response_model=UnreadCountResponse)
def get_unread_count(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UnreadCountResponse:
    """Return unread notification count for the authenticated user."""
    unread = NotificationService.get_unread_count(db, actor=current_user)
    return UnreadCountResponse(unread_count=unread)


@router.patch("/{notification_id}/read", response_model=NotificationItemResponse)
def mark_notification_read(
    notification_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> NotificationItemResponse:
    """Mark one notification owned by the authenticated user as read."""
    return NotificationService.mark_read(
        db,
        actor=current_user,
        notification_id=notification_id,
    )


@router.patch("/read-all", response_model=dict[str, int])
def mark_all_notifications_read(
    current_user: User = Depends(get_current_user),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    """Mark all unread notifications belonging to the authenticated user as read."""
    marked = NotificationService.mark_all_read(db, actor=current_user)
    return {"marked_read": marked}


@router.delete("/{notification_id}", status_code=status.HTTP_200_OK)
def delete_notification(
    notification_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Delete an individual notification owned by the authenticated user."""
    NotificationService.delete_notification(
        db,
        actor=current_user,
        notification_id=notification_id,
    )
    return {"message": "Notification deleted successfully."}


@router.websocket("/ws")
async def notifications_websocket(
    websocket: WebSocket,
    db: Session = Depends(get_db),
) -> None:
    """Authenticated WebSocket channel bound strictly to the validated user's own room."""
    await websocket.accept()
    settings = get_settings()
    raw_cookie_token = websocket.cookies.get(settings.session_cookie_name)
    authenticated_user_id: uuid.UUID | None = None

    try:
        handshake = await websocket.receive_json()
        raw_tab_token = (
            handshake.get("tab_token")
            if isinstance(handshake, dict) and handshake.get("type") == "auth"
            else None
        )
        try:
            user, _session = AuthService.authenticate_session(
                db,
                raw_cookie_token,
                raw_tab_token,
            )
            authenticated_user_id = user.id
        finally:
            # Release pooled DB connection immediately after authentication.
            db.close()

        notification_broker.register(authenticated_user_id, websocket)
        await websocket.send_json({"type": "AUTH_OK"})

        while True:
            await websocket.receive_text()
    except (TrustVaultError, WebSocketDisconnect, ValueError, KeyError):
        if authenticated_user_id is None:
            try:
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            except Exception:
                pass
    finally:
        if authenticated_user_id is not None:
            notification_broker.unregister(authenticated_user_id, websocket)
