#!/usr/bin/env bash
#
# CNEFE — VARREDURA DIÁRIA (rede de segurança).
#
# A execução da janela resolve o passivo; esta varredura impede que o passivo
# volte: todo dia ela tenta o pino de PORTA nos destinos de cargas abertas que
# ainda não são porta. Roda o runner empacotado dentro do container `app` (a
# VPS não precisa de node/tsx) contra o índice em volume, sem download no
# caminho do request.
#
# Regras (as mesmas do backfill):
#   - só grava decisão "porta" (score >= 0,80);
#   - 0,55–0,80 vai para a fila de revisão, sem escrita;
#   - manual, entrada e nominatim:numero são intocáveis;
#   - sem índice, sai em silêncio (self-host sem a operação regional não muda);
#   - nunca reescreve carga iniciada — o runner filtra por `cnefePodeMelhorar`;
#     a varredura só passa por destinos de cargas abertas.
#
# Uso:
#   INSTALACAO_DIR=/var/www/crm CNEFE_DIR=/dados/cnefe \
#     /var/www/crm/scripts/cnefe-varredura-diaria.sh
#
# Variáveis:
#   INSTALACAO_DIR  diretório com docker-compose.prod.yml/.traefik.yml e .env
#   CNEFE_DIR       host do índice e do runner (default /dados/cnefe)
#   RUNNER          caminho do cnefe-destinos.mjs (default $CNEFE_DIR/...)
#   CNEFE_ORG       uuid de uma org; vazio = --todas
#   CNEFE_UF        UFs do índice (default SC,PR)
#   DRY_RUN=1       só imprime o comando (para o teste e para o runbook)
#
# Cron sugerido (ver docs/runbooks/geodados.md §8.1):
#   15 3 * * * root INSTALACAO_DIR=/var/www/crm /var/www/crm/scripts/cnefe-varredura-diaria.sh
set -euo pipefail

INSTALACAO_DIR="${INSTALACAO_DIR:-/var/www/crm}"
CNEFE_DIR="${CNEFE_DIR:-/dados/cnefe}"
RUNNER="${RUNNER:-$CNEFE_DIR/cnefe-destinos.mjs}"
ORG="${CNEFE_ORG:-}"
UF="${CNEFE_UF:-SC,PR}"
DRY_RUN="${DRY_RUN:-0}"

cd "$INSTALACAO_DIR"
for arquivo in docker-compose.prod.yml docker-compose.traefik.yml .env; do
  if [ ! -f "$arquivo" ]; then
    echo "cnefe: falta $arquivo em $INSTALACAO_DIR" >&2
    exit 2
  fi
done
if [ ! -f "$RUNNER" ]; then
  echo "cnefe: runner ausente em $RUNNER" >&2
  exit 2
fi

shopt -s nullglob
indices=("$CNEFE_DIR"/cnefe-*.jsonl.gz)
shopt -u nullglob
if [ "${#indices[@]}" -eq 0 ]; then
  echo "cnefe: sem índice em $CNEFE_DIR — nada a fazer (self-host sem operação regional)."
  exit 0
fi

# Gate de integridade quando o pacote foi instalado com manifesto. Sem
# manifesto, segue (o README do pacote diz como gerar o SHA256SUMS).
if [ -f "$CNEFE_DIR/SHA256SUMS" ]; then
  if ! (cd "$CNEFE_DIR" && sha256sum -c SHA256SUMS >/dev/null); then
    echo "cnefe: checksum do índice/runner falhou — varredura abortada" >&2
    exit 1
  fi
fi

mkdir -p "$CNEFE_DIR/revisar"

destino_revisao="/dados/cnefe/revisar/$(date +%F).jsonl"
args=(--todas --indice /dados/cnefe --uf "$UF" --executar --revisar-saida "$destino_revisao")
if [ -n "$ORG" ]; then
  args=(--org "$ORG" --indice /dados/cnefe --uf "$UF" --executar --revisar-saida "$destino_revisao")
fi

comando=(
  docker compose
  -f docker-compose.prod.yml
  -f docker-compose.traefik.yml
  run --rm --no-deps
  -v "$CNEFE_DIR:/dados/cnefe"
  app node "/dados/cnefe/$(basename "$RUNNER")" "${args[@]}"
)

if [ "$DRY_RUN" = "1" ]; then
  printf '%q ' "${comando[@]}"
  echo
  exit 0
fi

# Um cron por dia; se a rodada anterior ainda estiver de pé (indexação longa),
# a nova não compete com ela.
if command -v flock >/dev/null 2>&1; then
  exec flock -n "$CNEFE_DIR/.cnefe-varredura.lock" "${comando[@]}"
fi
exec "${comando[@]}"
