#!/usr/bin/env bash
# Sobe o staging sintético integrado G2 sobre a base `nexus-expedicao-staging`
# (zona AGPL v0.1.3 em 127.0.0.1:8088). Não toca produção nem staging-g1.
set -euo pipefail
cd "$(dirname "$0")"

ENV_FILE=".env.staging"
APP_ENV=".env.staging.app"

if [ ! -f "$ENV_FILE" ] || [ ! -f "$APP_ENV" ]; then
  echo "up.sh: faltam .env.staging/.env.staging.app; rode: node staging/g2/prepare-env.mjs" >&2
  exit 1
fi

if ! grep -qE '^G2_NEXUS_IMAGE=ghcr\.io/spiesdan/nexus(@sha256:[0-9a-f]{64}|:sha-[0-9a-f]{40})$' "$ENV_FILE"; then
  echo "up.sh: G2_NEXUS_IMAGE precisa ser a imagem do head congelado por digest/sha (sem placeholder)." >&2
  exit 1
fi
if grep -q 'PREENCHER_DIGEST' "$ENV_FILE"; then
  echo "up.sh: há placeholder PREENCHER_DIGEST em .env.staging; congele as imagens antes de subir." >&2
  exit 1
fi

for net in nexus-expedicao-staging_internal nexus-expedicao-staging_edge; do
  if ! docker network inspect "$net" >/dev/null 2>&1; then
    echo "up.sh: rede externa $net ausente; suba antes a base da zona AGPL (compose/staging, v0.1.3) com egress-lockdown aplicado." >&2
    exit 1
  fi
done

ACTION="${1:-up}"
case "$ACTION" in
  up)
    docker compose --env-file "$ENV_FILE" -f docker-compose.yml up -d --remove-orphans
    docker compose --env-file "$ENV_FILE" -f docker-compose.yml ps
    ;;
  down)
    docker compose --env-file "$ENV_FILE" -f docker-compose.yml down --remove-orphans
    ;;
  restart)
    docker compose --env-file "$ENV_FILE" -f docker-compose.yml restart
    docker compose --env-file "$ENV_FILE" -f docker-compose.yml ps
    ;;
  *)
    echo "uso: $0 [up|down|restart]" >&2
    exit 2
    ;;
esac
