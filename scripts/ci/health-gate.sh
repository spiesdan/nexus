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

# O gate nunca imprime a URL inteira: query/fragmento podem carregar token e
# userinfo carrega senha. O log mostra só `esquema://host/caminho`.
mostra() {
  local u="$1" esq resto host caminho
  esq="${u%%://*}"
  if [ "$esq" = "$u" ] || [ -z "$esq" ]; then
    printf '<URL de esquema inválido>'; return
  fi
  resto="${u#*://}"
  resto="${resto%%\#*}"
  host="${resto%%/*}"
  host="${host##*@}"
  host="$(printf '%s' "$host" | tr 'A-Z' 'a-z')"
  caminho=""
  case "$resto" in
    */*) caminho="/${resto#*/}"; caminho="${caminho%%\?*}" ;;
  esac
  printf '%s://%s%s' "$esq" "$host" "$caminho"
}

case "$URL" in
  https://*) PROTO=(--proto '=https') ;;
  http://*)  PROTO=() ;;
  *) erro "URL sem esquema http/https — recusado antes de qualquer requisição (o valor não é impresso porque pode conter credencial)." ;;
esac

echo "GET $(mostra "$URL")"
saida="$(curl --silent --show-error ${PROTO[@]+"${PROTO[@]}"} \
  --max-time "$TIMEOUT" --retry 5 --retry-delay 15 --retry-all-errors \
  -w '\n%{http_code}' "$URL")" \
  || erro "health gate falhou em $(mostra "$URL") — alvo fora do ar ou sem a rota. Nada foi executado contra ele."

codigo="$(printf '%s' "$saida" | tail -n1)"
corpo="$(printf '%s' "$saida" | sed '$d')"

[ "$codigo" = "$ESPERADO" ] \
  || erro "health gate devolveu HTTP $codigo em $(mostra "$URL") (esperado $ESPERADO) — isso não é prova de saúde. Nada foi executado contra o alvo."

echo "health OK (HTTP $codigo): $corpo"
