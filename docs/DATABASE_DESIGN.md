# TrustVault Database Design

## 1. Overview

TrustVault uses **PostgreSQL 16+** accessed via **SQLAlchemy 2.0** (async) and managed via **Alembic** migrations.

### Global Schema Conventions
- **Primary Keys**: Every table uses a `UUID` primary key (`UUID(as_uuid=True)`), generated via Python `uuid.uuid4` / PostgreSQL `gen_random_uuid()`, eliminating sequential ID enumeration.
- **Timestamps**: All timestamps use `TIMESTAMP WITH TIME ZONE` (`TIMESTAMPTZ`), stored in UTC (`DateTime(timezone=True)`).
- **Soft Deletion vs. Hard Revocation**:
  - `documents` supports `deleted_at` so soft-deleted documents become immediately inaccessible while preserving referential audit trails until background storage cleanup completes.
  - `document_permissions` uses `revoked_at` and `revoked_by` (or hard deletion + audit log) — using `revoked_at` preserves historical share context while immediately failing all active permission checks (`WHERE revoked_at IS NULL`).
- **Sensitive Data Protection**:
  - Passwords are stored exclusively as Argon2id PHC strings (`password_hash`).
  - Session tokens are stored exclusively as SHA-256 hex/byte digests (`token_hash`). Raw session tokens never touch the database.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : "authenticates"
    USERS ||--o{ DOCUMENTS : "owns"
    USERS ||--o{ DOCUMENT_SHARES : "receives"
    USERS ||--o{ DOCUMENT_SHARES : "grants"
    DOCUMENTS ||--o{ DOCUMENT_SHARES : "has"
    USERS ||--o{ AUDIT_LOGS : "performs"
    DOCUMENTS ||--o{ AUDIT_LOGS : "subject_of"

    USERS {
        uuid id PK
        varchar name
        varchar email UK
        text password_hash
        varchar role
        boolean is_active
        integer failed_login_attempts
        timestamptz locked_until
        timestamptz created_at
        timestamptz updated_at
    }

    SESSIONS {
        uuid id PK
        uuid user_id FK
        varchar session_token_hash UK
        varchar ip_address
        text user_agent
        timestamptz created_at
        timestamptz last_seen_at
        timestamptz expires_at
        timestamptz revoked_at
    }

    DOCUMENTS {
        uuid id PK
        uuid owner_id FK
        varchar title
        varchar original_filename
        varchar storage_bucket
        varchar storage_key UK
        varchar mime_type
        bigint file_size
        varchar checksum_sha256
        timestamptz created_at
        timestamptz updated_at
        timestamptz deleted_at
    }

    DOCUMENT_SHARES {
        uuid id PK
        uuid document_id FK
        uuid owner_id FK
        uuid recipient_id FK
        varchar permission
        boolean is_active
        timestamptz expires_at
        timestamptz created_at
        timestamptz revoked_at
    }

    AUDIT_LOGS {
        uuid id PK
        bigint sequence_number UK
        uuid actor_id FK
        varchar action
        uuid document_id FK
        varchar resource_type
        uuid resource_id
        varchar outcome
        varchar ip_address
        text user_agent
        varchar request_id
        timestamptz timestamp
        jsonb metadata
        varchar previous_hash
        varchar entry_hash UK
    }
```

---

## 3. Table Specifications

### 3.1 `users`

Stores registered user identities and authentication credentials.

| Column | PostgreSQL Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Unique user identifier |
| `name` | `VARCHAR(150)` | `NOT NULL` | Display name |
| `email` | `VARCHAR(320)` | `NOT NULL`, `UNIQUE` | Normalized lowercase email address (`CHECK` enforced) |
| `password_hash` | `TEXT` | `NOT NULL` | Argon2id encoded hash (includes salt & cost params) |
| `role` | `VARCHAR(20)` | `NOT NULL DEFAULT 'user'`, `CHECK (role IN ('user', 'admin'))` | Account role |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Account active flag; inactive users cannot authenticate |
| `failed_login_attempts` | `INTEGER` | `NOT NULL DEFAULT 0` | Counter for brute-force lockout protection |
| `locked_until` | `TIMESTAMPTZ` | `NULL` | Temporary account lockout expiry timestamp |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Account creation UTC timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Last profile/credential update UTC timestamp |

**Indexes**:
- `uq_users_email` (`email`) — enforcing case-insensitive uniqueness via lowercase normalization (or functional index `LOWER(email)`).

---

### 3.2 `sessions`

Stores active and revoked server-side sessions. **Never stores plaintext tokens.**

| Column | PostgreSQL Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Internal session identifier |
| `user_id` | `UUID` | `NOT NULL`, `FK -> users.id ON DELETE RESTRICT` | Authenticated user |
| `session_token_hash` | `VARCHAR(64)` | `NOT NULL`, `UNIQUE`, `CHECK (~ '^[0-9a-f]{64}$')` | Hex-encoded SHA-256 digest of the opaque session token |
| `ip_address` | `VARCHAR(45)` | `NULL` | Client IPv4/IPv6 at session creation |
| `user_agent` | `TEXT` | `NULL` | Truncated client User-Agent string |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Session issuance timestamp (used for absolute lifetime) |
| `last_seen_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Last authenticated activity timestamp (used for idle timeout) |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | Hard expiration timestamp |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | Non-null once logged out or invalidated |

**Indexes**:
- `uq_sessions_token_hash` (`token_hash`) — O(1) lookup on every authenticated request.
- `ix_sessions_user_id_active` (`user_id`, `revoked_at`, `expires_at`) — supports efficient `logout-all` and session cleanup.

**Validation Invariant**:
A session is valid if and only if:
`revoked_at IS NULL AND expires_at > now() AND last_seen_at > (now() - idle_timeout) AND user.is_active = TRUE`.

---

### 3.3 `documents`

Stores metadata and private Cloudflare R2 object pointers for uploaded files.

| Column | PostgreSQL Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Unique document identifier |
| `owner_id` | `UUID` | `NOT NULL`, `FK -> users.id ON DELETE RESTRICT` | Creator/owner of the document |
| `title` | `VARCHAR(255)` | `NULL` | Optional user-visible document title |
| `original_filename` | `VARCHAR(255)` | `NOT NULL` | Sanitized original filename for `Content-Disposition` |
| `storage_bucket` | `VARCHAR(100)` | `NOT NULL DEFAULT 'trustvault-private'` | Private R2 bucket name |
| `storage_key` | `VARCHAR(512)` | `NOT NULL`, `UNIQUE` | Opaque R2 object key (`documents/{owner_id}/{id}`) |
| `mime_type` | `VARCHAR(128)` | `NOT NULL` | Server-verified MIME type |
| `file_size` | `BIGINT` | `NOT NULL`, `CHECK (file_size > 0)` | Exact byte size stored in R2 |
| `checksum_sha256` | `VARCHAR(64)` | `NOT NULL`, `CHECK (~ '^[0-9a-f]{64}$')` | SHA-256 integrity checksum of uploaded content |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Upload timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Metadata update timestamp |
| `deleted_at` | `TIMESTAMPTZ` | `NULL` | Soft-delete timestamp; non-null hides/blocks all access |

**Indexes**:
- `ix_documents_owner_active` (`owner_id`, `deleted_at`) — fast listing of owned active documents.
- `uq_documents_storage_key` (`storage_key`) — prevents R2 key collisions.

---

### 3.4 `document_shares`

Stores explicit, per-user sharing permissions for documents.

| Column | PostgreSQL Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Share record identifier |
| `document_id` | `UUID` | `NOT NULL`, `FK -> documents.id ON DELETE RESTRICT` | Target document |
| `owner_id` | `UUID` | `NOT NULL`, `FK -> users.id ON DELETE RESTRICT` | Document owner granting the share |
| `recipient_id` | `UUID` | `NOT NULL`, `FK -> users.id ON DELETE RESTRICT` | Recipient user granted access |
| `permission` | `VARCHAR(32)` | `NOT NULL`, `CHECK (permission IN ('view', 'download'))` | Permission level (`view`: view-only metadata/preview, download denied; `download`: read and download) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Active share status flag (consistent with `revoked_at`) |
| `expires_at` | `TIMESTAMPTZ` | `NULL` | Optional expiration timestamp for time-bounded sharing |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Grant timestamp |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | Timestamp when share was revoked |

**Constraints & Indexes**:
- **Revocation Consistency**: `CHECK ((is_active = TRUE AND revoked_at IS NULL) OR (is_active = FALSE AND revoked_at IS NOT NULL))`.
- **No Self-Share**: `CHECK (recipient_id <> owner_id)` plus trigger `trg_document_shares_prevent_owner_self_share` blocking shares targeting `documents.owner_id`.
- **Partial Unique Index**: `uq_document_shares_active` on `(document_id, recipient_id) WHERE is_active = TRUE` — guarantees at most one active share per `(document_id, recipient_id)` pair while keeping historical revoked rows intact.
- `ix_document_shares_recipient_active` (`recipient_id`, `is_active`, `expires_at`) — fast lookup of "documents shared with me".
- `ix_document_shares_document_active` (`document_id`, `is_active`) — fast permission checks and share list rendering.

**Permission Hierarchy**:
- **Document Owner** (`documents.owner_id == actor.id`): Implicit full control (read, download, update metadata, delete document, grant/revoke shares, view document audit logs). Cannot be duplicated in `document_shares` (sharing with self is rejected).
- **`download`**: View metadata and download document content through backend streaming. Cannot delete document or manage shares.
- **`view`**: View-only access (metadata/preview). Attempting to download (`GET /documents/{id}/download`) or modify/share/delete must be denied (`403 Forbidden`).

---

### 3.5 `audit_logs`

Stores an immutable, hash-chained security and access audit trail enforced by PostgreSQL `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers.

| Column | PostgreSQL Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Audit event identifier |
| `sequence_number` | `BIGINT` | `NOT NULL`, `UNIQUE`, `CHECK (sequence_number > 0)` | Monotonic sequence (`audit_logs_sequence_number_seq`) ordering simultaneous events |
| `actor_id` | `UUID` | `NULL`, `FK -> users.id ON DELETE RESTRICT` | Authenticated actor (`NULL` for unauthenticated/system events) |
| `action` | `VARCHAR(64)` | `NOT NULL` | Canonical event name (e.g., `AUTH_LOGIN`, `DOCUMENT_DOWNLOAD`, `PERMISSION_REVOKE`) |
| `document_id` | `UUID` | `NULL`, `FK -> documents.id ON DELETE RESTRICT` | Associated document when applicable |
| `resource_type` | `VARCHAR(64)` | `NOT NULL DEFAULT 'system'` | Target entity type (`user`, `session`, `document`, `share`) |
| `resource_id` | `UUID` | `NULL` | Target entity UUID |
| `outcome` | `VARCHAR(16)` | `NOT NULL DEFAULT 'SUCCESS'`, `CHECK (outcome IN ('SUCCESS', 'DENIED', 'FAILURE'))` | Result of the attempted operation |
| `ip_address` | `VARCHAR(45)` | `NULL` | Client IP address |
| `user_agent` | `TEXT` | `NULL` | Client User-Agent (sanitized/truncated) |
| `request_id` | `VARCHAR(64)` | `NULL` | Correlation ID linking log lines and HTTP response |
| `timestamp` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Event UTC timestamp |
| `metadata` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` | Sanitized structured context (mapped as `event_metadata` in Python) |
| `previous_hash` | `VARCHAR(64)` | `NOT NULL`, `CHECK (previous_hash ~ '^[0-9a-f]{64}$')` | `entry_hash` of preceding row (`"0"*64` for genesis) |
| `entry_hash` | `VARCHAR(64)` | `NOT NULL`, `UNIQUE`, `CHECK (entry_hash ~ '^[0-9a-f]{64}$')` | Deterministic SHA-256 / HMAC-SHA256 hash of entry payload and `previous_hash` |

**Indexes**:
- `ix_audit_logs_document_seq` (`document_id`, `sequence_number DESC`) — fast per-document audit timeline.
- `ix_audit_logs_actor_seq` (`actor_id`, `sequence_number DESC`) — fast per-user security history.
- `ix_audit_logs_action_timestamp` (`action`, `timestamp DESC`) — security monitoring / incident filtering.

---

## 4. SQLAlchemy 2.0 & Alembic Implementation Guidelines (Phase 2)

1. Use `DeclarativeBase` with SQLAlchemy 2.0 `Mapped[...]` and `mapped_column(...)` annotations for full static type safety.
2. Disable `expire_on_commit=False` on `AsyncSession` and always use explicit queries/transactions.
3. Never use `alembic --autogenerate` blindly in production; review every generated migration to ensure partial unique indexes (`WHERE revoked_at IS NULL`), `CHECK` constraints, and `ON DELETE` behaviors are preserved accurately.
4. Ensure Alembic `env.py` loads `DATABASE_URL` from validated application settings rather than hardcoded `alembic.ini` strings.
