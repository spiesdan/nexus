#!/usr/bin/env bash
# Aplica o baseline.sql do Nexus no Postgres do Supabase local de staging G2.
# Roda psql dentro do contêiner g2-db (porta 5432 não é publicada no host).
set -euo pipefail
cd "$(dirname "$0")"

ENV_FILE=".env.staging"
BASELINE="${1:-../../supabase/baseline.sql}"
if [ ! -f "$ENV_FILE" ]; then
  echo "apply-baseline.sh: rode antes: node staging/g2/prepare-env.mjs" >&2
  exit 1
fi
if [ ! -f "$BASELINE" ]; then
  echo "apply-baseline.sh: baseline não encontrado: $BASELINE" >&2
  exit 1
fi

DC=(docker compose --env-file "$ENV_FILE" -f docker-compose.yml)

"${DC[@]}" exec -T g2-db psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -c \
  'create extension if not exists vector with schema public;
   create extension if not exists citext with schema public;
   create extension if not exists pg_trgm with schema public;'

"${DC[@]}" exec -T g2-db psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres < "$BASELINE"

echo "apply-baseline: baseline aplicado (ON_ERROR_STOP=1)."
