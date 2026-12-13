"""Authentication and session management API endpoints."""

import uuid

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
    ChangePasswordRequest,
    CsrfTokenResponse,
    LoginRequest,
    LoginResponse,
    MeResponse,
    MfaEnrollResponse,
    MfaVerifyRequest,
    RegisterRequest,
    RegisterResponse,
    UpdateUserPreferencesRequest,
    UserPreferencesResponse,
)
from app.services.auth_service import AuthService

router = APIRouter(prefix="/api/auth", tags=["Authentication"])
users_router = APIRouter(prefix="/api/users", tags=["Users"])


def _cookie_policy() -> tuple[bool, str]:
    """Return (secure, samesite) cookie policy; cross-site Vercel->Render requires SameSite=None; Secure."""
    settings = get_settings()
    if settings.environment == "production":
        return True, "none"
    return settings.cookie_secure, settings.cookie_samesite


def _set_auth_cookies(
    response: Response,
    *,
    raw_session_token: str,
    csrf_token: str,
) -> None:
    """Issue transient browser-session cookies (no Max-Age/Expires persistence across restarts)."""
    settings = get_settings()
    secure, samesite = _cookie_policy()
    response.set_cookie(
        key=settings.session_cookie_name,
        value=raw_session_token,
        path="/",
        httponly=True,
        secure=secure,
        samesite=samesite,  # type: ignore[arg-type]
    )
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        path="/",
        httponly=False,
        secure=secure,
        samesite=samesite,  # type: ignore[arg-type]
    )


def _clear_auth_cookies(response: Response) -> None:
    settings = get_settings()
    secure, samesite = _cookie_policy()
    response.delete_cookie(
        key=settings.session_cookie_name,
        path="/",
        httponly=True,
        secure=secure,
        samesite=samesite,  # type: ignore[arg-type]
    )
    response.delete_cookie(
        key=settings.csrf_cookie_name,
        path="/",
        httponly=False,
        secure=secure,
        samesite=samesite,  # type: ignore[arg-type]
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
    secure, samesite = _cookie_policy()
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        path="/",
        httponly=False,
        secure=secure,
        samesite=samesite,  # type: ignore[arg-type]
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


@router.post("/change-password", status_code=status.HTTP_200_OK)
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    """Verify current Argon2id passphrase, rotate to new passphrase, and revoke older sessions."""
    user, session = auth_context
    revoked_count = AuthService.change_password(
        db,
        user=user,
        current_session=session,
        current_password=payload.current_password,
        new_password=payload.new_password,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return {
        "message": "Password rotated successfully. Older sessions have been revoked.",
        "revoked_sessions": revoked_count,
    }


@router.post("/mfa/enroll", response_model=MfaEnrollResponse, status_code=status.HTTP_200_OK)
def enroll_mfa(
    request: Request,
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> MfaEnrollResponse:
    """Generate and store a server-side TOTP secret for the authenticated user."""
    user, _session = auth_context
    secret, uri = AuthService.enroll_mfa(
        db,
        user=user,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return MfaEnrollResponse(secret=secret, provisioning_uri=uri)


@router.post("/mfa/verify", status_code=status.HTTP_200_OK)
def verify_mfa(
    payload: MfaVerifyRequest,
    request: Request,
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    """Verify a 6-digit TOTP code and enable MFA on the authenticated user's account."""
    user, _session = auth_context
    AuthService.verify_mfa(
        db,
        user=user,
        code=payload.code,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return {"message": "Multi-Factor Authentication (TOTP) verified and enabled.", "mfa_enabled": True}


@router.get("/sessions", status_code=status.HTTP_200_OK)
def list_sessions(
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    """List all active server-side sessions for the authenticated user."""
    user, current_session = auth_context
    sessions = AuthService.list_active_sessions(db, user_id=user.id)
    return {
        "items": [AuthSessionResponse.model_validate(s) for s in sessions],
        "current_session_id": str(current_session.id),
    }


@router.delete("/sessions/{session_id}", status_code=status.HTTP_200_OK)
def revoke_session(
    session_id: uuid.UUID,
    request: Request,
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Revoke a specific session belonging to the authenticated user."""
    user, _current_session = auth_context
    AuthService.revoke_session_by_id(
        db,
        user_id=user.id,
        session_id=session_id,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return {"message": "Session revoked."}


@users_router.get("/me/preferences", response_model=UserPreferencesResponse, status_code=status.HTTP_200_OK)
def get_my_preferences(
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
) -> UserPreferencesResponse:
    """Return notification and privacy preferences for the authenticated user."""
    user, _session = auth_context
    prefs = user.preferences or {}
    return UserPreferencesResponse(
        security_alerts=bool(prefs.get("security_alerts", True)),
        share_notifications=bool(prefs.get("share_notifications", True)),
        hide_email_in_audits=bool(prefs.get("hide_email_in_audits", False)),
        require_mfa_for_external_shares=bool(prefs.get("require_mfa_for_external_shares", False)),
    )


@users_router.patch("/me/preferences", response_model=UserPreferencesResponse, status_code=status.HTTP_200_OK)
def update_my_preferences(
    payload: UpdateUserPreferencesRequest,
    auth_context: tuple[User, SessionModel] = Depends(get_current_session),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
) -> UserPreferencesResponse:
    """Persist notification and privacy preferences for the authenticated user."""
    user, _session = auth_context
    merged = dict(user.preferences or {})
    updates = payload.model_dump(exclude_none=True)
    merged.update(updates)
    user.preferences = merged
    db.commit()
    return UserPreferencesResponse(
        security_alerts=bool(merged.get("security_alerts", True)),
        share_notifications=bool(merged.get("share_notifications", True)),
        hide_email_in_audits=bool(merged.get("hide_email_in_audits", False)),
        require_mfa_for_external_shares=bool(merged.get("require_mfa_for_external_shares", False)),
    )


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
