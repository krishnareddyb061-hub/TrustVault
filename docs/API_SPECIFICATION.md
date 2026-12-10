# TrustVault API Specification

## 1. Conventions & General Rules

- **Base Path**: `/api/v1`
- **Content Type**: `application/json` (except `POST /api/v1/documents` which uses `multipart/form-data`, and `GET /api/v1/documents/{document_id}/download` which returns an octet-stream/file response).
- **Authentication**: Server-side opaque session token transmitted via an `HttpOnly`, `Secure`, `SameSite=Lax` cookie (`tv_session`).
- **CSRF Protection**: State-changing authenticated endpoints (`POST`, `PATCH`, `PUT`, `DELETE`) require an `X-CSRF-Token` header matching the CSRF token issued via `GET /api/v1/auth/csrf` or bound to the session (see `SECURITY_DESIGN.md`).
- **Identifiers**: All resource IDs are UUIDv4 strings.
- **Error Envelope**: All `4xx` and `5xx` errors return:
  ```json
  {
    "error": {
      "code": "ERROR_CODE",
      "message": "Human-readable safe description.",
      "request_id": "2c8d0c7e-9c31-4f42-b91e-1d0a8a3d5a12"
    }
  }
  ```

### Standard HTTP Status Codes

| Status | Error Code | Meaning |
| :--- | :--- | :--- |
| `400` | `BAD_REQUEST` / `VALIDATION_ERROR` | Malformed input, invalid file type, or schema violation |
| `401` | `AUTHENTICATION_REQUIRED` / `INVALID_CREDENTIALS` | Missing, expired, or revoked session, or bad login credentials |
| `403` | `AUTHORIZATION_DENIED` / `CSRF_VALIDATION_FAILED` | Authenticated user lacks required permission or CSRF check failed |
| `404` | `RESOURCE_NOT_FOUND` | Document, user, or permission not found (or intentionally masked) |
| `409` | `CONFLICT` | Duplicate email or active permission already exists |
| `413` | `PAYLOAD_TOO_LARGE` | Uploaded file exceeds `MAX_UPLOAD_SIZE_BYTES` |
| `429` | `RATE_LIMIT_EXCEEDED` | Brute-force or API rate limit triggered |
| `500` | `INTERNAL_SERVER_ERROR` | Unexpected failure (details logged server-side only) |

---

## 2. Health & System Endpoints

### `GET /api/v1/health`
Liveness/readiness check (unauthenticated). Does not expose secrets, stack versions, or internal R2 details.
- **Response `200 OK`**:
  ```json
  {
    "status": "ok",
    "database": "connected"
  }
  ```

---

## 3. Authentication Endpoints (`/api/v1/auth`)

### `GET /api/v1/auth/csrf`
Issues or returns the double-submit/session-bound CSRF token for SPA initialization.
- **Auth**: Optional (recommended for login/register/authenticated state changes).
- **Response `200 OK`**:
  ```json
  {
    "csrf_token": "<opaque-random-token>"
  }
  ```

### `POST /api/v1/auth/register`
Creates a new user account with an Argon2id-hashed password.
- **Auth**: Unauthenticated.
- **Request Body**:
  ```json
  {
    "email": "alice@example.com",
    "full_name": "Alice Mercer",
    "password": "StrongPassphrase!2026"
  }
  ```
- **Validation**:
  - `email`: valid RFC email, normalized lowercase.
  - `password`: minimum 12 characters, maximum 128 characters (checked against common breached/weak password policy).
- **Response `201 Created`**:
  ```json
  {
    "user": {
      "id": "8e1f2c3a-...",
      "email": "alice@example.com",
      "full_name": "Alice Mercer",
      "created_at": "2026-12-07T07:00:00Z"
    }
  }
  ```
- **Audit**: Logs `AUTH_REGISTER` (`SUCCESS` / `FAILURE`).

### `POST /api/v1/auth/login`
Verifies email + Argon2id password hash, creates a server-side session in PostgreSQL, and sets the `HttpOnly` session cookie.
- **Auth**: Unauthenticated.
- **Security Controls**: Constant-time user-lookup/dummy-hash fallback to resist email enumeration; lockout after repeated failures; rotates session token on login.
- **Request Body**:
  ```json
  {
    "email": "alice@example.com",
    "password": "StrongPassphrase!2026"
  }
  ```
- **Response `200 OK`** (`Set-Cookie: tv_session=<raw_token>; HttpOnly; Secure; SameSite=Lax; Path=/`):
  ```json
  {
    "user": {
      "id": "8e1f2c3a-...",
      "email": "alice@example.com",
      "full_name": "Alice Mercer"
    },
    "session": {
      "id": "19a4b7d2-...",
      "expires_at": "2026-12-08T07:00:00Z"
    }
  }
  ```
- **Audit**: Logs `AUTH_LOGIN` (`SUCCESS` or `FAILURE`).

