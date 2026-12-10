# TrustVault Database Security Documentation

## 1. Overview

This document details the database-level security controls implemented in **TrustVault** across SQLAlchemy 2.0 models, Alembic migration `0001_initial`, and `AuditChainService` (`backend/app/services/audit_chain.py`).

---

## 2. Cryptographic Audit Chain & Append-Only Guarantees

### 2.1 Monotonic Total Ordering (`sequence_number`)
- Timestamps (`created_at`) cannot uniquely order simultaneous transactions.
- `audit_logs.sequence_number` uses a dedicated `BIGINT` sequence (`audit_logs_sequence_number_seq`) with `UNIQUE` and `CHECK (sequence_number > 0)` constraints.

### 2.2 Concurrency-Safe Insertion (`pg_advisory_xact_lock`)
- `AuditChainService.append_event()` acquires PostgreSQL transaction-scoped advisory lock `pg_advisory_xact_lock(741928374610293847)` before reading the tail of `audit_logs`.
- Because the lock is held until `COMMIT` or `ROLLBACK`, two concurrent workers cannot read the same `previous_hash` or fork the hash chain.

### 2.3 Deterministic SHA-256 Hash Chaining
- Genesis row (`sequence_number = 1`) sets `previous_hash = "0" * 64`.
- Every subsequent row sets `previous_hash` equal to the immediately preceding row's `entry_hash`.
- `entry_hash` is computed via `compute_entry_hash()` over a canonical UTF-8 JSON payload (`sort_keys=True`, `separators=(",", ":")`) covering:
  `id`, `sequence_number`, `actor_id`, `action`, `document_id`, `resource_type`, `resource_id`, `outcome`, `ip_address`, `user_agent`, `request_id`, `metadata`, `previous_hash`, and `timestamp` normalized to UTC microsecond ISO-8601 (`%Y-%m-%dT%H:%M:%S.%fZ`).
- When `AUDIT_HMAC_SECRET` is configured (or passed to `append_event` / `verify_chain`), `compute_entry_hash()` uses **HMAC-SHA256** so even a privileged database attacker cannot rewrite the hash chain without the application secret. `AuditChainService.get_latest_anchor()` exposes the chain head for periodic off-database anchoring.
- Application-level SQLAlchemy listeners (`before_update`, `before_delete`, `Session.before_flush`, `Session.do_orm_execute`) raise `PermissionError` before any ORM `UPDATE` or `DELETE` reaches PostgreSQL.
- Database `CHECK` constraints enforce `^[0-9a-f]{64}$` on both `previous_hash` and `entry_hash`.
- `AuditChainService.verify_chain()` walks all entries in ascending `sequence_number` order and verifies monotonic sequence progression, `previous_hash` linkage, and recomputed `entry_hash` digests.

### 2.4 Database-Level Immutability Triggers
Migration `0001_initial` installs PostgreSQL triggers directly on `audit_logs`:
1. `trg_audit_logs_prevent_update_delete` (`BEFORE UPDATE OR DELETE FOR EACH ROW`): raises `'audit_logs is append-only: UPDATE and DELETE are forbidden'`.
2. `trg_audit_logs_prevent_truncate` (`BEFORE TRUNCATE FOR EACH STATEMENT`): raises `'audit_logs is append-only: TRUNCATE is forbidden'`.

These triggers fire even for the table owner, protecting against accidental or malicious DML mutations outside the application service layer.

### 2.5 Non-Conflicting Foreign Keys
- `audit_logs.actor_id` and `audit_logs.document_id` use `ON DELETE RESTRICT` (never `ON DELETE SET NULL` or `CASCADE`).
- Attempting to delete a referenced user or document fails cleanly at the foreign key constraint without attempting an `UPDATE` on `audit_logs` that would collide with the immutability trigger.
- Documents use soft deletion (`documents.deleted_at`) for user-facing removal.

---

## 3. Data Integrity & Domain Constraints

