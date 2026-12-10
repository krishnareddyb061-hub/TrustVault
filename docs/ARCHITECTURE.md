# TrustVault Architecture

## 1. Overview

**TrustVault** is a secure document vault and access-controlled file-sharing platform designed with strict backend authorization enforcement, server-side session management, private object storage, and immutable audit logging.

This document defines the Phase 1 target system architecture, module boundaries, data flows, and technical standards before application implementation begins.

---

## 2. Technology Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React, TypeScript, Vite, Tailwind CSS, shadcn/ui | SPA client consuming backend JSON and streaming endpoints; holds zero storage credentials and zero authorization authority |
| **Backend API** | Python 3.12+, FastAPI, Pydantic v2 | Asynchronous HTTP API, request validation, dependency injection, centralized error handling, and authenticated file streaming |
| **Database** | PostgreSQL 16+ | Authoritative relational store for users, hashed sessions, document metadata, shares, and hash-chained audit logs |
| **ORM & Migrations** | SQLAlchemy 2.0, `psycopg` (v3), Alembic | Strictly typed `Mapped` models and versioned schema migrations |
| **Authentication** | Argon2id (`argon2-cffi`), Server-side opaque sessions | Memory-hard password hashing and revocable server-side sessions via `HttpOnly` cookies |
| **Object Storage** | Private Cloudflare R2 (S3-compatible API via `boto3` / `aioboto3`) | Encrypted, non-public binary object storage accessed exclusively by the backend |
| **Testing** | Pytest, HTTPX (`AsyncClient`) | Integration, security, and authorization regression testing |
| **Deployment** | Docker, Docker Compose | Containerized isolation for frontend, backend, and database services |

---

## 3. High-Level System Architecture

```mermaid
flowchart LR
    User["User Browser\n(React + TypeScript + Vite)"]
    API["FastAPI Backend\n(Auth, AuthZ, Docs, Audit)"]
    DB[("PostgreSQL 16\nusers, sessions,\ndocuments, permissions,\naudit_logs")]
    R2[("Private Cloudflare R2\n(No Public Access)")]

    User -- "HTTPS + HttpOnly Session Cookie\n(JSON / Multipart / Byte Stream)" --> API
    API -- "SQLAlchemy 2.0 Async\n(TLS)" --> DB
    API -- "S3-Compatible API\n(Backend IAM Credentials)" --> R2
```

### Core Architectural Invariants

