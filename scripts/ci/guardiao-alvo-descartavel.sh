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
#   1. Parse inválido, esquema não aceito ou `userinfo` em URL web
#      (usuario:senha@host — credencial na URL é vazamento, não conveniência).
#      Query e fragmento no `--url` são recusados, não normalizados: o alvo é
#      esquema + host + porta (+ caminho), e `?token=` não entra em log.
#   2. Produção, em QUALQUER um dos três: app, Supabase e banco. A denylist é
#      por DOMÍNIO REGISTRÁVEL: `billhigiene.tech` bloqueia o host exato e
#      todos os subdomínios, em qualquer profundidade.
#   3. `--dominios-extra` não pode conter o domínio de produção nem subdomínio
#      dele; a checagem é explícita e não imprime a URL.
#   4. Banco fora do host do Supabase: os seeds abrem `pg.Pool` com
#      `SUPABASE_DB_URL` e escreveriam no banco errado.
#   5. Domínio registrável diferente do domínio do app para Supabase e banco,
#      a menos que o domínio esteja declarado em `--dominios-extra`.
#
# ── Regra de redação (única, sem exceção) ──────────────────────────────────
#
# Nenhuma mensagem imprime URL crua, nem em caminho de erro de parse. Saída
# permitida: esquema (ou "esquema inválido"), hostname e porta. Usuário,
# senha, query e fragmento nunca aparecem, nem truncados.
#
# O parse usa o parser WHATWG do Node (`new URL`), nunca split por `:` ou `/`:
# é o que faz `postgres_user` ser usuário, e não host. Node já existe no
# runner do GitHub Actions antes do `setup-node`; se faltar, o guardião falha
# alto em vez de validar com heurística.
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

command -v node >/dev/null 2>&1 \
  || erro "node não encontrado: o guardião usa o parser de URL do Node (new URL)."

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

# Produção: hosts conhecidos. O domínio registrável deles é o que bloqueia os
# subdomínios.
PROIBIDOS="crm.billhigiene.tech"

[ -n "$URL" ] || erro "--url é obrigatório"

# Confirmar (escrita) e declarar (descartável) são degraus distintos: um diz
# "eu sei que escreve", o outro diz "esse alvo pode ser destruído".
[ "$CONFIRMA" = "sim" ] \
  || erro "Confirmação ausente: seeds e specs ESCREVEM dados de teste no alvo. Digite 'sim' no input 'confirmar'."
[ "$DESCART" = "sim" ] \
  || erro "Declaração ausente: este workflow só roda contra alvo DESCARTÁVEL (staging ou instância temporária). Digite 'sim' no input 'descartavel'; produção não é alvo — para ela use o smoke-pos-deploy."

# Parser único. Imprime, uma por linha: esquema, hostname, porta, tem_userinfo,
# tem_query, tem_fragmento, alvo_normalizado. Sai != 0 sem imprimir a entrada
# quando o parse falha.
analisa() {
  node -e '
    const raw = process.argv[1];
    let u;
    try { u = new URL(raw); } catch { process.exit(2); }
    const temUser = (u.username !== "" || u.password !== "") ? "1" : "0";
    let host = u.hostname;
    while (host.endsWith(".")) host = host.slice(0, -1);
    let caminho = u.pathname || "";
    while (caminho.endsWith("/")) caminho = caminho.slice(0, -1);
    const autoridade = u.port ? `${host}:${u.port}` : host;
    const alvo = `${u.protocol}//${autoridade}${caminho}`;
    process.stdout.write([
      u.protocol.replace(/:$/, ""),
      host,
      u.port,
      temUser,
      u.search !== "" ? "1" : "0",
      u.hash !== "" ? "1" : "0",
      alvo,
    ].join("\n") + "\n");
  ' "$1"
}

# Lê a URL para as globais U_*. Devolve != 0 quando o parse falha.
le_url() {
  local saida
  saida="$(analisa "$1")" || return 1
  {
    IFS= read -r U_ESQ
    IFS= read -r U_HOST
    IFS= read -r U_PORTA
    IFS= read -r U_USER
    IFS= read -r U_QUERY
    IFS= read -r U_HASH
    IFS= read -r U_ALVO
  } <<< "$saida"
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

DOMINIO_PROD="$(dominio "${PROIBIDOS%%,*}")"

recusa_producao() { # USO: recusa_producao <host> <rótulo>
  local h="$1" rotulo="$2" d
  d="$(dominio "$h")"
  if [ "$d" = "$DOMINIO_PROD" ]; then
    erro "'$h' é produção (host ou subdomínio de '$DOMINIO_PROD', $rotulo) e este workflow ESCREVE no alvo. Recusado antes de qualquer requisição. Use o smoke-pos-deploy.yml, que é somente leitura."
  fi
}

# Extra do allowlist: só domínio, canonicalizado (minúsculo, sem ponto final).
# Produção e qualquer subdomínio dela são recusados explicitamente.
valida_extra() {
  local e="$1" ee
  case "$e" in
    *://*|*/*|*@*|*'?'*|*'#'*|*:*|*' '*)
      erro "--dominios-extra inválido: informe só domínios (ex.: supabase.co), sem esquema, caminho ou credencial." ;;
  esac
  ee="$(printf '%s' "$e" | tr 'A-Z' 'a-z')"
  ee="${ee%.}"
  [ -n "$ee" ] || erro "--dominios-extra com entrada vazia."
  case "$ee" in
    *[!a-z0-9.-]*) erro "--dominios-extra inválido: '$ee'." ;;
  esac
  if [ "$ee" = "$DOMINIO_PROD" ] || [ "${ee%.$DOMINIO_PROD}" != "$ee" ]; then
    erro "--dominios-extra: '$ee' é domínio protegido de produção (ou subdomínio de '$DOMINIO_PROD') e não pode ser liberado por allowlist."
  fi
  EXTRA_CANON="$ee"
}

