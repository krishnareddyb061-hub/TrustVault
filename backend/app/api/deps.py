"""FastAPI request dependencies for session authentication and CSRF verification."""

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import CSRFValidationError
from app.core.security import verify_csrf_signature, verify_csrf_token
from app.models.session import SessionModel
from app.models.user import User
from app.services.auth_service import AuthService
from app.storage.r2_client import StorageBackend, get_r2_storage_client


def get_storage_backend() -> StorageBackend:
    """Provide the backend-only private Cloudflare R2 storage client."""
    return get_r2_storage_client()


def get_client_ip(request: Request) -> str | None:
    """Return direct peer IP address from the ASGI connection."""
    return request.client.host if request.client else None


def get_user_agent(request: Request) -> str | None:
    """Return truncated User-Agent header for audit and session metadata."""
    ua = request.headers.get("User-Agent")
    return ua[:512] if ua else None


def get_current_session(
    request: Request,
    db: Session = Depends(get_db),
) -> tuple[User, SessionModel]:
    """Derive the authenticated user from both the HttpOnly cookie and per-tab binding header."""
    settings = get_settings()
    raw_token = request.cookies.get(settings.session_cookie_name)
    raw_tab_token = request.headers.get("X-Tab-Session")
    return AuthService.authenticate_session(db, raw_token, raw_tab_token)


def get_current_user(
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
) -> User:
    """Return the validated User derived from the active server-side session."""
    return auth_context[0]


def require_csrf(
    request: Request,
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
) -> None:
    """Enforce CSRF validation bound strictly to this tab's active session ID.

    When multiple independent tabs share one browser cookie jar, Tab 2 may overwrite
    the `tv_csrf` cookie while Tab 1 still passes its own session-bound `X-CSRF-Token`
    alongside its `X-Tab-Session` header. Both paths enforce cryptographic HMAC binding
    to `session.id`, rejecting missing, forged, or cross-session CSRF tokens.
    """
    settings = get_settings()
    _user, session = auth_context
    header_token = request.headers.get("X-CSRF-Token")
    cookie_token = request.cookies.get(settings.csrf_cookie_name)
    if request.headers.get("X-Tab-Session"):
        if not verify_csrf_signature(header_token, session_id=session.id):
            raise CSRFValidationError()
        return
    if not verify_csrf_token(header_token, cookie_token, session_id=session.id):
        raise CSRFValidationError()
