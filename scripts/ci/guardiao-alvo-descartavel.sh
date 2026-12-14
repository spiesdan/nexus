#!/usr/bin/env bash
# Guardião do alvo DESCARTÁVEL — a trava do `e2e-pos-deploy`, que ESCREVE no
# alvo (seeds, usuários, TOTP). Produção não é alvo deste workflow.
#
#   bash scripts/ci/guardiao-alvo-descartavel.sh \
#     --url https://staging.exemplo.com \
#     --confirmar sim --descartavel sim
#
#   # com os secrets do alvo (segunda passada):
#   bash scripts/ci/guardiao-alvo-descartavel.sh \
#     --url https://staging.exemplo.com \
#     --supabase-url https://abc.supabase.co \
#     --db-url 'postgresql://u:p@db.abc.supabase.co:5432/postgres' \
#     --dominios-extra supabase.co \
#     --confirmar sim --descartavel sim
#
# ── O que ele recusa, na ordem ──────────────────────────────────────────────
#
#   1. URL sem esquema, host inválido ou com `userinfo` (usuario:senha@host —
#      credencial na URL é vazamento, não conveniência).
#   2. Host de produção conhecido, em QUALQUER um dos três: app, Supabase e
#      banco. App em staging com banco de produção era o furo que importava.
#   3. Banco fora do host do Supabase: os seeds abrem `pg.Pool` com
#      `SUPABASE_DB_URL` e escreveriam no banco errado.
#   4. Domínio registrável diferente do domínio do app para Supabase e banco,
#      a menos que o domínio esteja declarado em `--dominios-extra`.
#
# A comparação é sempre por HOSTNAME canônico (minúsculo, sem ponto final,
# porta, query ou fragmento), nunca pela URL inteira com credencial.
#
# Saída: 0 = alvo aceitável; != 0 = recusado, com a linha `::error::` dizendo
# qual regra caiu. Com `GITHUB_ENV` definido, grava `ALVO=` normalizado.
set -uo pipefail

URL=""
SUPA=""
DB=""
EXTRAS=""
CONFIRMA=""
DESCART=""

erro() { echo "::error::$*"; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --url)             URL="${2:-}"; shift 2 ;;
    --supabase-url)    SUPA="${2:-}"; shift 2 ;;
    --db-url)          DB="${2:-}"; shift 2 ;;
    --dominios-extra)  EXTRAS="${2:-}"; shift 2 ;;
    --confirmar)       CONFIRMA="${2:-}"; shift 2 ;;
    --descartavel)     DESCART="${2:-}"; shift 2 ;;
    *) erro "argumento desconhecido: $1" ;;
  esac
done

# Produção: lista de hosts que este workflow nunca aceita como alvo.
PROIBIDOS="crm.billhigiene.tech"

[ -n "$URL" ] || erro "--url é obrigatório"

# Confirmar (escrita) e declarar (descartável) são degraus distintos: um diz
# "eu sei que escreve", o outro diz "esse alvo pode ser destruído".
[ "$CONFIRMA" = "sim" ] \
  || erro "Confirmação ausente: seeds e specs ESCREVEM dados de teste no alvo. Digite 'sim' no input 'confirmar'."
[ "$DESCART" = "sim" ] \
  || erro "Declaração ausente: este workflow só roda contra alvo DESCARTÁVEL (staging ou instância temporária). Digite 'sim' no input 'descartavel'; produção não é alvo — para ela use o smoke-pos-deploy."

# Validação e extração separadas de propósito: dentro de `$( )` o `exit` sai
# só do subshell, e um erro viraria host vazio seguido de "sucesso".
# `userinfo` é recusado antes de qualquer requisição: usuário/senha na URL é
# credencial exposta em log.
valida_url() {
  local u="$1" a eh_banco=0
  case "$u" in
    http://*|https://*) ;;
    postgres://*|postgresql://*) eh_banco=1 ;;
    *) erro "URL sem esquema aceito (http, https, postgresql): $u" ;;
  esac
  a="${u#*://}"
  # Userinfo em URL HTTP é credencial vazando em log. Em URL de banco, a
  # credencial É o userinfo: aceita, e nunca impressa (só o hostname sai).
  if [ "$eh_banco" -eq 0 ]; then
    case "$a" in
      *@*) erro "a URL não pode levar userinfo (usuario:senha@host) — recusado antes de qualquer requisição." ;;
    esac
  fi
  a="${a%%/*}"; a="${a%%\?*}"; a="${a%%#*}"; a="${a%%:*}"
  a="$(printf '%s' "$a" | tr 'A-Z' 'a-z')"
  a="${a%.}"
  [ -n "$a" ] || erro "não consegui extrair o host de '$u'"
  case "$a" in
    *[!a-z0-9.-]*) erro "host inválido: '$a'" ;;
  esac
}

