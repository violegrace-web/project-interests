-- New, empty, dedicated managed database ONLY. Never pass the resulting owner
-- credential to the web service. Passwords arrive through the operator's secure
-- environment, not command arguments, source, defaults or printed output.
\set ON_ERROR_STOP on
\set QUIET on
SELECT current_database() ~ '^project_interests(_[a-z0-9_]+)?$' AS scoped_database \gset
\if :scoped_database
\else
  \echo 'Refusing an unrelated database. Create a dedicated project_interests database first.'
  DO $$ BEGIN RAISE EXCEPTION 'Bootstrap refused: unrelated database'; END $$;
\endif
SELECT to_regnamespace('interests') IS NULL AS empty_product_schema \gset
\if :empty_product_schema
\else
  \echo 'Refusing an existing product schema. This is an initial bootstrap, not an upgrade.'
  DO $$ BEGIN RAISE EXCEPTION 'Bootstrap refused: existing product schema'; END $$;
\endif
\set pi_owner_password ''
\set pi_runtime_password ''
\getenv pi_owner_password PI_OWNER_PASSWORD
\getenv pi_runtime_password PI_RUNTIME_PASSWORD
SELECT :'pi_owner_password' ~ '^[a-fA-F0-9]{64}$' AND :'pi_runtime_password' ~ '^[a-fA-F0-9]{64}$' AND :'pi_owner_password' <> :'pi_runtime_password' AS valid_secrets \gset
\if :valid_secrets
\else
  \echo 'Supply two independent 32-byte hex passwords from secure operator environment variables.'
  DO $$ BEGIN RAISE EXCEPTION 'Bootstrap refused: missing, repeated or invalid secrets'; END $$;
\endif
BEGIN;
CREATE ROLE project_interests_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'pi_owner_password';
CREATE ROLE project_interests_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'pi_runtime_password';
SELECT format('GRANT CONNECT, CREATE ON DATABASE %I TO project_interests_owner',current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO project_interests_app',current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
COMMIT;
\unset pi_owner_password
\unset pi_runtime_password
\echo 'Created separate owner/runtime roles in the dedicated database. Run migrations as owner; host only the runtime credential.'
