# TrustVault Security Design

## 1. Security Objectives

TrustVault is designed around **defense in depth**, **fail-closed authorization**, and **zero client trust**:

1. Protect user credentials with memory-hard hashing (**Argon2id**).
2. Enforce revocable, server-side **opaque session tokens** stored strictly as cryptographic hashes.
3. Enforce **per-request backend authorization** on every document and permission endpoint.
4. Guarantee **immediate permission revocation** with zero stale presigned URLs or client caches.
5. Isolate **private Cloudflare R2** object storage behind the FastAPI backend.
6. Maintain a tamper-evident **audit trail** and sanitized structured logging.

---

## 2. Authentication & Password Security

### 2.1 Argon2id Password Hashing
- Passwords are hashed using **Argon2id** (via `argon2-cffi` / `pwdlib[argon2]`), which resists both GPU cracking and side-channel attacks.
- Baseline OWASP-aligned parameters (configurable via environment variables):
  - `ARGON2_TIME_COST = 3`
  - `ARGON2_MEMORY_COST = 65536` (64 MiB)
  - `ARGON2_PARALLELISM = 1` (or `2` depending on worker CPU budget)
  - Minimum 16-byte cryptographic random salt per password (handled automatically by Argon2id).
- **Transparent Re-hashing**: On successful login, `check_needs_rehash()` upgrades older parameter sets automatically.
- **Enumeration Resistance**: Login executes a dummy Argon2id verification against a constant precomputed hash when the email does not exist, keeping response timing uniform and returning an identical generic `401 Invalid credentials` error.

### 2.2 Brute-Force & Lockout Controls
- Failed logins increment `users.failed_login_attempts`.
- Exceeding `AUTH_MAX_FAILED_ATTEMPTS` (default `5`) sets `users.locked_until` using an exponential or fixed cooldown window (e.g., 15 minutes).
- IP-based rate limiting protects `/auth/login`, `/auth/register`, and `/documents/*` endpoints.

---

## 3. Server-Side Sessions & Cookie Hardening

### 3.1 Token Generation & Storage
- On login, the backend generates a 256-bit cryptographically random opaque token using `secrets.token_urlsafe(32)`.
- The raw token is transmitted **only** in the `Set-Cookie` header.
- The backend computes `SHA-256(raw_token)` (or HMAC-SHA256 keyed with `SESSION_HASH_PEPPER`) and stores **only** the digest in `sessions.token_hash`.
- Even with full read access to the PostgreSQL `sessions` table, an attacker cannot reconstruct valid session cookies.

### 3.2 Cookie Security Attributes
- `HttpOnly`: Prevents JavaScript (`document.cookie`) from reading the session token (mitigates XSS token theft).
- `Secure`: Ensures transmission over HTTPS only (disabled only in explicit local non-TLS dev config if `ENVIRONMENT=development` and `COOKIE_SECURE=false`).
- `SameSite=Lax`: Blocks cross-site POST/PATCH/DELETE cookie submission while allowing top-level navigation.
- `Path=/`: Scoped cleanly to the application.

### 3.3 Session Lifecycle
- **Absolute Lifetime**: Hard expiry at `created_at + SESSION_ABSOLUTE_TTL_SECONDS` (e.g., 24 hours).
- **Idle Timeout**: Session rejected if `now() - last_seen_at > SESSION_IDLE_TTL_SECONDS` (e.g., 2 hours).
- **Session Rotation**: New session token generated upon login; old session invalidated on password change or explicit logout.
- **Global Revocation**: `POST /auth/logout-all` sets `revoked_at = now()` on all active sessions for the user.

### 3.4 CSRF Protection
- Although `SameSite=Lax` mitigates many CSRF vectors, state-changing routes (`POST`, `PATCH`, `PUT`, `DELETE`) additionally enforce an explicit CSRF token via `X-CSRF-Token` validated using `hmac.compare_digest` against a session-bound/signed CSRF cookie (`tv_csrf`, readable by the SPA on the same origin) or server-stored session CSRF secret.

---

## 4. Authorization & Immediate Revocation

### 4.1 Backend Enforcement Invariant
- All authorization checks run inside `AuthorizationService` on the backend.
- Every endpoint touching a document (`GET /documents/{id}`, `GET /documents/{id}/download`, `PATCH /documents/{id}`, `DELETE /documents/{id}`, permission endpoints, and document audit logs) queries PostgreSQL for the current state of `documents` and `document_permissions` **on that request**.
- **No Trust in Request Claims**: User IDs or roles in request bodies/query parameters are never trusted for access decisions; the actor is always derived from the validated server-side session.

