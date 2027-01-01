#!/bin/sh
set -eu
export APP_PASS="$(cat /run/secrets/runtime)" MIG_PASS="$(cat /run/secrets/migrator)"
psql -X -v ON_ERROR_STOP=1 -U postgres -d "$POSTGRES_DB" <<'SQL'
\getenv apppass APP_PASS
\getenv migpass MIG_PASS
CREATE ROLE hnu_migrate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'migpass';
CREATE ROLE hnu_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'apppass';
SELECT format('REVOKE ALL ON DATABASE %I FROM public',current_database()) \gexec
SELECT format('GRANT CONNECT, CREATE ON DATABASE %I TO hnu_migrate',current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO hnu_app',current_database()) \gexec
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO hnu_migrate;
GRANT USAGE ON SCHEMA public TO hnu_app;
SQL