1. **Zero Client-Side Trust**: The React frontend is treated as untrusted presentation logic. Every identity, ownership, role, and permission check is enforced on the FastAPI backend.
2. **Backend-Only R2 Access**: Cloudflare R2 credentials (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT_URL`) exist solely in backend environment configuration and are never exposed to the browser.
3. **No Public File Storage**: Uploaded files are never written to a web-accessible directory. Files are streamed to a private R2 bucket under opaque UUID-based object keys.
4. **Immediate Revocation via Backend-Proxied Delivery**: Documents are delivered through authenticated FastAPI streaming endpoints rather than long-lived presigned URLs. When a permission or session is revoked in PostgreSQL, the next request (or download attempt) is denied immediately.

---

## 4. Proposed Repository & Modular Backend Structure

```text
trustvault/
├── frontend/                       # React + TypeScript + Vite + Tailwind CSS + shadcn/ui
├── backend/
│   ├── alembic.ini
│   ├── pytest.ini
│   ├── requirements.txt
│   ├── migrations/                 # Alembic environment and versioned migrations
│   │   ├── env.py
│   │   └── versions/
│   │       └── 0001_initial.py
│   ├── scripts/
│   │   └── provision_db_roles.sql  # Least-privilege DBA role provisioning script
│   ├── tests/                      # Pytest + HTTPX security & PostgreSQL integration suite
│   └── app/
│       ├── main.py                 # FastAPI entrypoint
│       ├── api/                    # Versioned HTTP routers & request dependencies (planned)
│       ├── core/                   # Config, DB engine/session, logging, security, exceptions
│       │   ├── config.py
│       │   └── database.py
│       ├── models/                 # SQLAlchemy 2.0 ORM models (UUID PKs)
│       │   ├── user.py
│       │   ├── session.py
│       │   ├── document.py
│       │   ├── document_share.py
│       │   └── audit_log.py
│       ├── schemas/                # Pydantic v2 request/response DTOs (planned)
│       ├── services/               # Separated domain services (auth, authz, documents, audit)
│       │   └── audit_chain.py      # Concurrency-safe, SHA-256 hash-chained audit writer
│       ├── repositories/           # Data-access abstractions (planned)
│       ├── middleware/             # Request ID, security headers, rate limiting (planned)
│       └── utils/                  # Sanitization, MIME inspection, shared helpers (planned)
├── docs/
│   ├── ARCHITECTURE.md
│   ├── DATABASE_DESIGN.md
│   ├── DATABASE_SECURITY.md
│   ├── API_SPECIFICATION.md
│   └── SECURITY_DESIGN.md
├── docker-compose.yml
├── README.md
├── THREATS.md
├── PROMPTS.md
├── .env.example
└── .gitignore
```

---

## 5. Service Separation & Responsibilities

The backend strictly separates domain concerns into four dedicated service modules so authorization and auditing cannot be accidentally bypassed by route handlers.

### 5.1 Authentication Service (`auth_service.py`)
- Handles user registration, credential verification, and server-side session creation/revocation.
- Hashes passwords using **Argon2id** and enforces transparent re-hashing if parameters are upgraded.
- Generates high-entropy opaque session tokens (`secrets.token_urlsafe(32)`), storing only the **SHA-256** digest in `sessions.token_hash`.
- Enforces idle/absolute session timeouts, single-session logout, and global logout (`logout-all`).

### 5.2 Authorization Service (`authz_service.py`)
- Single source of truth for document access decisions (`READ`, `SHARE`, `MANAGE` / `OWNER`).
- Evaluated on **every** document metadata, download, update, delete, sharing, and audit-query request.
- Resolves access by checking:
  1. Document existence and non-deleted status (`deleted_at IS NULL`).
  2. Document ownership (`documents.owner_id == actor.id`).
  3. Active explicit grant in `document_shares` (`is_active = TRUE AND revoked_at IS NULL` and `(expires_at IS NULL OR expires_at > now())`).
- Returns consistent `403 Forbidden` or `404 Not Found` outcomes (documented in `SECURITY_DESIGN.md` to avoid leaking existence across tenants where appropriate).

### 5.3 Document Management Service (`document_service.py`)
- Coordinates metadata persistence in PostgreSQL and binary object operations in private Cloudflare R2.
- Validates upload size limits, content types (server-side MIME inspection rather than trusting client headers), and filename sanitization.
- Generates opaque R2 object keys (`documents/{owner_id}/{document_uuid}`) so user-supplied filenames never determine storage paths.
- Ensures atomic-like consistency: if R2 upload fails, no active document record is committed; if DB commit fails, a compensating R2 delete is executed and logged.
- Streams downloads through the backend after calling `authz_service` immediately prior to opening the R2 stream.

### 5.4 Audit Service (`audit_service.py`)
- Records security-relevant actions into `audit_logs` within the application flow (auth events, document uploads/downloads/deletes, permission grants/updates/revocations, and denied access attempts).
- Captures `actor_user_id`, `action`, `resource_type`, `resource_id`, `outcome` (`SUCCESS` / `DENIED` / `FAILURE`), `ip_address`, `user_agent`, `request_id`, and sanitized structured `metadata`.
- Exposes read-only audit query methods filtered strictly by authorization (owners can view audit logs for their documents; users can view their own authentication/activity events).

---

## 6. Key Request Flows

### 6.1 Document Upload Flow

```mermaid
sequenceDiagram
    participant Client as React Client
    participant API as FastAPI Router
    participant Auth as Auth Dependency
    participant DocSvc as Document Service
    participant R2 as Private R2 Bucket
    participant DB as PostgreSQL
    participant Audit as Audit Service

    Client->>API: POST /api/v1/documents (Cookie + CSRF + Multipart File)
    API->>Auth: Validate hashed session token
    Auth->>DB: SELECT session + user WHERE token_hash = SHA256(cookie)
    DB-->>Auth: Active User
    API->>DocSvc: upload_document(user, file)
    DocSvc->>DocSvc: Validate size, MIME signature, sanitize filename
    DocSvc->>R2: PutObject(key="documents/{user_id}/{doc_uuid}", body)
    R2-->>DocSvc: ETag / Success
    DocSvc->>DB: INSERT documents (...)
    DocSvc->>Audit: INSERT audit_logs (DOCUMENT_UPLOAD, SUCCESS)
    DocSvc-->>API: DocumentMetadata DTO
    API-->>Client: 201 Created
```

### 6.2 Document Download & Immediate Revocation Flow

```mermaid
sequenceDiagram
    participant Client as React Client
    participant API as FastAPI Router
    participant AuthZ as Authorization Service
    participant DB as PostgreSQL
    participant R2 as Private R2 Bucket
    participant Audit as Audit Service

    Client->>API: GET /api/v1/documents/{id}/download
    API->>AuthZ: require_permission(actor, document_id, READ)
    AuthZ->>DB: Query document + active permission (revoked_at IS NULL)
    alt Revoked or Unauthorized
        DB-->>AuthZ: No active grant
        AuthZ->>Audit: Record DOCUMENT_DOWNLOAD (DENIED)
        AuthZ-->>API: Raise AuthorizationError
        API-->>Client: 403 Forbidden (or 404 per policy)
    else Authorized
        DB-->>AuthZ: Granted
        API->>R2: GetObject stream (backend credentials)
        R2-->>API: Byte stream
        API->>Audit: Record DOCUMENT_DOWNLOAD (SUCCESS)
        API-->>Client: 200 OK (Content-Disposition: attachment, nosniff)
    end
```

---

## 7. Cross-Cutting Engineering Standards

### 7.1 Structured Logging
- All application logs are emitted as single-line JSON to `stdout` for container log aggregation.
- Every HTTP request receives a unique `request_id` (from validated `X-Request-ID` or server-generated UUIDv4) bound to logging context (`contextvars`).
- **Log Redaction Policy**: Passwords, raw session cookies, CSRF tokens, R2 credentials, and file contents are **never** logged.

### 7.2 Centralized Error Handling
- Domain services raise typed exceptions (`AuthenticationError`, `AuthorizationError`, `ResourceNotFoundError`, `ValidationError`, `StorageError`, `ConflictError`).
- FastAPI global exception handlers translate domain exceptions and unhandled errors into a uniform JSON envelope:
  ```json
  {
    "error": {
      "code": "AUTHORIZATION_DENIED",
      "message": "You do not have permission to access this resource.",
      "request_id": "7f3c8c5e-..."
    }
  }
  ```
- Unhandled `500` exceptions log the full stack trace server-side with `request_id` and return only a generic error message to the client.

### 7.3 Code Quality, Type Hints & Security Comments
- Strict Python type hints across all models (`SQLAlchemy 2.0 Mapped[...]`), schemas, services, and routes (`mypy` / `pyright` compatible).
- Security-critical code paths (token hashing, constant-time comparisons, Argon2id verification, permission evaluation, path/MIME sanitization, R2 key generation) must include concise inline security comments explaining **why** the invariant is enforced.

---

## 8. Architectural Decisions & Trade-offs

| Decision | Choice Made | Rationale & Trade-off |
| :--- | :--- | :--- |
| **Session Mechanism** | Server-side opaque sessions (hashed in PostgreSQL) | Enables instant revocation on logout, password change, or compromise. Trade-off: 1 DB lookup per authenticated request (mitigated by indexed `token_hash` lookups). |
| **Document Delivery** | Backend-proxied streaming from private R2 | Guarantees revoked permissions take effect immediately and prevents R2 bucket URLs or presigned tokens from leaking. Trade-off: Backend bandwidth handles file bytes; acceptable for hiring-challenge scale and strong security guarantees. |
| **Primary Keys** | UUIDv4 (`UUID(as_uuid=True)`) | Prevents sequential enumeration / IDOR guessing of user, document, and audit IDs. |
| **Permission Model** | Explicit RBAC-per-document (`VIEWER`, `EDITOR`, `OWNER` / shareable roles) | Simple, auditable, and avoids implicit global grants. |
| **Audit Storage** | PostgreSQL `audit_logs` table (append-only semantics at app layer) | Transactional consistency with state mutations and straightforward querying; future scale could stream to external SIEM. |
