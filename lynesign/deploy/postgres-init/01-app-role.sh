#!/bin/sh
# Creates the role the app connects as. NOSUPERUSER is what keeps row-level
# security, the second wall between customers, in force.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=app_password="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE lynesign_app WITH LOGIN NOSUPERUSER PASSWORD :'app_password';
ALTER DATABASE lynesign OWNER TO lynesign_app;
ALTER SCHEMA public OWNER TO lynesign_app;
SQL