canon() {
  local u="$1" a
  a="${u#*://}"
  a="${a##*@}"
  a="${a%%/*}"; a="${a%%\?*}"; a="${a%%#*}"; a="${a%%:*}"
  a="$(printf '%s' "$a" | tr 'A-Z' 'a-z')"
  printf '%s' "${a%.}"
}

# Domínio registrável aproximado: as duas últimas labels, ou três quando o
# sufixo público tem duas labels (com.br, co.uk...). Não substitui a lista
# pública de sufixos; aqui o objetivo é comparar "mesmo domínio" sem depender
# de rede.
dominio() {
  local h="$1" t2 r s2 r2
  case "$h" in
    *.*.*) ;;
    *) printf '%s' "$h"; return ;;
  esac
  t2="${h##*.}"; r="${h%.*}"; s2="${r##*.}"
  case "${s2}.${t2}" in
    com.br|org.br|net.br|co.uk|org.uk|com.au|co.nz)
      r2="${r%.*}"
      if [ "$r2" = "$r" ]; then
        printf '%s' "$r.$t2"
      else
        printf '%s.%s.%s' "${r2##*.}" "$s2" "$t2"
      fi
      ;;
    *)
      printf '%s.%s' "$s2" "$t2"
      ;;
  esac
}

recusa_producao() { # USO: recusa_producao <host> <rótulo>
  local h="$1" rotulo="$2" p
  for p in ${PROIBIDOS//,/ }; do
    if [ "$h" = "$p" ]; then
      erro "'$h' é produção ($rotulo) e este workflow ESCREVE no alvo. Recusado antes de qualquer requisição. Use o smoke-pos-deploy.yml, que é somente leitura."
    fi
  done
}

# ── 1. O app ────────────────────────────────────────────────────────────────
valida_url "$URL"
HOST="$(canon "$URL")"
recusa_producao "$HOST" "app"

# Barra(s) final(is) fora: o valor vira "$ALVO/api/v1/health".
while [ "${URL%/}" != "$URL" ]; do URL="${URL%/}"; done
if [ -n "${GITHUB_ENV:-}" ]; then
  echo "ALVO=$URL" >> "$GITHUB_ENV"
fi
echo "host aceito: $HOST"

# ── 2. Supabase e banco (quando os secrets existem) ─────────────────────────
if [ -n "$SUPA" ] || [ -n "$DB" ]; then
  [ -n "$SUPA" ] || erro "--supabase-url ausente: os dois andam juntos"
  [ -n "$DB" ] || erro "--db-url ausente: os dois andam juntos"

  valida_url "$SUPA"
  valida_url "$DB"
  H_SUPA="$(canon "$SUPA")"
  H_DB="$(canon "$DB")"
  echo "supabase do alvo: $H_SUPA"
  echo "postgres do alvo: $H_DB"

  recusa_producao "$H_SUPA" "supabase"
  recusa_producao "$H_DB" "banco"

  # Os seeds usam pg.Pool: banco de outro ambiente é escrita no lugar errado.
  case "$H_DB" in
    "$H_SUPA"|*".$H_SUPA") ;;
    *)
      erro "o banco ($H_DB) não pertence ao alvo do Supabase ($H_SUPA): precisa ser o mesmo host ou subdomínio dele. Os seeds escrevem no banco — banco de outro ambiente é recusado."
      ;;
  esac

  # Mesmo domínio registrável do app, ou allowlist explícita.
  D_APP="$(dominio "$HOST")"
  echo "domínio do app: $D_APP"
  for par in "supabase:$(dominio "$H_SUPA")" "banco:$(dominio "$H_DB")"; do
    rotulo="${par%%:*}"; d="${par#*:}"
    [ "$d" = "$D_APP" ] && continue
    achou=0
    for e in ${EXTRAS//,/ }; do
      e="$(printf '%s' "$e" | tr 'A-Z' 'a-z')"
      e="${e%.}"
      [ "$d" = "$e" ] && achou=1
    done
    [ "$achou" -eq 1 ] \
      || erro "domínio do $rotulo ($d) difere do domínio do app ($D_APP) e não está em --dominios-extra. Instalação legítima com domínios diferentes declara a allowlist (que também recusa produção)."
  done
  echo "domínio aceito: app=$D_APP extras='${EXTRAS:-nenhum}'"
fi
