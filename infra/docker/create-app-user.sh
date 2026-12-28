#!/bin/sh
# Usuário da aplicação: sem DDL e sem superusuário.
set -eu
psql -v ON_ERROR_STOP=1 -v pass="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE csd_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'pass';
SQL
