-- ==============================================================================
-- TrustVault PostgreSQL Least-Privilege Role Provisioning Script
-- Run once as a PostgreSQL superuser (e.g., `postgres`) before production deploy.
-- ==============================================================================

-- 1. Migration / DDL owner role (used only for Alembic migrations)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trustvault_admin') THEN
        CREATE ROLE trustvault_admin WITH LOGIN PASSWORD 'CHANGE_ME_STRONG_ADMIN_PASSWORD' NOSUPERUSER NOCREATEDB NOCREATEROLE;
    END IF;
END
$$;

-- 2. Restricted runtime application role (used by FastAPI at runtime)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trustvault_app') THEN
        CREATE ROLE trustvault_app WITH LOGIN PASSWORD 'CHANGE_ME_STRONG_APP_PASSWORD' NOSUPERUSER NOCREATEDB NOCREATEROLE;
    END IF;
END
$$;

-- Grant schema usage to application role without DDL creation rights
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO trustvault_app;
GRANT USAGE, CREATE ON SCHEMA public TO trustvault_admin;

-- Grant runtime DML privileges after migrations run (also enforced in 0001_initial)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE users, sessions, documents, document_shares TO trustvault_app;
GRANT SELECT, INSERT ON TABLE audit_logs TO trustvault_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM trustvault_app;
GRANT USAGE, SELECT ON SEQUENCE audit_logs_sequence_number_seq TO trustvault_app;