| Table | Constraint / Control | Purpose |
| :--- | :--- | :--- |
| `users` | ORM `@validates("email")` + `CHECK (email = lower(btrim(email)) AND ...)` + `CHECK (role IN ('user', 'admin'))` | Guarantees canonical lowercase emails and valid user/admin roles. |
| `sessions` | `CHECK (session_token_hash ~ '^[0-9a-f]{64}$')`, `UNIQUE(session_token_hash)`, `CHECK (expires_at > created_at)` | Enforces hashed-only token persistence and valid session lifetimes. |
| `documents` | `CHECK (file_size > 0)`, `CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$')`, `UNIQUE(storage_key)` | Enforces non-empty files, canonical 64-char lowercase SHA-256 checksums, and collision-free opaque R2 keys. |
| `document_shares` | `CHECK (permission IN ('view', 'download'))`, `CHECK ((is_active = TRUE AND revoked_at IS NULL) OR (is_active = FALSE AND revoked_at IS NOT NULL))` | Enforces valid share permissions and strict consistency between active flag and `revoked_at`. |
| `document_shares` | `CHECK (recipient_id <> owner_id)` + trigger `trg_document_shares_prevent_owner_self_share` | Prevents both direct self-sharing and indirect sharing back to the document owner. |
| `document_shares` | Partial unique index `uq_document_shares_active` (`WHERE is_active = TRUE`) | Guarantees at most one active share per `(document_id, recipient_id)` while preserving revoked history and allowing re-sharing. |

---

## 4. Restricted PostgreSQL Application Privileges

- Migration `0001_initial` executes `REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM PUBLIC;` and `REVOKE TRUNCATE ON TABLE users, sessions, documents, document_shares FROM PUBLIC;`.
- If a least-privilege runtime role (`trustvault_app`) exists, the migration grants `SELECT, INSERT, UPDATE, DELETE` on `users, sessions, documents, document_shares`, grants **only** `SELECT, INSERT` on `audit_logs`, and grants `USAGE, SELECT` on `audit_logs_sequence_number_seq`.
- `backend/scripts/provision_db_roles.sql` provides the DBA provisioning script to separate `trustvault_admin` (DDL/migrations) from `trustvault_app` (runtime API) in production environments.

### Remaining Operational Limitations & Limits of Database-Level Immutability
1. **Superuser / DDL Owner Trigger Bypass**: PostgreSQL `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers stop application-level and normal SQL mutations, including accidental mutations by the table owner. However, a PostgreSQL superuser (`postgres`) or the table owner executing `ALTER TABLE audit_logs DISABLE TRIGGER ...` can bypass triggers and delete or rewrite rows.
2. **Whole-Chain Rewrite & Tail Truncation Risk**: An unkeyed hash chain alone cannot detect if a privileged database attacker rewrites the entire chain from genesis or deletes the newest tail rows (`sequence_number >= N`).
3. **Mitigations in TrustVault**:
   - **Least-Privilege Runtime Role**: Runtime connections (`trustvault_app`) hold only `SELECT, INSERT` on `audit_logs` and lack DDL ownership (`trustvault_admin`), so runtime SQL injection cannot disable triggers.
   - **External HMAC Secret (`AUDIT_HMAC_SECRET`)**: Every `entry_hash` is an **HMAC-SHA256** digest keyed by an application secret stored outside PostgreSQL. A database-only attacker cannot forge valid `entry_hash` values without compromising the application secret store.
   - **Retry Deduplication**: `audit_logs.idempotency_key` (with partial unique index `uq_audit_logs_idempotency_key` where `idempotency_key IS NOT NULL`) prevents duplicate audit rows from HTTP or service retries.

---

## 5. Independent External Audit-Hash Anchoring Procedure

To detect tail truncation or coordinated database+secret compromise, periodically checkpoint the chain head outside PostgreSQL:

1. **Extract Checkpoint**: Run an authenticated admin cron job against `GET /api/audit/verify` (or `AuditChainService.get_latest_anchor(db)`) to obtain `latest_anchor = {sequence_number, entry_hash, timestamp}` only when `valid == true`.
2. **Publish to External WORM Store**: Append `{sequence_number, entry_hash, timestamp}` to an independent write-once/append-only destination outside the PostgreSQL host (e.g., an Object-Lock/WORM bucket in separate cloud storage, an external SIEM/log-streaming sink, or a KMS-signed ledger).
3. **Reconcile & Verify**: During security audits or incident response, pass the latest trusted external `AuditChainAnchor` to `AuditChainService.verify_chain(db, expected_anchor=anchor)`. Any tail deletion, interior deletion, or payload rewrite fails verification immediately and pinpoints `first_broken_sequence`.
