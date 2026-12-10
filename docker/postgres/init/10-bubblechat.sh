#!/usr/bin/env bash
# Runs once, as the superuser, when the compose Postgres initialises an empty
# volume. The app connects as "bubblechat", which is not a superuser, so the
# extensions it cannot create itself (vector is not a trusted extension) are
# created here.
set -euo pipefail

: "${BUBBLECHAT_DB_PASSWORD:?BUBBLECHAT_DB_PASSWORD must be set}"

# template1 first: databases created later (the app's, per-run test databases)
# are copies of it and already have the extensions, so the app's
# "create extension if not exists" migration is a no-op.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname template1 <<'SQL'
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres --set=password="$BUBBLECHAT_DB_PASSWORD" <<'SQL'
CREATE ROLE bubblechat LOGIN CREATEDB NOSUPERUSER PASSWORD :'password';
CREATE DATABASE bubblechat OWNER bubblechat;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname bubblechat <<'SQL'
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
SQL