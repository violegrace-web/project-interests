#!/bin/sh
set -eu
export PI_OWNER_PASSWORD="$(cat /run/secrets/db_owner_password)"
export PI_APP_PASSWORD="$(cat /run/secrets/db_app_password)"
[ "${#PI_OWNER_PASSWORD}" -ge 24 ] && [ "${#PI_APP_PASSWORD}" -ge 24 ] || { echo 'Database passwords must be at least 24 characters' >&2; exit 1; }
psql --username "$POSTGRES_USER" --dbname postgres --set ON_ERROR_STOP=1 <<'SQL'
\getenv owner_password PI_OWNER_PASSWORD
\getenv app_password PI_APP_PASSWORD
SELECT format('CREATE ROLE project_interests_owner LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', :'owner_password') \gexec
SELECT format('CREATE ROLE project_interests_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', :'app_password') \gexec
CREATE DATABASE project_interests OWNER project_interests_owner;
REVOKE ALL ON DATABASE project_interests FROM PUBLIC;
GRANT CONNECT ON DATABASE project_interests TO project_interests_app;
\connect project_interests
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- The migration runner grants only the interests schema privileges it needs.
-- Runtime cannot create schemas/tables or mutate the migration marker.
SQL
unset PI_OWNER_PASSWORD PI_APP_PASSWORD
