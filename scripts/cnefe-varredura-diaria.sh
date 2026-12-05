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
#   CNEFE_ORG       uuid de uma organização (obrigatório, salvo opt-in abaixo)
#   CNEFE_TODAS=1   opt-in explícito para --todas (nunca por acidente no cron)
#   CNEFE_UF        UFs do índice (default SC,PR)
#
# O compose do proxy é escolhido como no kit: REVERSE_PROXY do .env da
# instalação (default caddy). Só com REVERSE_PROXY=traefik o arquivo
# docker-compose.traefik.yml é lido/exigido; no modo caddy ele não é preciso.
#   DRY_RUN=1       só imprime o comando (para o teste e para o runbook)
#
# Contrato com o cron: `docker compose run --rm --no-deps` NUNCA recria, para
# ou reinicia o container do app; a varredura é um processo efêmero. Se este
# script falhar, ele não pode derrubar nada — o cron só registra o rc no log.
#
# Cron sugerido (ver docs/runbooks/geodados.md §8.1):
#   15 3 * * * root INSTALACAO_DIR=/var/www/crm CNEFE_ORG=<uuid> \
#     /var/www/crm/scripts/cnefe-varredura-diaria.sh
set -euo pipefail

INSTALACAO_DIR="${INSTALACAO_DIR:-/var/www/crm}"
CNEFE_DIR="${CNEFE_DIR:-/dados/cnefe}"
RUNNER="${RUNNER:-$CNEFE_DIR/cnefe-destinos.mjs}"
ORG="${CNEFE_ORG:-}"
UF="${CNEFE_UF:-SC,PR}"
DRY_RUN="${DRY_RUN:-0}"

cd "$INSTALACAO_DIR"
for arquivo in docker-compose.prod.yml .env; do
  if [ ! -f "$arquivo" ]; then
    echo "cnefe: falta $arquivo em $INSTALACAO_DIR" >&2
    exit 2
  fi
done

# Mesma regra do kit (hostgator-setup-kit/_common.sh, dc()/dc_files()):
# proxy padrão caddy; o compose do traefik só entra quando o .env manda.
valor_env() {
  local chave="$1"
  sed -n "s/^[[:space:]]*${chave}[[:space:]]*=[[:space:]]*//p" .env \
    | tail -n1 | tr -d '\r' \
    | sed -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}
REVERSE_PROXY="$(valor_env REVERSE_PROXY | tr '[:upper:]' '[:lower:]')"
REVERSE_PROXY="${REVERSE_PROXY:-caddy}"
COMPOSE_FILES=(-f docker-compose.prod.yml)
if [ "$REVERSE_PROXY" = "traefik" ]; then
  if [ ! -f docker-compose.traefik.yml ]; then
    echo "cnefe: REVERSE_PROXY=traefik mas falta docker-compose.traefik.yml em $INSTALACAO_DIR" >&2
    exit 2
  fi
  COMPOSE_FILES+=(-f docker-compose.traefik.yml)
fi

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
  if command -v sha256sum >/dev/null 2>&1; then
    checksum_ok() { (cd "$CNEFE_DIR" && sha256sum -c SHA256SUMS >/dev/null); }
  elif command -v shasum >/dev/null 2>&1; then
    checksum_ok() { (cd "$CNEFE_DIR" && shasum -a 256 -c SHA256SUMS >/dev/null); }
  else
    checksum_ok() { return 1; }
  fi
  if ! checksum_ok; then
    echo "cnefe: checksum do índice/runner falhou — varredura abortada" >&2
    exit 1
  fi
fi

# --todas é opt-in: um cron com CNEFE_ORG vazio não pode varrer todas as orgs
# por acidente. Sem org e sem o opt-in explícito, sai em silêncio.
if [ -z "$ORG" ] && [ "${CNEFE_TODAS:-0}" != "1" ]; then
  echo "cnefe: defina CNEFE_ORG=<uuid> ou CNEFE_TODAS=1 (--todas é opt-in)."
  exit 0
fi

mkdir -p "$CNEFE_DIR/revisar"

destino_revisao="/dados/cnefe/revisar/$(date +%F).jsonl"
if [ -n "$ORG" ]; then
  args=(--org "$ORG" --indice /dados/cnefe --uf "$UF" --executar --revisar-saida "$destino_revisao")
else
  args=(--todas --indice /dados/cnefe --uf "$UF" --executar --revisar-saida "$destino_revisao")
fi

comando=(
  docker compose "${COMPOSE_FILES[@]}"
  run --rm --no-deps
  -v "$CNEFE_DIR:/dados/cnefe"
  app node "/dados/cnefe/$(basename "$RUNNER")" "${args[@]}"
)

if [ "$DRY_RUN" = "1" ]; then
  printf '%q ' "${comando[@]}"
  echo
  exit 0
fi

# Um cron por dia; se a rodada anterior ainda estiver de pé (janela longa), a
# nova não compete com ela. `mkdir` é atômico e portátil (macOS e VPS); não
# depende de flock. O lock é removido ao fim, mesmo com falha do runner.
LOCK="$CNEFE_DIR/.cnefe-varredura.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  echo "cnefe: outra varredura em andamento — saindo sem competir."
  exit 0
fi
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT INT TERM
"${comando[@]}"
status=$?
exit "$status"