### `POST /api/v1/auth/logout`
Revokes the current session (`revoked_at = now()`) and clears the session cookie.
- **Auth**: Required (`tv_session` + `X-CSRF-Token`).
- **Response `204 No Content`** (`Set-Cookie: tv_session=; Max-Age=0; ...`).
- **Audit**: Logs `AUTH_LOGOUT` (`SUCCESS`).

### `POST /api/v1/auth/logout-all`
Revokes **all** active sessions belonging to the authenticated user.
- **Auth**: Required (`tv_session` + `X-CSRF-Token`).
- **Response `204 No Content`**.
- **Audit**: Logs `AUTH_LOGOUT_ALL` (`SUCCESS`).

### `GET /api/v1/auth/me`
Returns the authenticated user profile and current session metadata.
- **Auth**: Required.
- **Response `200 OK`**:
  ```json
  {
    "user": {
      "id": "8e1f2c3a-...",
      "email": "alice@example.com",
      "full_name": "Alice Mercer",
      "created_at": "2026-12-07T07:00:00Z"
    },
    "session": {
      "id": "19a4b7d2-...",
      "created_at": "2026-12-07T07:00:00Z",
      "last_seen_at": "2026-12-07T07:05:00Z",
      "expires_at": "2026-12-08T07:00:00Z"
    }
  }
  ```

---

## 4. Document Management Endpoints (`/api/v1/documents`)

Every document endpoint verifies the user's session and delegates authorization to `AuthorizationService` on each request.

### `POST /api/v1/documents`
Uploads a new document to private Cloudflare R2 via the backend and records metadata in PostgreSQL.
- **Auth**: Required + CSRF.
- **Request (`multipart/form-data`)**:
  - `file`: Binary file upload (validated against `MAX_UPLOAD_SIZE_BYTES` and allowlisted MIME/magic bytes).
  - `title` (optional string): Display title; defaults to sanitized original filename.
- **Response `201 Created`**:
  ```json
  {
    "id": "d290f1ee-...",
    "owner_id": "8e1f2c3a-...",
    "title": "Q4 Security Audit.pdf",
    "original_filename": "q4_security_audit.pdf",
    "content_type": "application/pdf",
    "size_bytes": 245812,
    "sha256_checksum": "e3b0c44298fc...",
    "role": "owner",
    "created_at": "2026-12-07T07:10:00Z",
    "updated_at": "2026-12-07T07:10:00Z"
  }
  ```
- **Note**: R2 `storage_bucket` and `storage_key` are internal implementation details and are **never** returned in API responses.
- **Audit**: Logs `DOCUMENT_UPLOAD` (`SUCCESS` / `FAILURE`).

### `GET /api/v1/documents`
Lists documents accessible to the authenticated user (owned or actively shared and non-expired).
- **Auth**: Required.
- **Query Params**:
  - `scope`: `all` (default) | `owned` | `shared`
  - `limit`: integer (`1..100`, default `20`)
  - `offset`: integer (`>= 0`, default `0`)
- **Response `200 OK`**:
  ```json
  {
    "items": [
      {
        "id": "d290f1ee-...",
        "owner_id": "8e1f2c3a-...",
        "title": "Q4 Security Audit.pdf",
        "original_filename": "q4_security_audit.pdf",
        "content_type": "application/pdf",
        "size_bytes": 245812,
        "role": "owner",
        "created_at": "2026-12-07T07:10:00Z",
        "updated_at": "2026-12-07T07:10:00Z"
      }
    ],
    "total": 1,
    "limit": 20,
    "offset": 0
  }
  ```

### `GET /api/v1/documents/{document_id}`
Retrieves metadata for a single document after backend permission verification (`owner`, `download`, or `view`).
- **Auth**: Required.
- **Response `200 OK`**: Single document metadata object (same schema as list item + `checksum_sha256`).
- **Audit**: Logs `DOCUMENT_VIEW_METADATA` (`SUCCESS` / `DENIED`).

### `GET /api/v1/documents/{document_id}/download`
Streams the document bytes directly from private Cloudflare R2 through the FastAPI backend.
- **Auth**: Required.
- **Authorization**: Checked immediately before opening the R2 stream (`owner` or `download` only; `view` view-only users are denied with `403 Forbidden`). Revoked permissions fail immediately with `403` / `404`.
- **Response Headers**:
  - `Content-Type`: Server-verified MIME type (or `application/octet-stream` for potentially active content)
  - `Content-Disposition`: `attachment; filename="<sanitized_filename>"`
  - `X-Content-Type-Options`: `nosniff`
  - `Cache-Control`: `no-store, private`
- **Response `200 OK`**: Binary byte stream.
- **Audit**: Logs `DOCUMENT_DOWNLOAD` (`SUCCESS` / `DENIED`).

### `PATCH /api/v1/documents/{document_id}`
Updates mutable document metadata (e.g., `title`). **Owner-only.**
- **Auth**: Required + CSRF.
- **Request Body**:
  ```json
  {
    "title": "Q4 Security Audit - Final.pdf"
  }
  ```
- **Response `200 OK`**: Updated document metadata object.
- **Audit**: Logs `DOCUMENT_UPDATE` (`SUCCESS` / `DENIED`).

