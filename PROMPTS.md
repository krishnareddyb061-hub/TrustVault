# TrustVault AI Usage & Engineering Log (`PROMPTS.md`)

This document records the actual AI-assisted development workflow, prompts, code reviews, real defects caught during testing, and engineering decisions made while building **TrustVault**.

> **Integrity Note**: Every prompt, failure, correction, and test result recorded below comes directly from actual work executed in this repository. Nothing is fabricated or retroactively invented.

---

## 1. AI Tools Used

- **Antigravity IDE Coding Agent (Gemini)**: Used interactively inside `d:\VaultGuard` for architecture documentation, SQLAlchemy 2.0 model and Alembic migration authoring, FastAPI service/endpoint implementation, React/TypeScript/shadcn/ui frontend scaffolding, white-box security review, and Pytest/HTTPX verification against local PostgreSQL 19.0 and Cloudflare R2.
- **Role of Human Review**: All architectural constraints, security boundaries (G1–G5), database schema requirements, and test validations were specified, reviewed, and verified via real command execution (`pytest`, `alembic`, `tsc -b && vite build`, `oxlint`, `boto3`).

---

## 2. Initial Architecture Prompts

### Prompt Summary
- **Original Prompt**: Phase 1 analysis & Prompt 1 architecture design for **TrustVault** (React + TypeScript + Vite + Tailwind + shadcn/ui, FastAPI, PostgreSQL, SQLAlchemy 2.0, Alembic, Argon2id + server-side sessions, private Cloudflare R2, Pytest + HTTPX, Docker), requiring modular separation of `auth`, `authz`, `documents`, and `audit` services, no public storage, no long-lived presigned URLs, structured logging, and centralized error handling.
- **AI-Generated Approach**: Created `docs/ARCHITECTURE.md`, `docs/DATABASE_DESIGN.md`, `docs/API_SPECIFICATION.md`, `docs/SECURITY_DESIGN.md`, `THREATS.md`, `README.md`, `.env.example`, `.gitignore`, and the `frontend/`, `backend/`, `docs/` folder structure.
- **What Was Incomplete**: `docker-compose.yml` was initially deferred as "Planned (Phase 2+)", and `docs/ARCHITECTURE.md` initially assumed `asyncpg` before `psycopg[binary]` was installed.
- **How Identified**: Cross-checked repository root against Prompt 1's explicit folder tree and `backend/requirements.txt`.
- **What Changed**: Added `docker-compose.yml` at the project root and updated `docs/ARCHITECTURE.md`, `.env.example`, and `README.md` to match the actual `backend/app/` layout and `psycopg` driver.
- **How Tested**: Verified directory tree layout and inspected config files (`git status`, `Get-ChildItem`).

---

## 3. Database Design Prompts

### Prompt Summary
- **Original Prompt**: Implement hardened PostgreSQL database models (`users`, `sessions`, `documents`, `document_shares`, `audit_logs`) using SQLAlchemy 2.0 and Alembic, with UUID primary keys, `CHECK` constraints, partial unique indexes, share revocation consistency, DB-level `audit_logs` triggers (`UPDATE`, `DELETE`, `TRUNCATE`), monotonic `sequence_number`, advisory-locked hash-chain writes, and upgrade/downgrade tests on a disposable PostgreSQL database.
- **AI-Generated Approach**: Implemented `backend/app/models/{user,session,document,document_share,audit_log}.py`, `migrations/versions/0001_initial.py`, `migrations/versions/0002_audit_idempotency_key.py`, `scripts/provision_db_roles.sql`, and `app/services/audit_chain.py`.
- **What Was Incorrect or Incomplete**:
  1. Early Phase 1 docs named the sharing table `document_permissions` with `viewer`/`editor` roles allowing `viewer` downloads; Prompt 2 & security tests required `document_shares` with `view` (view-only) vs `download` permissions and specific column names (`users.name`, `users.role`, `sessions.session_token_hash`, `documents.mime_type`, `documents.file_size`, `documents.checksum_sha256`, `audit_logs.actor_id`, `audit_logs.timestamp`, `audit_logs.metadata`).
  2. `tests/test_migrations.py` initially checked `information_schema.triggers`, which omits PostgreSQL statement-level `TRUNCATE` triggers.
