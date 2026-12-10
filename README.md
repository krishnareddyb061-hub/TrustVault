# TrustVault

**TrustVault** is a secure document vault and controlled file-sharing platform built with a security-first architecture: server-side opaque sessions, Argon2id password hashing, per-request backend authorization enforcement, private Cloudflare R2 storage, and immutable audit logging.

> **Current Status**: **Phase 1 (Architecture, Design, Threat Modeling & Configuration)** — Documentation and foundational configuration only. Application source code will be implemented in subsequent phases.

---

## Technology Stack

- **Frontend**: React, TypeScript, Vite, Tailwind CSS, shadcn/ui
- **Backend**: Python 3.12+, FastAPI, Pydantic v2
- **Database**: PostgreSQL 16+, SQLAlchemy 2.0 (async), Alembic
- **Authentication**: Argon2id password hashing + hashed server-side session tokens (`HttpOnly` cookies)
- **Storage**: Private Cloudflare R2 (S3-compatible API, accessed exclusively via backend)
- **Testing**: Pytest, HTTPX
- **Deployment**: Docker & Docker Compose

---

## Core Security Guarantees

- **Strict Backend Enforcement**: Every document and permission operation is authorized by the backend `AuthorizationService` on every request.
- **Immediate Revocation**: No long-lived presigned URLs are used for document delivery. Files stream through the authenticated FastAPI backend so revoking a permission or session takes effect immediately.
- **Private Object Storage**: Cloudflare R2 credentials never leave the backend, and uploaded files are never placed in any public directory.
- **Credential & Session Hygiene**: Passwords use Argon2id; session tokens are 256-bit random values stored strictly as cryptographic hashes in PostgreSQL.
- **Auditability**: Security-relevant actions and denied access attempts are recorded in `audit_logs` with correlation `request_id`s.

---

## Repository Layout

### Phase 1 Deliverables (Current)

| File | Description |
| :--- | :--- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture, module boundaries, service separation, and request flows |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) | PostgreSQL ERD, SQLAlchemy 2.0 table designs (`users`, `sessions`, `documents`, `document_shares`, `audit_logs`), and Alembic guidelines |
| [docs/DATABASE_SECURITY.md](docs/DATABASE_SECURITY.md) | Database triggers, advisory-locked hash-chain audit logs, constraints, and least-privilege role controls |
| [docs/API_SPECIFICATION.md](docs/API_SPECIFICATION.md) | REST API contract for authentication, documents, sharing/permissions, and audit logs |
| [docs/SECURITY_DESIGN.md](docs/SECURITY_DESIGN.md) | Authentication, session lifecycle, CSRF, R2 isolation, upload/download hardening, and logging controls |
| [THREATS.md](THREATS.md) | STRIDE threat model, trust boundaries, mitigations, and open security decisions |
| [PROMPTS.md](PROMPTS.md) | Structured log of prompts, design goals, and phase outputs |
| [docker-compose.yml](docker-compose.yml) | Multi-service container orchestration (`db`, `backend`, `frontend`) |
| [.env.example](.env.example) | Template of all required backend, database, R2, and frontend environment variables |
| [.gitignore](.gitignore) | Exclusions for secrets, Python/Node environments, build artifacts, and temporary files |

### Repository Structure

```text
trustvault/
├── docs/               # Architecture, DB, API, and Security documentation
├── backend/            # FastAPI application, SQLAlchemy 2.0 models, Alembic migrations, Pytest suite
├── frontend/           # React + TypeScript + Vite + Tailwind + shadcn/ui client
├── THREATS.md          # STRIDE Threat Model
├── PROMPTS.md          # AI Prompt & Design Log
├── .env.example        # Environment variable specification
├── .gitignore          # Repository ignore rules
└── docker-compose.yml  # Local/production container orchestration
```

---

## Environment Configuration

Copy `.env.example` to `.env` (never commit `.env`) before running future application phases:

- **Database**: `DATABASE_URL`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`
- **Security & Auth**: `SESSION_HASH_PEPPER`, `CSRF_SECRET_KEY`, `ARGON2_*`, `SESSION_*`, `COOKIE_SECURE`
- **Cloudflare R2 (Backend-only)**: `R2_ACCOUNT_ID`, `R2_ENDPOINT_URL`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`
- **Frontend**: `VITE_API_BASE_URL` (public API URL only; never place secrets in `VITE_*` variables)

See [.env.example](.env.example) for the complete annotated list.
