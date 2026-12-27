#!/bin/sh
# Staging G2: aplica o schema de bootstrap do Supabase local (roles, schemas,
# supabase_functions) e entrega o PID 1 ao entrypoint da imagem postgres.
# Segredos vêm só do ambiente (POSTGRES_PASSWORD/JWT_SECRET); nada é gravado.
set -eu
cp /g2/db-schema.sql /etc/postgresql.schema.sql
exec docker-entrypoint.sh postgres -D /etc/postgresql
