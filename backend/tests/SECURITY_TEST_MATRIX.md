# TrustVault Security & End-to-End Test Matrix

## Testing Stack

| Tool | Scope | Location |
| :--- | :--- | :--- |
| **Pytest** | Backend security, authorization, session, and database logic | `backend/tests/` |
| **HTTPX** | Direct ASGI/HTTP API requests (`httpx.AsyncClient`) | `backend/tests/` |
| **Playwright** | Complete browser workflows (auth, upload, sharing, revocation, audit UI) | `frontend/tests/e2e/` (Phase 3+) |

---

## Mandatory Security Test Scenarios

Every security requirement below must be covered by real automated tests (no mock auth/authz) as the corresponding services and endpoints are implemented:

| # | Security Scenario | Pytest / HTTPX Verification | Playwright E2E Verification |
| :--- | :--- | :--- | :--- |
| **1** | **Unauthorized document access** | Unauthenticated (`401`) and unrelated authenticated user (`403`/`404`) requests to `GET /documents/{id}`, `GET /documents/{id}/download`, `PATCH /documents/{id}`, and `DELETE /documents/{id}` are denied and audited. | User B navigating directly to User A's document URL sees an access-denied/not-found state with no content or download link exposed. |
| **2** | **View-only user attempting downloads** | User with `viewer` role can view metadata (`200`), but `GET /documents/{id}/download` is strictly denied (`403 Forbidden`) and logged as `DENIED`. | Shared `viewer` user sees view-only UI without download access; direct download navigation fails cleanly. |
| **3** | **Revoked user reusing old document IDs** | After owner calls `DELETE /documents/{id}/permissions/{perm_id}`, any subsequent `GET /documents/{id}`, `GET /documents/{id}/download`, or `PATCH /documents/{id}` by the revoked user with the saved `document_id` fails immediately (`403`/`404`). | User A revokes User B's access while User B is logged in; User B's subsequent refresh or direct navigation to the old document URL fails immediately. |
| **4** | **Unauthorized sharing and revocation** | `viewer`, `editor`, or unrelated user attempting `GET/POST/PATCH/DELETE /documents/{id}/permissions*` is rejected (`403`/`404`); owner sharing with self is rejected (`400`). | Non-owner UI hides/blocks share management, and forged API calls fail with `403`. |
| **5** | **Audit-log modification attempts** | Verify no API routes exist for `POST/PATCH/PUT/DELETE /audit*` (`404`/`405`) and DB/service layer enforces append-only audit semantics (no mutation or deletion of `audit_logs` rows). | Audit log view in UI is strictly read-only; unauthorized users cannot view another owner's document audit logs. |
| **6** | **Session expiration** | Expired (`expires_at <= now()`), idle-timed-out (`last_seen_at` past idle TTL), and revoked (`revoked_at IS NOT NULL` after `/logout` or `/logout-all`) session cookies return `401` on protected endpoints. | Expired/logged-out session redirects user to `/login` and blocks protected actions. |
| **7** | **File upload validation** | Oversized uploads (`413`), disallowed extensions/MIME types or spoofed magic bytes (`400`), empty files (`400`), and path-traversal filenames (`../../evil.html`) are rejected or sanitized safely (`storage_key` remains opaque UUID). | Uploading an invalid file type or oversized file displays a clear validation error and does not create a document entry. |