- **How Identified**: Compared Phase 1 schema draft against Prompt 2 column list; ran `pytest tests/test_migrations.py -v` and observed `trg_audit_logs_prevent_truncate` missing from `information_schema.triggers`.
- **What Changed**: Downgraded empty dev DB to `base`, aligned all 5 SQLAlchemy models and `0001_initial.py` to the Prompt 2 schema, and updated `test_migrations.py` to query `pg_trigger` joined with `pg_class`/`pg_namespace`.
- **How Tested**: Executed `alembic upgrade head`, `alembic current`, and `pytest -v` against PostgreSQL 19.0 (`test_migrations.py`, `test_db_constraints.py`, `test_audit_chain.py` all passed).

---

## 4. Authentication Implementation Prompts

### Prompt Summary
- **Original Prompt**: Prompt 3 — Implement `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me` with Argon2id, 256-bit CSPRNG opaque session tokens stored only as hashes, `HttpOnly`/`Secure`/`SameSite` cookies, CSRF protection, email enumeration resistance, login rate limiting, and positive/negative auth tests.
- **AI-Generated Approach**: Implemented `core/security.py`, `core/rate_limit.py`, `repositories/{user,session}_repository.py`, `schemas/auth.py`, `services/auth_service.py`, `api/deps.py`, `api/auth.py`, and `tests/test_auth.py`.
- **What Was Incomplete**: `AuthService.login` did not initially revoke an incoming prior `tv_session` cookie carried into login, and CSRF tokens were signed with `nonce` alone rather than bound to `session.id`.
- **How Identified**: White-box security code review during Prompt 9.
- **What Changed**: Bound CSRF HMACs to `f"{nonce}:{session_id}"` in `security.py` / `deps.py` / `auth.py`, and revoked any prior session token in `AuthService.login()`.
- **How Tested**: Verified via `test_auth.py` (7 tests) and `test_security_suite.py::test_session_fixation_cross_session_csrf_and_sqli_attacks` (`pytest -v` against PostgreSQL 19.0).

---

## 5. Document Security Prompts

### Prompt Summary
- **Original Prompt**: Prompt 4 — Implement `POST /api/documents/upload`, `GET /api/documents/owned`, `GET /api/documents/{document_id}/metadata` backed by private Cloudflare R2, random UUID `storage_key`s, extension/MIME/magic-byte/size validation, SHA-256 checksums, path-traversal defense, and compensating cleanup on failure.
- **AI-Generated Approach**: Implemented `utils/file_validation.py`, `storage/r2_client.py`, `repositories/document_repository.py`, `services/document_service.py`, `schemas/document.py`, `api/documents.py`, and `tests/test_documents.py`.
- **What Was Incorrect or Incomplete**:
  1. `sanitize_filename()` initially checked raw `\x00` only; `httpx` multipart encoding transformed `\x00` in `"null\x00byte.txt"` before reaching FastAPI, returning `201` instead of `400`.
  2. Streamed `/view` and `/download` responses initially lacked a `Content-Security-Policy: default-src 'none'; sandbox` header.
- **How Identified**: `test_upload_validates_extension_mime_magic_bytes_and_path_traversal` failed (`Expected 400 for null byte.txt, got 201`), and security review flagged defense-in-depth headers for inline `/view`.
- **What Changed**: Added explicit rejection of `%00`, `\r`, `\n`, and `;` in `sanitize_filename()` and added `Content-Security-Policy: default-src 'none'; sandbox` in `api/documents.py`.
- **How Tested**: Re-ran `test_documents.py` (5 passed) and verified live `R2StorageClient` `put_object` → `open_stream` → `delete_object` against `trustvault-private`.

---

## 6. Authorization Implementation Prompts

### Prompt Summary
- **Original Prompt**: Prompts 5 & 6 — Implement document sharing (`POST /share`, `GET /shares`, `PATCH /shares/{share_id}`, `DELETE /shares/{share_id}`, `GET /shared-with-me`) and centralized backend-proxied viewing/downloading (`GET /view`, `GET /download`) enforcing Owner, Admin, `view`-only, `download`, Revoked, and Unauthorized policies.
- **AI-Generated Approach**: Implemented `AuthorizationService`, `ShareService`, `ShareRepository`, `api/shares.py`, `open_authorized_document_stream`, `tests/test_shares.py`, and `tests/test_document_access.py`.
- **What Was Incorrect or Incomplete**:
  1. `ShareRepository.get_active_share()` ignored `expires_at <= now()`, causing `409 Conflict` deadlocks when re-sharing after expiration and allowing `PATCH` on expired shares.
  2. `resolve_document_access()` lacked `FOR SHARE` row locking (`with_for_update(of=DocumentShare, read=True)`) on `document_shares`.