# Normaliza e valida a allowlist ANTES de qualquer host: um extra protegido é
# erro mesmo quando ainda não há Supabase/banco para comparar. A função roda
# no shell atual (não em `$( )`), senão o `exit` do erro morreria no subshell.
EXTRAS_OK=""
if [ -n "$EXTRAS" ]; then
  for e in ${EXTRAS//,/ }; do
    valida_extra "$e"
    EXTRAS_OK="${EXTRAS_OK}${EXTRAS_OK:+ }$EXTRA_CANON"
  done
fi

# Valida uma URL e deixa host/porta/alvo nas globais. `tipo` = web | banco.
valida_url() { # USO: valida_url <url> <rótulo> <web|banco>
  local u="$1" rotulo="$2" tipo="$3"
  le_url "$u" \
    || erro "$rotulo: URL inválida (esquema ausente ou host ilegível). O valor não é impresso porque pode conter credencial."
  case "$tipo" in
    web)
      case "$U_ESQ" in
        http|https) ;;
        *) erro "$rotulo: esquema inválido (aceito http/https). O valor não é impresso porque pode conter credencial." ;;
      esac
      [ "$U_USER" -eq 0 ] \
        || erro "$rotulo: URL com userinfo (usuario:senha@host) é recusada — credencial não vai para log."
      ;;
    banco)
      case "$U_ESQ" in
        postgres|postgresql) ;;
        *) erro "$rotulo: esquema inválido (aceito postgres/postgresql). O valor não é impresso porque pode conter credencial." ;;
      esac
      # userinfo é a credencial do banco: aceito, e nunca impresso.
      ;;
  esac
  [ -n "$U_HOST" ] || erro "$rotulo: host ausente — recusado antes de qualquer requisição."
}

# ── 1. O app ────────────────────────────────────────────────────────────────
valida_url "$URL" "app" web
# Query e fragmento são recusados, não normalizados: `?token=` iria para o
# `ALVO`, para o `.env.e2e` e para o log do health gate.
[ "$U_QUERY" -eq 0 ] \
  || erro "app: URL com query é recusada. O alvo é esquema + host + porta (+ caminho); o valor não é impresso."
[ "$U_HASH" -eq 0 ] \
  || erro "app: URL com fragmento é recusada. O alvo é esquema + host + porta (+ caminho); o valor não é impresso."
HOST="$U_HOST"
ALVO="$U_ALVO"
recusa_producao "$HOST" "app"

if [ -n "${GITHUB_ENV:-}" ]; then
  echo "ALVO=$ALVO" >> "$GITHUB_ENV"
fi
echo "host aceito: $HOST"

# ── 2. Supabase e banco (quando os secrets existem) ─────────────────────────
if [ -n "$SUPA" ] || [ -n "$DB" ]; then
  [ -n "$SUPA" ] || erro "--supabase-url ausente: os dois andam juntos"
  [ -n "$DB" ] || erro "--db-url ausente: os dois andam juntos"

  valida_url "$SUPA" "supabase" web
  H_SUPA="$U_HOST"
  recusa_producao "$H_SUPA" "supabase"

  valida_url "$DB" "banco" banco
  H_DB="$U_HOST"
  recusa_producao "$H_DB" "banco"

  echo "supabase do alvo: $H_SUPA"
  echo "postgres do alvo: $H_DB"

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
    for e in $EXTRAS_OK; do
      [ "$d" = "$e" ] && achou=1
    done
    [ "$achou" -eq 1 ] \
      || erro "domínio do $rotulo ($d) difere do domínio do app ($D_APP) e não está em --dominios-extra. Instalação legítima com domínios diferentes declara a allowlist (que também recusa produção)."
  done
  echo "domínio aceito: app=$D_APP extras='${EXTRAS_OK:-nenhum}'"
fi
