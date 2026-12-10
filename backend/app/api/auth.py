"""Authentication and session management API endpoints."""

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import (
    get_client_ip,
    get_current_session,
    get_user_agent,
    require_csrf,
)
from app.core.config import get_settings
from app.core.database import get_db
from app.core.logging import request_id_ctx
from app.core.security import generate_csrf_token, hash_session_token
from app.models.session import SessionModel
from app.models.user import User
from app.repositories.session_repository import SessionRepository
from app.schemas.auth import (
    AuthSessionResponse,
    AuthUserResponse,
    CsrfTokenResponse,
    LoginRequest,
    LoginResponse,
    MeResponse,
    RegisterRequest,
    RegisterResponse,
)
from app.services.auth_service import AuthService

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def _set_auth_cookies(
    response: Response,
    *,
    raw_session_token: str,
    csrf_token: str,
) -> None:
    """Issue transient browser-session cookies (no Max-Age/Expires persistence across restarts)."""
    settings = get_settings()
    response.set_cookie(
        key=settings.session_cookie_name,
        value=raw_session_token,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        path="/",
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


def _clear_auth_cookies(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(
        key=settings.session_cookie_name,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    response.delete_cookie(
        key=settings.csrf_cookie_name,
        path="/",
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


@router.get("/csrf", response_model=CsrfTokenResponse)
def get_csrf_token(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> CsrfTokenResponse:
    """Issue a signed CSRF token cookie bound to the active session when authenticated."""
    settings = get_settings()
    session_id = None
    raw_token = request.cookies.get(settings.session_cookie_name)
    if raw_token:
        existing = SessionRepository.get_by_token_hash(db, hash_session_token(raw_token))
        if existing is not None and existing.revoked_at is None:
            session_id = existing.id

    csrf_token = generate_csrf_token(session_id=session_id)
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        path="/",
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    return CsrfTokenResponse(csrf_token=csrf_token)


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: RegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> RegisterResponse:
    """Register a new user account."""
    user = AuthService.register(
        db,
        payload,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return RegisterResponse(user=AuthUserResponse.model_validate(user))


@router.post("/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> LoginResponse:
    """Verify credentials, preserve sibling tab sessions, and issue tab-bound credentials."""
    settings = get_settings()
    prior_raw_token = request.cookies.get(settings.session_cookie_name)
    prior_tab_token = request.headers.get("X-Tab-Session")
    user, session, raw_token, raw_tab_token = AuthService.login(
        db,
        payload,
        prior_raw_token=prior_raw_token,
        prior_tab_token=prior_tab_token,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    csrf_token = generate_csrf_token(session_id=session.id)
    _set_auth_cookies(
        response,
        raw_session_token=raw_token,
        csrf_token=csrf_token,
    )
    return LoginResponse(
        user=AuthUserResponse.model_validate(user),
        session=AuthSessionResponse.model_validate(session),
        csrf_token=csrf_token,
        tab_token=raw_tab_token,
    )


@router.post("/logout", status_code=status.HTTP_200_OK)
def logout(
    request: Request,
    response: Response,
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Revoke only the calling tab's server-side session."""
    settings = get_settings()
    _user, session = auth_context
    AuthService.logout(
        db,
        session,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    cookie_token = request.cookies.get(settings.session_cookie_name)
    if cookie_token and hash_session_token(cookie_token) == session.session_token_hash:
        _clear_auth_cookies(response)
    return {"message": "Logged out successfully."}


@router.post("/tab-close", status_code=status.HTTP_200_OK)
def tab_close(
    request: Request,
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Schedule soft revocation on tab close (canceled automatically if tab refreshes)."""
    _user, session = auth_context
    AuthService.request_tab_close(
        db,
        session,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return {"message": "Tab close recorded."}


@router.get("/me", response_model=MeResponse)
def me(
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
) -> MeResponse:
    """Return the authenticated user derived from the validated server-side session."""
    user, session = auth_context
    return MeResponse(
        user=AuthUserResponse.model_validate(user),
        session=AuthSessionResponse.model_validate(session),
    )