- **How Identified**: White-box audit of `share_service.py` and `authz_service.py` during Prompt 9.
- **What Changed**: Auto-retired expired shares on `create_share()`, rejected `update_share_permission()` on expired shares (`400`), and added `FOR SHARE` row locking in `resolve_document_access()`.
- **How Tested**: Verified with `test_shares.py`, `test_document_access.py`, and `test_security_suite.py` (`test_expired_share_allows_reshare_and_blocks_update`, `test_concurrent_revocation_and_download_access`).

---

## 7. Audit Trail Prompts

### Prompt Summary
- **Original Prompt**: Prompt 7 — Standardize all 10 canonical audit events (`USER_REGISTERED`, `LOGIN_SUCCESS`, `LOGIN_FAILURE`, `DOCUMENT_UPLOADED`, `DOCUMENT_SHARED`, `PERMISSION_CHANGED`, `ACCESS_REVOKED`, `DOCUMENT_VIEWED`, `DOCUMENT_DOWNLOADED`, `DOCUMENT_DELETED`), enforce external HMAC verification, prevent retry duplicates, implement `GET /api/audit/documents/{document_id}` and `GET /api/audit/verify`, and document external hash anchoring.
- **AI-Generated Approach**: Added `AUDIT_HMAC_SECRET` to `backend/.env`, `0002_audit_idempotency_key.py` migration, `AuditService`, `api/audit.py`, `DELETE /api/documents/{document_id}`, `tests/test_audit_api.py`, and updated `docs/DATABASE_SECURITY.md`.
- **What Was Incorrect or Incomplete**:
  1. `AuditChainService.verify_chain()` originally did not call `db.expire_all()`, so when `expire_on_commit=False` was enabled, raw SQL tampering on the same `Session` returned cached in-memory Python objects and falsely reported `valid=True`.
  2. In `test_all_ten_canonical_events_and_authorization_rules`, the test assertion assumed `other_client` would not appear in `owner_audit`, forgetting that `other_client`'s denied `GET /api/audit/documents/{doc_id}` call itself creates a `DENIED` `AUDIT_LOG_READ` event on that document.
- **How Identified**: Both were caught immediately when running `pytest tests/test_audit_api.py -v` (`test_tamper_detection_...` returned `valid=True`; `owner_audit` included `other_id`).
- **What Changed**: Added `db.expire_all()` to `AuditChainService.verify_chain()` and `get_latest_anchor()`, and updated the test assertion to verify `AUDIT_LOG_READ` `DENIED` logging.
- **How Tested**: `pytest tests/test_audit_api.py -v` passed all 4 tests against PostgreSQL 19.0.

---

## 8. Security Testing Prompts

### Prompt Summary
- **Original Prompt**: Prompt 9 — Act as an independent application security tester using Alice (Owner), Bob (Recipient), Charlie (Unauthorized), and Admin across Document A (private), Document B (view-only), and Document C (download), attacking G1–G5 plus SQLi, CSRF, session fixation, expired sessions, brute-force login, malicious uploads, path traversal, and concurrency races.
- **AI-Generated Approach**: Audited `backend/app/`, patched 6 discovered vulnerabilities, wrote `tests/test_security_suite.py` and `docs/VULNERABILITY_REPORT.md`, and mapped all threats to test evidence in `THREATS.md`.
- **How Tested**: Executed the full 38-test `pytest -v` suite against PostgreSQL 19.0 (`38 passed, 0 failed, 0 skipped, 0 warnings in 39.29s`).

---

## 9. Deployment Prompts

### Current Status & Honest Record
- **What Exists**: Created `.env.example`, `.gitignore`, `docker-compose.yml` (`db`, `backend`, `frontend` services), and `backend/scripts/provision_db_roles.sql`.
- **What Has Not Been Run Yet**: `backend/Dockerfile`, `frontend/Dockerfile`, and full `docker compose up` container builds/deployments have **not** been created or executed yet; local verification ran directly against Windows Python 3.15.2 (`backend/venv`), Node v22.21.0 (`frontend`), PostgreSQL 19.0, and Cloudflare R2 (`trustvault-private`).

---

## 10. AI Mistakes and Corrections (Observed in This Session)