### `DELETE /api/v1/documents/{document_id}`
Soft-deletes the document (`deleted_at = now()`) and removes or queues removal of the underlying R2 object. **Owner-only.**
- **Auth**: Required + CSRF.
- **Response `204 No Content`**.
- **Audit**: Logs `DOCUMENT_DELETE` (`SUCCESS` / `DENIED`).

---

## 5. Sharing & Permission Management Endpoints (`/api/v1/documents/{document_id}/permissions`)

All permission management endpoints require the authenticated actor to be the **document owner**.

### `GET /api/v1/documents/{document_id}/permissions`
Lists all active permissions (non-revoked) for the document.
- **Auth**: Required (Owner-only).
- **Response `200 OK`**:
  ```json
  {
    "items": [
      {
        "id": "5b6c7d8e-...",
        "document_id": "d290f1ee-...",
        "user": {
          "id": "9f2a1b0c-...",
          "email": "bob@example.com",
          "name": "Bob Vance"
        },
        "permission": "view",
        "owner_id": "8e1f2c3a-...",
        "created_at": "2026-12-07T07:15:00Z",
        "expires_at": null
      }
    ]
  }
  ```

### `POST /api/v1/documents/{document_id}/permissions`
Grants access to another registered user (by `user_id` or `email`). Sharing with oneself is rejected (`400 Bad Request`).
- **Auth**: Required + CSRF (Owner-only).
- **Request Body**:
  ```json
  {
    "email": "bob@example.com",
    "permission": "view",
    "expires_at": null
  }
  ```
- **Response `201 Created`**: Created permission object.
- **Audit**: Logs `PERMISSION_GRANT` (`SUCCESS` / `DENIED` / `FAILURE`).

### `PATCH /api/v1/documents/{document_id}/permissions/{permission_id}`
Updates the permission (`view` <-> `download`) or `expires_at` of an existing active share.
- **Auth**: Required + CSRF (Owner-only).
- **Request Body**:
  ```json
  {
    "permission": "download",
    "expires_at": "2026-12-31T23:59:59Z"
  }
  ```
- **Response `200 OK`**: Updated permission object.
- **Audit**: Logs `PERMISSION_UPDATE` (`SUCCESS` / `DENIED`).

### `DELETE /api/v1/documents/{document_id}/permissions/{permission_id}`
Immediately revokes an active share (`is_active = false`, `revoked_at = now()`).
- **Auth**: Required + CSRF (Owner-only).
- **Effect**: Any subsequent metadata, update, or download request by the target user is **immediately denied**.
- **Response `204 No Content`**.
- **Audit**: Logs `PERMISSION_REVOKE` (`SUCCESS` / `DENIED`).

---

## 6. Audit Endpoints (`/api/audit`)

> **No Audit Mutation Routes**: `POST`, `PUT`, `PATCH`, and `DELETE` endpoints are intentionally absent on `/api/audit*`.

### Canonical Audit Events
- `USER_REGISTERED`, `LOGIN_SUCCESS`, `LOGIN_FAILURE`
- `DOCUMENT_UPLOADED`, `DOCUMENT_SHARED`, `PERMISSION_CHANGED`, `ACCESS_REVOKED`, `DOCUMENT_VIEWED`, `DOCUMENT_DOWNLOADED`, `DOCUMENT_DELETED`

### `GET /api/audit/documents/{document_id}`
Returns paginated audit events associated with a specific document (including soft-deleted documents). **Owner or Admin only.** Ordinary share recipients and unrelated users receive `403 Forbidden`.
- **Auth**: Required.
- **Query Params**: `limit` (`1..100`, default `50`), `offset` (`>= 0`, default `0`).
- **Response `200 OK`**:
  ```json
  {
    "document_id": "d290f1ee-...",
    "items": [
      {
        "id": "a1b2c3d4-...",
        "sequence_number": 42,
        "actor_id": "9f2a1b0c-...",
        "action": "DOCUMENT_DOWNLOADED",
        "document_id": "d290f1ee-...",
        "resource_type": "document",
        "resource_id": "d290f1ee-...",
        "outcome": "SUCCESS",
        "ip_address": "192.0.2.10",
        "request_id": "7f3c8c5e-...",
        "timestamp": "2026-12-09T07:20:00Z",
        "metadata": {"access_level": "download"},
        "previous_hash": "...",
        "entry_hash": "..."
      }
    ],
    "total": 1,
    "limit": 50,
    "offset": 0
  }
  ```

### `GET /api/audit/verify`
Verifies full HMAC-SHA256 audit hash-chain integrity across `audit_logs` and returns the latest anchor checkpoint (`sequence_number`, `entry_hash`, `timestamp`). **Admin-only.**
- **Auth**: Required (`role == "admin"`).
- **Response `200 OK`**:
  ```json
  {
    "valid": true,
    "checked_count": 42,
    "first_broken_sequence": null,
    "reason": null,
    "latest_anchor": {
      "sequence_number": 42,
      "entry_hash": "...",
      "timestamp": "2026-12-09T07:20:00Z"
    }
  }
  ```
