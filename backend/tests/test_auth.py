"""Positive and negative authentication and session security tests."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.security import hash_password
from app.models.session import SessionModel
from app.models.user import User
from app.services.audit_chain import AuditChainService


async def _register_user(
    client: httpx.AsyncClient,
    *,
    name: str = "Alice Mercer",
    email: str = "alice@example.com",
    password: str = "StrongPassphrase!2026",
) -> httpx.Response:
    return await client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": password},
    )


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_register_hashes_password_with_argon2id_and_blocks_mass_assignment(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Registration hashes with Argon2id, forbids role injection, and resists duplicate leakage."""
    raw_password = "StrongPassphrase!2026"
    resp = await _register_user(
        api_client,
        name="Alice Mercer",
        email="  Alice@Example.COM ",
        password=raw_password,
    )
    assert resp.status_code == 201
    body = resp.json()["user"]
    assert body["email"] == "alice@example.com"
    assert body["role"] == "user"
    assert "password" not in body
    assert "password_hash" not in body

    with pg_session_factory() as db:
        user = db.execute(select(User).where(User.email == "alice@example.com")).scalar_one()
        assert user.password_hash != raw_password
        assert user.password_hash.startswith("$argon2id$")

    # Mass assignment attempt (trying to register as admin) rejected by strict schema
    mass_assign_resp = await api_client.post(
        "/api/auth/register",
        json={
            "name": "Evil Admin",
            "email": "evil@example.com",
            "password": raw_password,
            "role": "admin",
        },
    )
    assert mass_assign_resp.status_code == 422

    # Weak password rejected
    weak_resp = await _register_user(api_client, email="weak@example.com", password="short")
    assert weak_resp.status_code == 422

    # Duplicate registration returns generic error without confirming account existence
    dup_resp = await _register_user(api_client, email="alice@example.com", password=raw_password)
    assert dup_resp.status_code == 400
    assert "already exists" not in dup_resp.json()["error"]["message"].lower()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_login_sets_secure_cookies_stores_hashed_session_and_resolves_me(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Login stores only hashed token, sets HttpOnly/Secure/SameSite cookies, and drives /me."""
    password = "StrongPassphrase!2026"
    reg = await _register_user(api_client, email="bob@example.com", password=password)
    assert reg.status_code == 201
    bob_id = reg.json()["user"]["id"]

    # Create a second user to verify client-supplied user IDs are ignored
    other = await _register_user(api_client, name="Carol", email="carol@example.com", password=password)
    carol_id = other.json()["user"]["id"]

    login_resp = await api_client.post(
        "/api/auth/login",
        json={"email": "BOB@example.com", "password": password},
    )
    assert login_resp.status_code == 200
    data = login_resp.json()
    assert data["user"]["id"] == bob_id
    assert data["csrf_token"]
    assert data["tab_token"]

    set_cookie_headers = login_resp.headers.get_list("set-cookie")
    session_cookie_header = next(h for h in set_cookie_headers if h.startswith("tv_session="))
    assert "HttpOnly" in session_cookie_header
    assert "Secure" in session_cookie_header
    assert "SameSite=lax" in session_cookie_header
    # Must be a transient browser-session cookie (no persistent Max-Age/Expires across restarts)
    assert "Max-Age=" not in session_cookie_header
    assert "expires=" not in session_cookie_header.lower()
    assert "no-store" in login_resp.headers.get("cache-control", "")

    raw_cookie_token = api_client.cookies.get("tv_session")
    assert raw_cookie_token is not None

    with pg_session_factory() as db:
        sess = db.execute(select(SessionModel)).scalar_one()
        assert sess.session_token_hash != raw_cookie_token
        assert sess.tab_secret_hash != data["tab_token"]
        assert len(sess.session_token_hash) == 64
        assert len(sess.tab_secret_hash) == 64

    # Cookie alone without X-Tab-Session (new tab / closed tab) MUST fail with 401
    cookie_only_resp = await api_client.get("/api/auth/me")
    assert cookie_only_resp.status_code == 401

    # Passing tab_token in URL query param (untrusted) MUST fail with 401
    url_param_resp = await api_client.get(f"/api/auth/me?tab_token={data['tab_token']}")
    assert url_param_resp.status_code == 401

    # Spoofing user IDs via headers or query params must not override session identity
    me_resp = await api_client.get(
        f"/api/auth/me?user_id={carol_id}",
        headers={
            "X-User-Id": carol_id,
            "X-Tab-Session": data["tab_token"],
        },
    )
    assert me_resp.status_code == 200
    assert me_resp.json()["user"]["id"] == bob_id
    assert me_resp.json()["user"]["email"] == "bob@example.com"
    assert "no-store" in me_resp.headers.get("cache-control", "")


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_invalid_credentials_and_inactive_user_return_uniform_errors(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Wrong password, unknown email, and inactive account return identical generic 401 errors."""
    password = "StrongPassphrase!2026"
    await _register_user(api_client, email="dave@example.com", password=password)

    bad_pw_resp = await api_client.post(
        "/api/auth/login",
        json={"email": "dave@example.com", "password": "WrongPassword!2026"},
    )
    unknown_email_resp = await api_client.post(
        "/api/auth/login",
        json={"email": "nobody@example.com", "password": password},
    )

    with pg_session_factory() as db:
        dave = db.execute(select(User).where(User.email == "dave@example.com")).scalar_one()
        dave.is_active = False
        db.commit()

    inactive_resp = await api_client.post(
        "/api/auth/login",
        json={"email": "dave@example.com", "password": password},
    )

    for resp in (bad_pw_resp, unknown_email_resp, inactive_resp):
        assert resp.status_code == 401
        assert resp.json()["error"]["code"] == "INVALID_CREDENTIALS"
        assert resp.json()["error"]["message"] == "Invalid email or password."


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_logout_csrf_and_session_reuse_rejected(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Logout requires CSRF, invalidates DB session, and rejects replay of the old cookie."""
    password = "StrongPassphrase!2026"
    await _register_user(api_client, email="eve@example.com", password=password)

    # Unauthenticated logout rejected with 401
    unauth_logout = await api_client.post("/api/auth/logout")
    assert unauth_logout.status_code == 401

    login_resp = await api_client.post(
        "/api/auth/login",
        json={"email": "eve@example.com", "password": password},
    )
    assert login_resp.status_code == 200
    body = login_resp.json()
    csrf_token = body["csrf_token"]
    tab_token = body["tab_token"]
    captured_session_cookie = api_client.cookies.get("tv_session")
    assert captured_session_cookie is not None

    # Missing or invalid CSRF token on logout rejected with 403
    no_csrf_logout = await api_client.post(
        "/api/auth/logout",
        headers={"X-Tab-Session": tab_token},
    )
    assert no_csrf_logout.status_code == 403
    assert no_csrf_logout.json()["error"]["code"] == "CSRF_VALIDATION_FAILED"

    bad_csrf_logout = await api_client.post(
        "/api/auth/logout",
        headers={"X-CSRF-Token": "forged.token", "X-Tab-Session": tab_token},
    )
    assert bad_csrf_logout.status_code == 403

    # Valid logout succeeds and revokes session in PostgreSQL
    logout_resp = await api_client.post(
        "/api/auth/logout",
        headers={"X-CSRF-Token": csrf_token, "X-Tab-Session": tab_token},
    )
    assert logout_resp.status_code == 200

    with pg_session_factory() as db:
        sess = db.execute(select(SessionModel)).scalar_one()
        assert sess.revoked_at is not None
        chain_check = AuditChainService.verify_chain(db)
        assert chain_check.valid is True

    # Replaying old captured cookie + tab token must fail with 401
    api_client.cookies.set("tv_session", captured_session_cookie)
    replay_me = await api_client.get("/api/auth/me", headers={"X-Tab-Session": tab_token})
    assert replay_me.status_code == 401

    api_client.cookies.set("tv_csrf", csrf_token)
    replay_logout = await api_client.post(
        "/api/auth/logout",
        headers={"X-CSRF-Token": csrf_token, "X-Tab-Session": tab_token},
    )
    assert replay_logout.status_code == 401


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_expired_and_idle_sessions_and_deactivated_user_rejected(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Expired sessions, idle-timed-out sessions, and deactivated users are denied with 401."""
    password = "StrongPassphrase!2026"
    await _register_user(api_client, email="frank@example.com", password=password)
    login_resp = await api_client.post(
        "/api/auth/login",
        json={"email": "frank@example.com", "password": password},
    )
    assert login_resp.status_code == 200
    api_client.headers["X-Tab-Session"] = login_resp.json()["tab_token"]

    # 1. Idle timeout exceeded
    settings = get_settings()
    with pg_session_factory() as db:
        sess = db.execute(select(SessionModel)).scalar_one()
        sess.last_seen_at = datetime.now(timezone.utc) - timedelta(
            minutes=settings.session_idle_ttl_minutes + 5
        )
        db.commit()

    idle_resp = await api_client.get("/api/auth/me")
    assert idle_resp.status_code == 401

    # 2. Hard expires_at exceeded
    with pg_session_factory() as db:
        sess = db.execute(select(SessionModel)).scalar_one()
        now = datetime.now(timezone.utc)
        sess.last_seen_at = now
        sess.created_at = now - timedelta(hours=2)
        sess.expires_at = now - timedelta(seconds=1)
        db.commit()

    expired_resp = await api_client.get("/api/auth/me")
    assert expired_resp.status_code == 401
    assert "expired" in expired_resp.json()["error"]["message"].lower()

    # 3. Restore valid session, then deactivate user -> immediate denial
    with pg_session_factory() as db:
        sess = db.execute(select(SessionModel)).scalar_one()
        now = datetime.now(timezone.utc)
        sess.last_seen_at = now
        sess.expires_at = now + timedelta(hours=1)
        sess.user.is_active = False
        db.commit()

    deactivated_resp = await api_client.get("/api/auth/me")
    assert deactivated_resp.status_code == 401


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_unauthorized_api_access_and_tampered_cookie(
    api_client: httpx.AsyncClient,
) -> None:
    """Missing or forged session cookies return 401 on /api/auth/me."""
    no_cookie_resp = await api_client.get("/api/auth/me")
    assert no_cookie_resp.status_code == 401

    api_client.cookies.set("tv_session", "forged-random-token-value")
    forged_resp = await api_client.get("/api/auth/me")
    assert forged_resp.status_code == 401


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_login_account_lockout_and_rate_limiting(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Repeated failed logins trigger account lockout and IP rate limiting (429)."""
    password = "StrongPassphrase!2026"
    with pg_session_factory() as db:
        db.add(
            User(
                name="Grace",
                email="grace@example.com",
                password_hash=hash_password(password),
            )
        )
        db.commit()

    settings = get_settings()

    # Trigger account lockout before hitting IP rate limit
    for _ in range(settings.auth_max_failed_attempts):
        resp = await api_client.post(
            "/api/auth/login",
            json={"email": "grace@example.com", "password": "WrongPassword!2026"},
        )
        assert resp.status_code == 401

    # Even valid password must be denied while locked_until is active
    locked_resp = await api_client.post(
        "/api/auth/login",
        json={"email": "grace@example.com", "password": password},
    )
    assert locked_resp.status_code == 401

    # Continue hitting login endpoint until IP rate limit (429) triggers
    remaining = max(1, settings.login_rate_limit_max_attempts - (settings.auth_max_failed_attempts + 1))
    for _ in range(remaining):
        await api_client.post(
            "/api/auth/login",
            json={"email": "grace@example.com", "password": "WrongPassword!2026"},
        )

    rate_limited_resp = await api_client.post(
        "/api/auth/login",
        json={"email": "grace@example.com", "password": password},
    )
    assert rate_limited_resp.status_code == 429
    assert rate_limited_resp.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_tab_binding_prevents_new_tab_cookie_leakage_and_wrong_tab_reuse(
    api_client: httpx.AsyncClient,
) -> None:
    """Shared browser cookies alone never authenticate a new tab or mismatched tab binding."""
    password = "StrongPassphrase!2026"
    await _register_user(api_client, email="tabtest@example.com", password=password)

    login_tab_a = await api_client.post(
        "/api/auth/login",
        json={"email": "tabtest@example.com", "password": password},
    )
    assert login_tab_a.status_code == 200
    tab_a_token = login_tab_a.json()["tab_token"]

    # Tab A refresh with matching X-Tab-Session succeeds and sets no-store cache headers
    tab_a_docs = await api_client.get(
        "/api/documents/owned",
        headers={"X-Tab-Session": tab_a_token},
    )
    assert tab_a_docs.status_code == 200
    assert "no-store" in tab_a_docs.headers.get("cache-control", "")

    # Simulated Tab B (same browser cookie jar, empty sessionStorage -> no X-Tab-Session header)
    tab_b_no_header = await api_client.get("/api/documents/owned")
    assert tab_b_no_header.status_code == 401

    # Simulated Tab B with forged or stale X-Tab-Session header
    tab_b_wrong_header = await api_client.get(
        "/api/documents/owned",
        headers={"X-Tab-Session": "wrong-tab-secret-token"},
    )
    assert tab_b_wrong_header.status_code == 401


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_simultaneous_multi_user_tabs_tab_close_and_refresh_grace(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Two users remain independently authenticated in one browser cookie jar; closing one preserves the other."""
    password = "StrongPassphrase!2026"
    await _register_user(api_client, name="User One", email="multi1@example.com", password=password)
    await _register_user(api_client, name="User Two", email="multi2@example.com", password=password)

    # Tab 1 logs in as User 1 -> sets browser cookies tv_session/tv_csrf + Tab 1 tokens
    t1_login = await api_client.post(
        "/api/auth/login",
        json={"email": "multi1@example.com", "password": password},
    )
    assert t1_login.status_code == 200
    t1_tab = t1_login.json()["tab_token"]
    t1_csrf = t1_login.json()["csrf_token"]

    # Tab 2 (sharing exact same api_client cookie jar, NO X-Tab-Session on login!) logs in as User 2
    t2_login = await api_client.post(
        "/api/auth/login",
        json={"email": "multi2@example.com", "password": password},
    )
    assert t2_login.status_code == 200
    t2_tab = t2_login.json()["tab_token"]
    t2_csrf = t2_login.json()["csrf_token"]

    # Despite Tab 2 overwriting shared browser cookies, Tab 1 STILL resolves User 1!
    t1_me = await api_client.get("/api/auth/me", headers={"X-Tab-Session": t1_tab})
    assert t1_me.status_code == 200
    assert t1_me.json()["user"]["email"] == "multi1@example.com"

    t2_me = await api_client.get("/api/auth/me", headers={"X-Tab-Session": t2_tab})
    assert t2_me.status_code == 200
    assert t2_me.json()["user"]["email"] == "multi2@example.com"

    # Tab 1 can perform CSRF-protected upload while Tab 2 is logged in
    t1_up = await api_client.post(
        "/api/documents/upload",
        headers={"X-Tab-Session": t1_tab, "X-CSRF-Token": t1_csrf},
        files={"file": ("multi1.txt", b"user1 doc", "text/plain")},
    )
    assert t1_up.status_code == 201
    doc1_id = t1_up.json()["id"]

    # Cross-tab authorization isolation: Tab 2 (User 2) cannot access Tab 1 (User 1) doc
    t2_probe = await api_client.get(
        f"/api/documents/{doc1_id}/metadata",
        headers={"X-Tab-Session": t2_tab},
    )
    assert t2_probe.status_code == 403

    # Tab 1 simulates page refresh after pagehide /api/auth/tab-close -> within grace -> stays valid!
    close_hint = await api_client.post(
        "/api/auth/tab-close",
        headers={"X-Tab-Session": t1_tab, "X-CSRF-Token": t1_csrf},
    )
    assert close_hint.status_code == 200
    refreshed_t1 = await api_client.get("/api/auth/me", headers={"X-Tab-Session": t1_tab})
    assert refreshed_t1.status_code == 200

    # Tab 1 closes permanently -> grace window expires -> Tab 1 revoked, Tab 2 STILL active!
    assert (
        await api_client.post(
            "/api/auth/tab-close",
            headers={"X-Tab-Session": t1_tab, "X-CSRF-Token": t1_csrf},
        )
    ).status_code == 200

    with pg_session_factory() as db:
        t1_sid = t1_login.json()["session"]["id"]
        sess1 = db.get(SessionModel, t1_sid)
        assert sess1 is not None
        sess1.pending_revoke_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()

    assert (await api_client.get("/api/auth/me", headers={"X-Tab-Session": t1_tab})).status_code == 401
    still_t2 = await api_client.get("/api/auth/me", headers={"X-Tab-Session": t2_tab})
    assert still_t2.status_code == 200
    assert still_t2.json()["user"]["email"] == "multi2@example.com"

    # Tab 2 logs out explicitly -> only Tab 2 revoked
    assert (
        await api_client.post(
            "/api/auth/logout",
            headers={"X-Tab-Session": t2_tab, "X-CSRF-Token": t2_csrf},
        )
    ).status_code == 200
    assert (await api_client.get("/api/auth/me", headers={"X-Tab-Session": t2_tab})).status_code == 401