| # | Defect / Issue | How Identified | Correction Applied | Verification |
| :--- | :--- | :--- | :--- | :--- |
| **1** | Unencoded `@` in `DATABASE_URL` password (`Krishna1@@localhost`) & `asyncpg` mismatch vs installed `psycopg` | `sqlalchemy.engine.make_url()` parsed `host='@localhost'` | Percent-encoded `@` as `%40` in `backend/.env` and aligned `.env.example` to `postgresql+psycopg://` | `TestClient(app).get('/health')` → `200 connected` |
| **2** | Alembic `configparser` `ValueError` on `%40` + `information_schema.triggers` missing `TRUNCATE` trigger | `pytest` setup crash & `test_migrations.py` failure | Escaped `%` as `%%` in `build_alembic_config` and queried `pg_trigger` in `test_migrations.py` | `test_migrations.py` passed on disposable schema |
| **3** | `baseUrl` TypeScript 7 error (`TS5102`), Axios `content-type` type mismatch (`TS2322`), `SidebarContent` defined inside render | `npm run build` (`tsc -b`) and `npm run lint` (`oxlint`) | Removed `baseUrl`, narrowed header type in `api.ts`, hoisted `SidebarContent` out of `AppLayout` | `npm run build` (`1.51s`, `0` errors) & `oxlint` (`0` errors) |
| **4** | `httpx` multipart encoding bypassed raw `\x00` filename check | `test_documents.py` returned `201` on `null\x00byte.txt` | Rejected `%00`, `\r`, `\n`, `;` in `sanitize_filename()` | `test_documents.py` passed (`5/5`) |
| **5** | Stale SQLAlchemy identity-map cache masked SQL tampering in `verify_chain()` | `test_tamper_detection_...` falsely returned `valid=True` | Added `db.expire_all()` to `verify_chain()` and `get_latest_anchor()` | `test_audit_api.py` passed (`4/4`) |
| **6** | Unbound CSRF tokens, unrevoked prior session on login, expired share `409` deadlock, missing `FOR SHARE` lock | Prompt 9 white-box security code audit | Session-bound CSRF, prior-session revocation on login, expired-share auto-retirement, `FOR SHARE`, sandbox CSP | `test_security_suite.py` & full `38`-test suite passed |

---

## 11. My Own Technical Decisions

1. **Backend-Proxied Streaming Over Presigned URLs**: Streaming files through FastAPI (`GET /view`, `GET /download`) rather than issuing presigned R2 URLs guarantees that revoking a share takes effect on the very next millisecond and keeps R2 endpoints/credentials isolated on the server.
2. **PostgreSQL Disposable-Schema Isolation for Tests**: Because the local `trustvault_user` role lacks `CREATEDB`, integration and migration tests create ephemeral `test_tv_*` / `test_mig_*` schemas inside PostgreSQL 19.0, run Alembic `upgrade`/`downgrade`, and drop them with `CASCADE`, avoiding SQLite false confidence while protecting the `public` schema.
3. **Defense-in-Depth Audit Immutability**: Combined application-layer SQLAlchemy ORM listeners, PostgreSQL row (`UPDATE`/`DELETE`) and statement (`TRUNCATE`) triggers, `ON DELETE RESTRICT` foreign keys, `pg_advisory_xact_lock` serialization, external `AUDIT_HMAC_SECRET`, `idempotency_key` deduplication, and `AuditChainAnchor` checkpoints.
4. **Python 3.15.2 Compatibility**: Verified all installed wheels (`psycopg[binary]`, `argon2-cffi`, `SQLAlchemy`, `pydantic-core`) on the machine's available Python 3.15.2 runtime and TypeScript 7 (`~7.0.2`) frontend toolchain.

---

## 12. Lessons Learned

1. **Never rely on SQLAlchemy session caches for security or integrity checks**: `expire_on_commit=False` is convenient for DTO serialization, but `AuthorizationService` and `AuditChainService.verify_chain()` must explicitly call `db.expire_all()` so concurrent revocations or raw SQL tampering are never masked by in-memory objects.
2. **Test negative and edge cases against real PostgreSQL, not SQLite**: Triggers (`BEFORE TRUNCATE`), partial unique indexes (`WHERE is_active = TRUE`), `FOR SHARE` row locking, advisory locks, and `CHECK` regex constraints (`~ '^[0-9a-f]{64}$'`) behave fundamentally differently in PostgreSQL than in SQLite.
3. **White-box review catches subtle gaps green functional tests miss**: Session-bound CSRF, prior-session revocation on login, and expired-share re-share deadlocks all passed normal happy-path tests until an adversarial code audit targeted them directly.
4. **UI hiding is UX, not security**: Hiding the Download button on `SharedWithMePage` and `DocumentDetailsPage` for `view`-only users improves UX, while `AuthorizationService` independently enforces `403 Forbidden` against direct `HTTPX` / `curl` requests.
