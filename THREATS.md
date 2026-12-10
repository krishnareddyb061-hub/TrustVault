# TrustVault Threat Model (`THREATS.md`)

## 1. System Architecture & Trust Boundaries

**TrustVault** is a zero-client-trust secure document vault and access-controlled sharing platform built with React/TypeScript (Vite), Python FastAPI, PostgreSQL 19.0 (SQLAlchemy 2.0 + Alembic), and private Cloudflare R2 object storage.

```mermaid
flowchart LR
    Browser["User Browser\n(React SPA - Untrusted)"]
    API["FastAPI Backend\n(Auth, AuthZ, Documents, Shares, Audit)"]
    DB[("PostgreSQL\nusers, sessions, documents,\ndocument_shares, audit_logs")]
    R2[("Private Cloudflare R2\n(No Public Access)")]

    Browser -- "TB-1: HTTPS + HttpOnly Session Cookie + Session-Bound CSRF" --> API
    API -- "TB-2: SQLAlchemy 2.0 Parameterized Queries + Advisory Locks" --> DB
    API -- "TB-3: S3v4 Backend-Only IAM Credentials (No Presigned URLs)" --> R2
```

### Trust Boundaries
- **TB-1 (`Browser <-> FastAPI Backend`)**: Public network boundary crossing from an untrusted React client into FastAPI. All cookies (`tv_session`, `tv_csrf`), headers, JSON payloads, URL UUIDs, and multipart uploads are treated as untrusted until validated server-side.
- **TB-2 (`FastAPI Backend <-> PostgreSQL`)**: Application-to-database boundary enforced via parameterized SQLAlchemy 2.0 ORM queries, `CHECK` constraints, partial unique indexes, `RESTRICT` foreign keys, PostgreSQL triggers, and transaction-scoped advisory locks (`pg_advisory_xact_lock`).
- **TB-3 (`FastAPI Backend <-> Private Cloudflare R2`)**: Backend-only storage boundary. R2 credentials and bucket names live exclusively in `backend/.env` / `Settings` (`SecretStr`), and files are proxied through FastAPI (`StreamingResponse`) rather than issuing public or long-lived presigned URLs.

---

## 2. Assets That Need Protection