### 4.2 Immediate Revocation Guarantee
- **Why no long-lived presigned URLs?** A presigned S3/R2 URL is a bearer capability that remains valid until its signature expires, even after a user's permission is revoked in PostgreSQL.
- **TrustVault Delivery Model**:
  1. Client calls `GET /api/documents/{id}/view` (`Content-Disposition: inline`) or `GET /api/documents/{id}/download` (`Content-Disposition: attachment`) with its `HttpOnly` session cookie.
  2. Backend authenticates the session (`revoked_at IS NULL` and not expired).
  3. Backend clears SQLAlchemy identity-map cache (`db.expire_all()`) and queries PostgreSQL `documents` (`deleted_at IS NULL`) and `document_shares` (`is_active = TRUE AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`) immediately before streaming.
  4. `view`-only recipients are permitted on `/view` and strictly denied (`403 Forbidden`) on `/download`.
  5. Only after verification succeeds does the backend open a private R2 `GetObject` stream and relay bytes to the client, writing **exactly one** audit entry (`DOCUMENT_VIEW` or `DOCUMENT_DOWNLOAD`).
  6. If the owner revokes permission via `DELETE /api/documents/{id}/shares/{share_id}` at `t=0`, any subsequent request at `t=0 + 1ms` immediately fails the DB check and never touches R2.
- Response headers include `Cache-Control: no-store, private` and `X-Content-Type-Options: nosniff` so neither browsers nor intermediate proxies cache or MIME-sniff protected document contents.

### 4.3 Administrative Access Policy
- Active administrators (`users.role == 'admin'` and `users.is_active == TRUE`) are authorized by `AuthorizationService` to view, download, or manage shares on active documents **only when** `ALLOW_ADMIN_DOCUMENT_ACCESS=true` (enabled by default for compliance/incident oversight).
- When `ALLOW_ADMIN_DOCUMENT_ACCESS=false`, administrators cannot read/download documents they do not own or have an explicit share for (`403 Forbidden`).
- **Mandatory Admin Auditing**: Every administrative document view, download, or metadata read records `admin_access: true` and `access_level: "admin"` inside the tamper-evident `audit_logs.metadata` payload.

### 4.4 Information Leakage Prevention (403 vs. 404)
- Unauthenticated requests always return `401`. Non-existent or soft-deleted document UUIDs return `404 Not Found`; existing documents without active permission return `403 Forbidden` and emit a `DENIED` audit record.

---

## 5. Private Cloudflare R2 Storage Security

- **Private Bucket Only**: Public bucket access, R2.dev public URLs, and anonymous bucket policies are disabled.
- **Credential Isolation**: R2 API tokens (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`) are loaded strictly by the backend and restricted via Cloudflare IAM to **Object Read / Write / Delete** on the single TrustVault bucket.
- **Opaque Storage Keys**: Files are stored under `documents/{owner_id}/{document_id}` (UUIDs only). User-supplied filenames are **never** joined into filesystem paths or R2 object keys, eliminating path traversal (`../`) and key collision attacks.
- **No Public Local Directories**: Uploaded files are never saved to any static/public directory on the web server.

---

## 6. File Upload & Download Hardening

- **Size Limits**: `MAX_UPLOAD_SIZE_BYTES` (e.g., 25 MiB default) enforced while streaming the upload, aborting early before buffering huge payloads into memory.
- **Content-Type & Magic Byte Inspection**:
  - Do not trust client-provided `Content-Type` headers alone.
  - Inspect file signatures (magic bytes) against an explicit allowlist (e.g., PDF, PNG, JPEG, plain text, DOCX/XLSX ZIP containers) and reject executable binaries (`application/x-dosexec`, ELF, shell scripts) and active web scripts (`text/html`, `image/svg+xml` unless forced to download with `nosniff`).
- **Safe Download Headers**:
  - `Content-Disposition: attachment; filename="<sanitized_ascii_filename>"` forces download rather than inline browser execution (neutralizing Stored XSS via uploaded HTML/SVG/PDF).
  - `X-Content-Type-Options: nosniff` prevents MIME sniffing by browsers.
- **Integrity Verification**: SHA-256 checksum computed during upload ingestion and stored in `documents.sha256_checksum`.

---

## 7. Security Headers, CORS & Input Validation

- **CORS**: Strict origin allowlist (`CORS_ALLOWED_ORIGINS` from env; never `*` when `allow_credentials=True`).
- **Security Headers** (via FastAPI middleware / reverse proxy):
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (in HTTPS production)
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Content-Security-Policy`: Restrictive CSP for API and frontend assets.
- **Input Validation**: Strict Pydantic v2 schemas (`extra="forbid"`) reject unexpected fields and enforce string length bounds.

---

## 8. Logging, Auditing & Error Handling

- **Audit Trail**: Every security-sensitive action (auth success/failure, upload, metadata view, download, update, delete, permission grant/update/revoke, denied access) is written to `audit_logs`.
- **Log Hygiene**: Structured JSON logs omit `password`, `password_hash`, `tv_session` cookie, `X-CSRF-Token`, and R2 secrets.
- **Centralized Exception Handling**: Stack traces and SQL/R2 internals are logged server-side with `request_id` and never returned in HTTP error bodies.
