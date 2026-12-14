#!/usr/bin/env bash
# Health gate do `e2e-pos-deploy` — o alvo descartável precisa estar de pé
# ANTES de instalar dependências ou semear qualquer coisa.
#
#   bash scripts/ci/health-gate.sh --url https://staging.exemplo.com/api/v1/health
#
# Exige HTTP 200 exatamente. `curl --fail` NÃO reprova 3xx (só >=400), e sem
# `--location` o corpo de um 302 sai vazio: um "302 com sucesso" seria falso
# verde. O código recebido aparece na mensagem de erro.
#
# Sem `--location` de propósito: um 3xx do alvo não pode redirecionar o teste
# para outro host. Com alvo https, `--proto '=https'` impede downgrade.
set -uo pipefail

URL=""
ESPERADO=200
TIMEOUT=30

erro() { echo "::error::$*"; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --url)      URL="${2:-}"; shift 2 ;;
    --esperado) ESPERADO="${2:-}"; shift 2 ;;
    --timeout)  TIMEOUT="${2:-}"; shift 2 ;;
    *) erro "argumento desconhecido: $1" ;;
  esac
done

[ -n "$URL" ] || erro "--url é obrigatório"

case "$URL" in
  https://*) PROTO=(--proto '=https') ;;
  http://*)  PROTO=() ;;
  *) erro "URL sem esquema http/https: $URL" ;;
esac

echo "GET $URL"
saida="$(curl --silent --show-error ${PROTO[@]+"${PROTO[@]}"} \
  --max-time "$TIMEOUT" --retry 5 --retry-delay 15 --retry-all-errors \
  -w '\n%{http_code}' "$URL")" \
  || erro "health gate falhou em $URL — alvo fora do ar ou sem a rota. Nada foi executado contra ele."

codigo="$(printf '%s' "$saida" | tail -n1)"
corpo="$(printf '%s' "$saida" | sed '$d')"

[ "$codigo" = "$ESPERADO" ] \
  || erro "health gate devolveu HTTP $codigo (esperado $ESPERADO) — isso não é prova de saúde. Nada foi executado contra o alvo."

echo "health OK (HTTP $codigo): $corpo"