1. **User Credentials (`users.password_hash`, `users.email`)**: Argon2id password hashes and normalized user identities.
2. **Session Secrets & Tokens (`tv_session` cookie, `sessions.session_token_hash`, `SECRET_KEY`)**: Server-side session validity and HMAC signing keys.
3. **Confidential Document Contents & Metadata (`documents`, R2 objects)**: Binary payloads in private Cloudflare R2 and SHA-256 checksums/metadata in PostgreSQL.
4. **Access Control State (`document_shares`, `users.role`)**: Ownership, active `view`/`download` grants, expiration, and revocation timestamps.
5. **Cloudflare R2 Credentials (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT_URL`)**: S3v4 credentials granting bucket access.
6. **Tamper-Evident Audit Trail (`audit_logs`, `AUDIT_HMAC_SECRET`)**: Monotonic sequence numbers, HMAC-SHA256 hash chain, and external checkpoint anchors.

---

## 3. Security Assumptions

1. **TLS Termination in Production**: Staging and production deployments terminate HTTPS/TLS before FastAPI so `COOKIE_SECURE=true` prevents plaintext cookie interception (`http://localhost` is trusted only for local development).
2. **Backend Host & Secret Store Integrity**: `SECRET_KEY`, `AUDIT_HMAC_SECRET`, and `R2_*` credentials reside only in protected backend environment configuration, never in `frontend/` or Git.
3. **PostgreSQL Role Separation in Production**: While local dev uses `trustvault_user`, production deployments execute `backend/scripts/provision_db_roles.sql` as `postgres` so runtime FastAPI connects as `trustvault_app` (non-owner, no `UPDATE`/`DELETE`/`TRUNCATE` on `audit_logs`, no DDL privileges).
4. **Client Device Possession Limits**: Once authorized bytes are delivered to a legitimate `view` or `download` user, TrustVault cannot prevent local screenshots or offline copies on the recipient's device; server controls guarantee zero unauthorized downloads and immediate denial of any subsequent requests after revocation.

---

## 4. Threat Actors

| Actor | Description | Capabilities |
| :--- | :--- | :--- |
| **Anonymous Internet Attacker** | Unauthenticated remote caller | Sends crafted HTTP requests, brute-force logins, CSRF lures, SQLi payloads, and malformed file uploads |
| **Unauthorized User (`Charlie`)** | Authenticated TrustVault user with no share on target documents | Holds valid session/CSRF cookies for their own account; attempts IDOR/BOLA, URL guessing, and unauthorized sharing/deletion/audit reads |
| **Malicious Recipient (`Bob`)** | Authenticated user granted `view` (or revoked) access | Attempts direct `/download` bypasses, re-sharing, permission escalation, or replaying saved `/view` and `/download` URLs post-revocation |
| **XSS / CSRF Context** | Malicious third-party site or uploaded active payload | Attempts cross-origin state changes using victim cookies or inline script execution from viewed documents |
| **Privileged DB / Insider Attacker** | Attacker with direct PostgreSQL access | Attempts `UPDATE`/`DELETE`/`TRUNCATE` on `audit_logs` or silent hash-chain rewriting |

---

## 5. Attack Surfaces

1. **Authentication Endpoints** (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/csrf`): Credential stuffing, timing enumeration, session fixation, CSRF.
2. **Document Ingestion & Metadata** (`/api/documents/upload`, `/api/documents/owned`, `/api/documents/{id}/metadata`, `DELETE /api/documents/{id}`): Malicious uploads, path traversal, oversized payloads, IDOR, R2 credential/path leakage.
3. **Document Delivery Endpoints** (`/api/documents/{id}/view`, `/api/documents/{id}/download`): View-only download bypass, stale URL reuse post-revocation, inline XSS, concurrent revocation races.
4. **Sharing & Permission Endpoints** (`/api/documents/{id}/share`, `/shares`, `/shares/{share_id}`, `/shared-with-me`): Owner-only bypass, cross-document `share_id` IDOR, `owner_id` mass assignment, expired share deadlocks, concurrent share races.
5. **Audit Trail & Database Layer** (`/api/audit/documents/{id}`, `/api/audit/verify`, `/api/audit/me`, `/api/audit/recent`, `/api/audit/admin/summary`, PostgreSQL tables): Unauthorized audit reads, ORM/SQL tampering, chain forks, retry duplicates, SQL injection.

---

## 6. Security Goals Mapping (G1–G5)

| Goal | Security Objective |
| :--- | :--- |
| **G1** | Enforce authentication and prevent unauthorized access to private documents and credentials |
| **G2** | Guarantee immediate permission revocation across all endpoints and URLs |
| **G3** | Strictly enforce `view` vs `download` permissions (`view`-only users cannot download) |
| **G4** | Restrict sharing, permission changes, revocation, and deletion to document owners / authorized admins |
| **G5** | Maintain a complete, concurrency-safe, tamper-evident append-only audit trail |

---

## 7. Detailed Threat Scenarios, Mitigations & Test Evidence

---

### TH-01 — Insecure Direct Object Reference (IDOR)
- **Threat ID:** TH-01 (Maps to: **G1**, **G4**)
- **Threat:** Insecure Direct Object Reference (IDOR)
- **Attack scenario:** An authenticated attacker (`Charlie` or `Bob`) substitutes another document's UUID into `GET /api/documents/{id}/metadata`, `/view`, `/download`, `/api/audit/documents/{id}`, or injects another owner's `share_id` into `PATCH`/`DELETE /api/documents/{attacker_doc_id}/shares/{victim_share_id}`.
- **Impact:** Unauthorized disclosure of confidential documents, audit trails, or modification/revocation of another tenant's shares.
- **Mitigation:** Use non-sequential UUIDv4 primary keys; look up shares strictly by both `(share_id, document_id)` in `ShareRepository.get_by_id_and_document`; enforce backend ownership/share authorization on every request.
- **Backend enforcement:** `AuthorizationService.resolve_document_access`, `AuthorizationService.require_owner_or_admin` (`backend/app/services/authz_service.py`), `ShareRepository.get_by_id_and_document` (`backend/app/repositories/share_repository.py`), `AuditService.list_document_audit_logs` (`backend/app/services/audit_service.py`).
- **Automated test:** `backend/tests/test_security_suite.py::test_g1_g2_g3_g4_g5_comprehensive_security_scenarios`, `backend/tests/test_shares.py::test_recipient_and_unauthorized_user_idor_and_privilege_escalation_blocked`, `backend/tests/test_document_access.py::test_view_only_cannot_download_download_allows_both_and_revocation_blocks_old_urls`.
- **Test result:** **PASSED** (`403 Forbidden` on unauthorized existing IDs; `404 Not Found` on cross-document `share_id` and non-existent UUIDs; verified in `38 passed in 39.29s`).

---

### TH-02 — Broken Object Level Authorization (BOLA)
- **Threat ID:** TH-02 (Maps to: **G1**, **G4**)
- **Threat:** Broken Object Level Authorization (BOLA)
- **Attack scenario:** An authenticated user calls document or audit endpoints directly via `HTTPX` / `curl` bypassing the React UI, or supplies spoofed `X-User-Id` / `user_id` query parameters or `owner_id` JSON fields to act on objects they do not own.
- **Impact:** Unauthorized read, share, modification, or deletion of objects owned by other users.
- **Mitigation:** Derive `actor` strictly from the validated server-side `tv_session` cookie; forbid `owner_id` / `role` / `user_id` via Pydantic `extra="forbid"`; enforce object-level checks in `AuthorizationService` before any repository read or R2 call.
- **Backend enforcement:** `get_current_session` (`backend/app/api/deps.py`), `CreateShareRequest` (`backend/app/schemas/share.py`), `AuthorizationService` (`backend/app/services/authz_service.py`).
- **Automated test:** `backend/tests/test_auth.py::test_login_sets_secure_cookies_stores_hashed_session_and_resolves_me`, `backend/tests/test_shares.py::test_share_validation_owner_id_rejection_and_admin_capability`, `backend/tests/test_security_suite.py::test_g1_g2_g3_g4_g5_comprehensive_security_scenarios`.
- **Test result:** **PASSED** (Spoofed `X-User-Id` / `?user_id=` ignored; `owner_id` payload rejected `422`; unauthorized BOLA calls denied `403` and audited).

---

### TH-03 — Unauthorized Document Downloads
- **Threat ID:** TH-03 (Maps to: **G1**, **G3**)
- **Threat:** Unauthorized Document Downloads (anonymous access, unrelated user, or `view`-only recipient calling `/download`)
- **Attack scenario:** An unauthenticated client, unauthorized user (`Charlie`), or view-only recipient (`Bob` with `permission='view'`) sends `GET /api/documents/{id}/download` directly instead of using the UI.
- **Impact:** Exfiltration of binary document files by users lacking `download` authorization.
- **Mitigation:** Separate `/view` and `/download` endpoints; check `authorize_document_action(..., action="download")` immediately before calling `storage.open_stream()`; deny `access_level == "view"` with `403 Forbidden`; record `DOCUMENT_DOWNLOADED` `DENIED`.
- **Backend enforcement:** `AuthorizationService.authorize_document_action` (`backend/app/services/authz_service.py`), `DocumentService.open_authorized_document_stream` (`backend/app/services/document_service.py`), `download_document` (`backend/app/api/documents.py`).
- **Automated test:** `backend/tests/test_document_access.py::test_view_only_cannot_download_download_allows_both_and_revocation_blocks_old_urls`, `backend/tests/test_security_suite.py::test_g1_g2_g3_g4_g5_comprehensive_security_scenarios`.
- **Test result:** **PASSED** (Anonymous returns `401`; Charlie and `view`-only Bob return `403` without invoking `storage.open_stream`).

---

### TH-04 — Permission Escalation
- **Threat ID:** TH-04 (Maps to: **G3**, **G4**)
- **Threat:** Permission Escalation (`view` recipient upgrading themselves to `download`, or injecting unsupported permissions like `admin`)
- **Attack scenario:** `Bob` (`view` recipient) calls `PATCH /api/documents/{doc_id}/shares/{share_id}` to upgrade himself to `download`, or sends `permission="admin"`, or modifies an expired share.
- **Impact:** Recipient gains download or administrative capabilities not granted by the owner.
- **Mitigation:** Restrict `PATCH /shares/{share_id}` to `owner` or `admin`; restrict `permission` to `Literal["view", "download"]` + PostgreSQL `CHECK (permission IN ('view', 'download'))`; reject expired or revoked share updates.
- **Backend enforcement:** `ShareService.update_share_permission` (`backend/app/services/share_service.py`), `DocumentShare` `ck_document_shares_permission_valid` (`backend/app/models/document_share.py`).
- **Automated test:** `backend/tests/test_shares.py::test_recipient_and_unauthorized_user_idor_and_privilege_escalation_blocked`, `backend/tests/test_db_constraints.py::test_document_share_constraints_and_partial_index`, `backend/tests/test_security_suite.py::test_expired_share_allows_reshare_and_blocks_update`.
- **Test result:** **PASSED** (Recipient `PATCH` returns `403`; invalid permissions return `422` / DB `IntegrityError`; expired share `PATCH` returns `400`).

---

### TH-05 — Unauthorized Sharing
- **Threat ID:** TH-05 (Maps to: **G4**)
- **Threat:** Unauthorized Sharing (non-owner sharing another user's document, recipient re-sharing, or self-sharing)
- **Attack scenario:** `Charlie` attempts `POST /api/documents/{doc_id}/share` on Alice's document, or `Bob` (with `download` access) attempts to re-share Alice's document with `Charlie`, or an owner attempts to share with themselves.
- **Impact:** Uncontrolled propagation of private documents outside owner intent.
- **Mitigation:** Enforce `AuthorizationService.require_owner_or_admin` on `POST /share`; enforce `recipient_id <> owner_id` `CHECK` constraint and PostgreSQL trigger `trg_document_shares_prevent_owner_self_share`.
- **Backend enforcement:** `ShareService.create_share` (`backend/app/services/share_service.py`), `0001_initial.py` (`ck_document_shares_no_self_share`, `trg_document_shares_prevent_owner_self_share`).
- **Automated test:** `backend/tests/test_shares.py::test_recipient_and_unauthorized_user_idor_and_privilege_escalation_blocked`, `backend/tests/test_db_constraints.py::test_document_share_constraints_and_partial_index`, `backend/tests/test_security_suite.py::test_g1_g2_g3_g4_g5_comprehensive_security_scenarios`.
- **Test result:** **PASSED** (Recipient and unauthorized sharing return `403`; self-share returns `400` / DB trigger error).

---

### TH-06 — Unauthorized Revocation
- **Threat ID:** TH-06 (Maps to: **G4**)
- **Threat:** Unauthorized Revocation (and unauthorized deletion of another user's document)
- **Attack scenario:** `Charlie` or `Bob` sends `DELETE /api/documents/{doc_id}/shares/{share_id}` or `DELETE /api/documents/{doc_id}` to disrupt legitimate access or destroy Alice's document.
- **Impact:** Denial of service against authorized collaborators or unauthorized data destruction.
- **Mitigation:** Enforce `AuthorizationService.require_owner_or_admin` + CSRF validation on `DELETE .../shares/{share_id}` and `DELETE /api/documents/{doc_id}`; record `DENIED` audit event on unauthorized attempts.
- **Backend enforcement:** `ShareService.revoke_share` (`backend/app/services/share_service.py`), `DocumentService.delete_document` (`backend/app/services/document_service.py`).
- **Automated test:** `backend/tests/test_shares.py::test_recipient_and_unauthorized_user_idor_and_privilege_escalation_blocked`, `backend/tests/test_security_suite.py::test_g1_g2_g3_g4_g5_comprehensive_security_scenarios`.
- **Test result:** **PASSED** (All unauthorized revocation and delete attempts fail with `403 Forbidden`).

---

### TH-07 — Reuse of Old Document URLs
- **Threat ID:** TH-07 (Maps to: **G2**)
- **Threat:** Reuse of Old Document URLs / Post-Revocation Access
- **Attack scenario:** `Bob` bookmarks `/api/documents/{doc_id}/view`, `/download`, or `/metadata` while authorized, then replays those exact URLs immediately after Alice revokes his share (`DELETE /shares/{share_id}`).
- **Impact:** Continued unauthorized access to confidential files after access revocation.
- **Mitigation:** Zero long-lived presigned R2 URLs and zero public R2 URLs; stream bytes exclusively through FastAPI after `db.expire_all()` + real-time PostgreSQL `DocumentShare` check (`is_active = TRUE AND revoked_at IS NULL`); set `Cache-Control: no-store, private`.
- **Backend enforcement:** `AuthorizationService.resolve_document_access` (`backend/app/services/authz_service.py`), `DocumentService.open_authorized_document_stream` (`backend/app/services/document_service.py`), `0001_initial.py` (`ck_document_shares_revocation_consistency`).
- **Automated test:** `backend/tests/test_document_access.py::test_view_only_cannot_download_download_allows_both_and_revocation_blocks_old_urls`, `backend/tests/test_security_suite.py::test_g1_g2_g3_g4_g5_comprehensive_security_scenarios`.
- **Test result:** **PASSED** (All saved `/view`, `/download`, and `/metadata` URLs return `403` immediately after revocation).

---

### TH-08 — Session Theft
- **Threat ID:** TH-08 (Maps to: **G1**)
- **Threat:** Session Theft, Session Fixation, Expired/Revoked Session Reuse, and DB Token Exposure
- **Attack scenario:** An attacker attempts to steal session tokens via `document.cookie` (XSS), hijack a pre-set session on login (fixation), crack leaked `sessions` rows, or replay expired/logged-out cookies.
- **Impact:** Full account impersonation.
- **Mitigation:** 256-bit CSPRNG opaque tokens (`secrets.token_urlsafe(32)`); stored strictly as HMAC-SHA256 digests (`session_token_hash`); `HttpOnly`, `Secure`, `SameSite=lax` cookies; revoke any incoming prior session token on re-login; enforce `expires_at`, `session_idle_ttl_minutes`, `revoked_at`, and `user.is_active` on every request.
- **Backend enforcement:** `generate_session_token`, `hash_session_token` (`backend/app/core/security.py`), `AuthService.login`, `AuthService.authenticate_session`, `AuthService.logout` (`backend/app/services/auth_service.py`).
- **Automated test:** `backend/tests/test_auth.py::test_login_sets_secure_cookies_stores_hashed_session_and_resolves_me`, `test_logout_csrf_and_session_reuse_rejected`, `test_expired_and_idle_sessions_and_deactivated_user_rejected`, `backend/tests/test_security_suite.py::test_session_fixation_cross_session_csrf_and_sqli_attacks`.
- **Test result:** **PASSED** (`HttpOnly`/`Secure`/`SameSite=lax` verified; hashed DB token != raw cookie; pre-login session revoked; logged-out, expired, idle, and deactivated-user sessions return `401`).

---

### TH-09 — Cross-Site Request Forgery (CSRF)
- **Threat ID:** TH-09 (Maps to: **G4**)
- **Threat:** Cross-Site Request Forgery (CSRF)
- **Attack scenario:** A malicious third-party site submits a cross-origin state-changing request (`POST /logout`, `/upload`, `/share`, `PATCH`, `DELETE`), or an attacker plants their own valid `tv_csrf` cookie in the victim's browser to bypass double-submit validation.
- **Impact:** Victim unwittingly shares, uploads, deletes documents, or logs out.
- **Mitigation:** `SameSite=lax` session cookie + mandatory `X-CSRF-Token` header on all authenticated state-changing endpoints; CSRF token HMAC is cryptographically bound to the authenticated `session.id` (`{nonce}:{session_id}`) and verified with `hmac.compare_digest`.
- **Backend enforcement:** `generate_csrf_token`, `verify_csrf_token` (`backend/app/core/security.py`), `require_csrf` (`backend/app/api/deps.py`).
- **Automated test:** `backend/tests/test_auth.py::test_logout_csrf_and_session_reuse_rejected`, `backend/tests/test_documents.py::test_unauthorized_upload_and_missing_csrf_rejected`, `backend/tests/test_security_suite.py::test_session_fixation_cross_session_csrf_and_sqli_attacks`.
- **Test result:** **PASSED** (Missing, forged, and cross-session CSRF tokens all rejected with `403 CSRF_VALIDATION_FAILED`).

---

### TH-10 — SQL Injection
- **Threat ID:** TH-10 (Maps to: **G1**, **G5**)
- **Threat:** SQL Injection
- **Attack scenario:** An attacker submits SQL injection payloads (`' OR '1'='1`, `' OR 1=1;--@example.com`) into login emails, share recipient emails, or filenames/titles.
- **Impact:** Authentication bypass, cross-tenant data dump, or database tampering.
- **Mitigation:** Exclusive use of SQLAlchemy 2.0 parameterized ORM statements and bound parameters (`text(...).bindparams(...)` / `:param`); strict Pydantic v2 input validation (`extra="forbid"`, regex email validation, UUID path parameter parsing).
- **Backend enforcement:** `LoginRequest`, `RegisterRequest`, `CreateShareRequest` (`backend/app/schemas/`), SQLAlchemy repositories (`backend/app/repositories/`).
- **Automated test:** `backend/tests/test_security_suite.py::test_session_fixation_cross_session_csrf_and_sqli_attacks`.
- **Test result:** **PASSED** (Payloads rejected cleanly with `422` / `404`; zero SQL syntax errors or unintended query results).

---

### TH-11 — Malicious File Uploads
- **Threat ID:** TH-11 (Maps to: **G1**)
- **Threat:** Malicious File Uploads (executables, HTML/SVG XSS, spoofed MIME types, polyglots, oversized DoS payloads)
- **Attack scenario:** An attacker uploads `malware.exe`, `xss.html`, an HTML payload disguised as `spoofed.pdf` (`application/pdf`), an executable `MZ` header disguised as `.png`, an empty file, or a payload exceeding `MAX_UPLOAD_SIZE_BYTES`.
- **Impact:** Stored XSS, malware distribution, or backend OOM / disk exhaustion.
- **Mitigation:** Chunked streaming size cap (`413 Payload Too Large` before full buffering); strict extension-to-MIME allowlist (`.pdf`, `.png`, `.jpg`, `.jpeg`, `.txt`, `.docx`, `.xlsx`); binary magic-byte + OOXML ZIP structure inspection; `X-Content-Type-Options: nosniff`; `Content-Security-Policy: default-src 'none'; sandbox` on `/view` & `/download`.
- **Backend enforcement:** `_read_bounded_upload` (`backend/app/api/documents.py`), `validate_and_inspect_upload` (`backend/app/utils/file_validation.py`).
- **Automated test:** `backend/tests/test_documents.py::test_upload_validates_extension_mime_magic_bytes_and_path_traversal`, `test_oversized_upload_rejected_with_413`.
- **Test result:** **PASSED** (Spoofed/disallowed/empty uploads rejected `400`; oversized upload rejected `413` before storage call).

---

### TH-12 — Path Traversal
- **Threat ID:** TH-12 (Maps to: **G1**)
- **Threat:** Path Traversal & Filename / Header Injection
- **Attack scenario:** An attacker uploads files named `../../etc/passwd.txt`, `..\windows\win.txt`, `null%00byte.txt`, `null\x00byte.txt`, `crlf\r\ninjection.txt`, or `evil;filename=x.txt` to escape storage directories, overwrite other users' objects, or inject `Content-Disposition` headers.
- **Impact:** Arbitrary file overwrite, cross-user file corruption, or HTTP response splitting.
- **Mitigation:** Reject `..`, `\x00`, `%00`, `\r`, `\n`, and `;` in `sanitize_filename()`; strip non-allowlisted chars for display metadata only; construct R2 `storage_key` solely from server-generated UUIDs (`documents/{owner_id}/{document_id}`).
- **Backend enforcement:** `sanitize_filename` (`backend/app/utils/file_validation.py`), `DocumentService.upload_document` (`backend/app/services/document_service.py`).
- **Automated test:** `backend/tests/test_documents.py::test_upload_validates_extension_mime_magic_bytes_and_path_traversal`, `test_duplicate_filenames_and_ownership_private_by_default`.
- **Test result:** **PASSED** (Traversal/null-byte/CRLF/semicolon filenames rejected `400`; duplicate filenames receive distinct UUID keys without overwriting).

---

### TH-13 — Audit-Log Tampering
- **Threat ID:** TH-13 (Maps to: **G5**)
- **Threat:** Audit-Log Tampering (Application-level `UPDATE`, SQL `UPDATE`, Hash Forgery, or Chain Break)
- **Attack scenario:** Malicious code attempts ORM mutation (`entry.action = 'tampered'`, `update(AuditLog)`), or a DB attacker runs `UPDATE audit_logs`, or disables triggers to alter payload/break `previous_hash` or rewrite hashes without `AUDIT_HMAC_SECRET`.
- **Impact:** Undetected alteration of forensic security logs.
- **Mitigation:** SQLAlchemy ORM listeners (`before_update`, `Session.before_flush`, `Session.do_orm_execute`) raise `PermissionError`; PostgreSQL row trigger `trg_audit_logs_prevent_update_delete` blocks SQL `UPDATE`; deterministic canonical JSON + external `AUDIT_HMAC_SECRET` HMAC-SHA256 chaining; `db.expire_all()` in `verify_chain()`; no audit mutation HTTP endpoints exist.
- **Backend enforcement:** `AuditLog` ORM guards (`backend/app/models/audit_log.py`), `0001_initial.py` trigger, `AuditChainService.verify_chain` (`backend/app/services/audit_chain.py`), `api/audit.py` (read-only).
- **Automated test:** `backend/tests/test_audit_api.py::test_tamper_detection_for_modified_deleted_missing_and_broken_chain`, `test_all_ten_canonical_events_and_authorization_rules`, `backend/tests/test_audit_chain.py::test_audit_logs_prevent_app_level_and_db_level_mutations`, `test_audit_chain_linkage_hmac_and_anchor`.
- **Test result:** **PASSED** (ORM `UPDATE` raises `PermissionError`; SQL `UPDATE` blocked by trigger; simulated trigger-disabled modification & broken `previous_hash` detected by `verify_chain()` with exact `first_broken_sequence`; mutation HTTP verbs return `405`).

---

### TH-14 — Audit-Log Deletion
- **Threat ID:** TH-14 (Maps to: **G5**)
- **Threat:** Audit-Log Deletion / Truncation / Cascading Delete Collision
- **Attack scenario:** An attacker attempts ORM `db.delete(entry)`, bulk `delete(AuditLog)`, SQL `DELETE FROM audit_logs`, `TRUNCATE TABLE audit_logs`, deleting a referenced `User`/`Document` (`ON DELETE SET NULL`), or disabling triggers to delete genesis/middle/tail rows.
- **Impact:** Erasure of evidence showing unauthorized access or tampering.
- **Mitigation:** ORM `before_delete` + `before_flush` + `do_orm_execute` guards; PostgreSQL triggers `trg_audit_logs_prevent_update_delete` (`BEFORE DELETE`) and `trg_audit_logs_prevent_truncate` (`BEFORE TRUNCATE`); `ON DELETE RESTRICT` FKs on `actor_id` and `document_id`; `REVOKE UPDATE, DELETE, TRUNCATE ... FROM PUBLIC` and `trustvault_app`; external `AuditChainAnchor` reconciliation catches tail deletions.
- **Backend enforcement:** `AuditLog` (`backend/app/models/audit_log.py`), `0001_initial.py`, `AuditChainService.verify_chain(..., expected_anchor=...)` (`backend/app/services/audit_chain.py`).
- **Automated test:** `backend/tests/test_audit_chain.py::test_audit_logs_prevent_app_level_and_db_level_mutations`, `backend/tests/test_db_constraints.py::test_audit_foreign_keys_restrict_deletion`, `backend/tests/test_audit_api.py::test_tamper_detection_for_modified_deleted_missing_and_broken_chain`.
- **Test result:** **PASSED** (`DELETE` and `TRUNCATE` blocked; user/doc deletion restricted by FK; simulated trigger-disabled genesis/middle/tail deletions detected by `verify_chain` + `expected_anchor`).

---

### TH-15 — Race Conditions
- **Threat ID:** TH-15 (Maps to: **G2**, **G4**, **G5**)
- **Threat:** Race Conditions (Concurrent Audit Chain Forking, Concurrent Revocation vs Download, Concurrent Duplicate Share Creation)
- **Attack scenario:**
  1. Two simultaneous requests read the same audit tail `entry_hash` and fork `audit_logs`.
  2. Two concurrent share requests race to create duplicate active shares for the same `(document_id, recipient_id)`.
  3. Recipient downloads concurrently while owner revokes access.
- **Impact:** Split/corrupted audit chain, duplicate conflicting active permissions, or post-revocation download race.
- **Mitigation:** PostgreSQL transaction-scoped advisory lock `pg_advisory_xact_lock(741928374610293847)` + monotonic `audit_logs_sequence_number_seq`; partial unique index `uq_document_shares_active` (`WHERE is_active = TRUE`); `FOR SHARE` row lock in `AuthorizationService.resolve_document_access()`.
- **Backend enforcement:** `AuditChainService.append_event` (`backend/app/services/audit_chain.py`), `AuthorizationService.resolve_document_access` (`backend/app/services/authz_service.py`), `0001_initial.py` (`uq_document_shares_active`).
- **Automated test:** `backend/tests/test_audit_chain.py::test_concurrent_audit_writes_do_not_fork_chain` (16 concurrent writes across 8 threads), `backend/tests/test_db_constraints.py::test_concurrent_share_creation_enforces_single_active_share`, `backend/tests/test_security_suite.py::test_concurrent_revocation_and_download_access`.
- **Test result:** **PASSED** (16 concurrent audit writes yielded 16 distinct monotonic sequences and intact HMAC chain; concurrent share race yielded 1 created + 1 `IntegrityError` conflict; concurrent revocation + download completed cleanly with `403` post-revocation).

---

### TH-16 — Storage Credential Exposure
- **Threat ID:** TH-16 (Maps to: **G1**)
- **Threat:** Storage Credential Exposure (Cloudflare R2 Keys, Bucket Names, or Internal Keys Leaked to Frontend or API Responses)
- **Attack scenario:** Frontend bundle inspection, API response inspection (`/upload`, `/owned`, `/metadata`, `/shared-with-me`), error message probing, or structured log scraping exposes `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `storage_key`, or public/presigned R2 URLs.
- **Impact:** Direct attacker read/write/delete access to the entire Cloudflare R2 bucket, bypassing all backend authorization.
- **Mitigation:** R2 credentials loaded strictly in `backend/app/core/config.py` using `SecretStr`; `storage_key` and `storage_bucket` excluded from `DocumentMetadataResponse` and `SharedWithMeItemResponse`; log sanitizer redacts `r2_access_key_id`, `r2_secret_access_key`, `database_url`, `secret_key`, and tokens; centralized error handler masks internal R2 exceptions behind generic `StorageError`.
- **Backend enforcement:** `Settings` (`backend/app/core/config.py`), `sanitize_log_data` (`backend/app/core/logging.py`), `R2StorageClient` (`backend/app/storage/r2_client.py`), `DocumentMetadataResponse` (`backend/app/schemas/document.py`), `SharedWithMeItemResponse` (`backend/app/schemas/share.py`).
- **Automated test:** `backend/tests/test_documents.py::test_duplicate_filenames_and_ownership_private_by_default`, `test_storage_failure_and_db_failure_compensating_rollback`, `backend/tests/test_shares.py::test_share_lifecycle_audit_counts_and_immediate_revocation`, plus live `R2StorageClient` smoke checks (`put_object`, `open_stream`, `delete_object`).
- **Test result:** **PASSED** (`storage_key`, `storage_bucket`, and `r2` absent from all tested JSON responses; R2 errors return sanitized `502 STORAGE_ERROR`).

---

### TH-17 — Privilege Escalation
- **Threat ID:** TH-17 (Maps to: **G1**, **G4**)
- **Threat:** Privilege Escalation (Role Mass Assignment on Registration, Non-Admin Accessing Admin Endpoints, Deactivated User Retaining Access, Admin Oversight Abuse)
- **Attack scenario:** An attacker passes `"role": "admin"` in `POST /api/auth/register`, or a normal user calls `GET /api/audit/verify`, `GET /api/audit/recent`, or `GET /api/audit/admin/summary`, or a deactivated user (`is_active=false`) reuses an active session cookie.
- **Impact:** Full administrative takeover, global audit exposure, or unauthorized access by terminated users.
- **Mitigation:** `RegisterRequest` uses `extra="forbid"` and `AuthService.register` hardcodes `role="user"`; `AuditService` enforces `actor.role == "admin"` on `/verify`, `/recent`, `/admin/summary`; `AuthService.authenticate_session` and `AuthorizationService` verify `user.is_active is True` on every request; every admin document access records `admin_access: true` in `audit_logs.metadata` and is toggleable via `ALLOW_ADMIN_DOCUMENT_ACCESS`.
- **Backend enforcement:** `RegisterRequest` (`backend/app/schemas/auth.py`), `AuthService.authenticate_session` (`backend/app/services/auth_service.py`), `AuditService` (`backend/app/services/audit_service.py`), `AuthorizationService` (`backend/app/services/authz_service.py`).
- **Automated test:** `backend/tests/test_auth.py::test_register_hashes_password_with_argon2id_and_blocks_mass_assignment`, `test_expired_and_idle_sessions_and_deactivated_user_rejected`, `backend/tests/test_audit_api.py::test_all_ten_canonical_events_and_authorization_rules`, `backend/tests/test_document_access.py::test_admin_document_access_policy_and_mandatory_auditing`.
- **Test result:** **PASSED** (Role injection rejected `422`; non-admin admin-API calls return `403`; deactivated user session returns `401`; admin document access audited with `admin_access: true` and denied `403` when `allow_admin_document_access=False`).

---

## 8. Known Limitations & Operational Caveats

1. **Test Storage Isolation vs. Live R2 in Pytest**: The `38`-test `pytest` suite runs against real **PostgreSQL 19.0** (`trustvault_db` disposable schemas) using an in-memory `StorageBackend` implementation (`_RedTeamStorage` / `InMemoryTestStorage` / `_TrackingStreamStorage`) so automated runs do not pollute the production `trustvault-private` R2 bucket. Live R2 `put_object`, `open_stream`, and `delete_object` were verified separately via `R2StorageClient` smoke checks outside the sandbox.
2. **PostgreSQL Role Separation in Local Dev**: The local database user `trustvault_user` lacks `SUPERUSER`/`CREATEROLE`, so production deployments must run `backend/scripts/provision_db_roles.sql` as `postgres` to separate `trustvault_admin` (DDL) from `trustvault_app` (least-privilege runtime DML) and execute periodic external anchoring (`GET /api/audit/verify` → external WORM storage) to detect tail truncation by a compromised superuser.
3. **Single-Process In-Memory Rate Limiter**: `SlidingWindowRateLimiter` operates in-process; horizontal multi-worker deployments require a shared Redis store so rate limits apply globally across workers.
4. **No Malware/Antivirus Scanning Engine**: Uploads undergo extension, MIME, magic-byte, and OOXML ZIP inspection plus safe download headers (`nosniff`, `CSP: sandbox`), but no ClamAV/AV scanner is integrated yet.
5. **Post-Delivery Client Capture**: Once content is legitimately streamed to an authorized `view` or `download` recipient, no backend mechanism can retract locally cached screenshots or saved files; TrustVault enforces zero unauthorized downloads and immediate denial of all subsequent requests post-revocation.
6. **End-to-End Browser Suite Pending**: `@playwright/test` and `frontend/playwright.config.ts` are installed and `npm run build` / `oxlint` pass with zero errors, but Playwright browser binaries (`npx playwright install`) and automated E2E browser `.spec.ts` workflows have not yet been executed against the running frontend + backend pair.
