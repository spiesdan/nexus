#!/usr/bin/env bash
# Smoke pós-deploy — prova que a versão publicada RESPONDE e está ROTEADA,
# sem usar segredo nenhum e sem escrever nada no alvo.
#
#   bash scripts/ci/smoke-pos-deploy.sh \
#     --url https://crm.exemplo.com \
#     --versao 4.7.1 \
#     --allowlist "crm.exemplo.com"
#
# ── O que este arquivo prova (e o que ele NÃO prova) ────────────────────────
#
# Só GET, nenhum header de autenticação. Ele confirma:
#
#   1. `/api/v1/health` responde 200, com versão IGUAL à esperada. Os seis
#      checks essenciais (supabase, redis, rate_limit, waha, internal_secret,
#      orcamento_pepper) precisam estar `ok`; `mercos_import` é integração
#      externa: precisa existir, `degraded` vira aviso, `down` reprova.
#   2. `/app` responde 307 apontando para `/login?next=%2Fapp` — o proxy e o
#      middleware estão no caminho.
#   3. `/login` responde 200 e renderiza os três campos (e-mail, senha e o
#      botão "Entrar"). Ele NÃO autentica.
#   4. A raiz `/` responde 307/308 e manda para `/app` — o domínio está
#      roteado para o app, não para a tela padrão do proxy.
#   5. Deixa escrito, no relatório, o que ficou de fora.
#
# O sidecar fiscal NÃO é medido aqui: ele não é publicado no domínio (o
# `docker-compose.prod.yml` o mantém só na rede interna). Quem quiser essa
# prova precisa de acesso à VPS — este workflow não tem, de propósito.
#
# A jornada de usuário também não é medida: para isso existe o
# `e2e-pos-deploy.yml`, que precisa dos cinco secrets do alvo e ESCREVE nele.
# Este aqui é o degrau barato que roda em ~10 segundos e não pode causar dano.
#
# ── Por que allowlist ───────────────────────────────────────────────────────
#
# Um `workflow_dispatch` com URL livre vira GET para onde quem disparou quiser.
# Sem credencial o risco é baixo, mas a allowlist custa duas linhas e fecha a
# porta: só https, e só host listado em `--allowlist`. O workflow passa a
# allowlist dele; este script nunca aceita host fora dela.
#
# `--permitir-http` existe SÓ para o teste local (`tests/shell/`), que sobe um
# servidor falso em HTTP. `tests/shell/smoke-pos-deploy.test.sh` reprova se o
# workflow passar essa flag — em produção o esquema é sempre https.
#
# Saída: 0 = tudo provado; != 0 = alguma prova falhou (a linha `::error::` diz
# qual). O resumo vai para `$GITHUB_STEP_SUMMARY` quando existir, e também para
# `--relatorio <arquivo>` quando pedido.
set -uo pipefail

URL=""
VERSAO=""
ALLOWLIST=""
RELATORIO=""
TIMEOUT=20
PERMITIR_HTTP=0

erro() { echo "::error::$*"; exit 1; }
ok()   { echo "ok   $*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --url)            URL="${2:-}"; shift 2 ;;
    --versao)         VERSAO="${2:-}"; shift 2 ;;
    --allowlist)      ALLOWLIST="${2:-}"; shift 2 ;;
    --relatorio)      RELATORIO="${2:-}"; shift 2 ;;
    --timeout)        TIMEOUT="${2:-}"; shift 2 ;;
    --permitir-http)  PERMITIR_HTTP=1; shift ;;
    *) erro "argumento desconhecido: $1" ;;
  esac
done

[ -n "$URL" ] || erro "--url é obrigatório"
[ -n "$VERSAO" ] || erro "--versao é obrigatório (a versão que deveria estar no ar)"
[ -n "$ALLOWLIST" ] || erro "--allowlist é obrigatório (hosts permitidos, separados por espaço ou vírgula)"

# ── 1. Entrada: esquema e host ──────────────────────────────────────────────
ESQUEMA="${URL%%://*}"
[ "$ESQUEMA" != "$URL" ] || erro "URL sem esquema — recusado antes de qualquer requisição (o valor não é impresso porque pode conter credencial)."
REST="${URL#*://}"
AUTORIDADE="${REST%%/*}"
case "$AUTORIDADE" in
  *@*) erro "a URL não pode levar userinfo (usuario:senha@host) — credencial na URL vira log. Recusado antes de qualquer requisição." ;;
esac
HOST="${AUTORIDADE%%:*}"
[ -n "$HOST" ] || erro "não consegui extrair o host da URL — recusado antes de qualquer requisição."
HOST="$(printf '%s' "$HOST" | tr 'A-Z' 'a-z')"
case "$AUTORIDADE" in
  *:*) BASE_PORTA="${AUTORIDADE##*:}" ;;
  *)   BASE_PORTA="" ;;
esac
ALLOWLIST="$(printf '%s' "$ALLOWLIST" | tr 'A-Z' 'a-z')"

if [ "$ESQUEMA" = "http" ] && [ "$PERMITIR_HTTP" -eq 1 ]; then
  :
elif [ "$ESQUEMA" != "https" ]; then
  erro "só https é aceito (recebido: $ESQUEMA). --permitir-http é exclusivo do teste local."
fi

HOST_OK=0
for PERMITIDO in ${ALLOWLIST//,/ }; do
  [ "$HOST" = "$PERMITIDO" ] && HOST_OK=1
done
[ "$HOST_OK" -eq 1 ] || erro "host '$HOST' fora da allowlist ($ALLOWLIST)"

BASE="${ESQUEMA}://${AUTORIDADE}"
echo "alvo: $BASE · versão esperada: $VERSAO"

# Resolve um header `Location` contra a base com o parser do Node. Comparar o
# texto do Location com sufixo é falso verde: `//evil.com/login?next=%2Fapp`
# começa com `/` e `https://evil.com/app` termina com `/app`. Só a URL
# resolvida (esquema, host, porta, caminho) prova para onde o cliente vai.
command -v node >/dev/null 2>&1 || erro "node não encontrado no runner (parser de Location)"
location_resolvida() {
  node -e '
    const [base, loc] = process.argv.slice(1);
    let u;
    try { u = new URL(loc, base); } catch { process.exit(2); }
    let host = u.hostname;
    while (host.endsWith(".")) host = host.slice(0, -1);
    process.stdout.write([u.protocol.replace(/:$/, ""), host, u.port, u.pathname, u.search].join("\n") + "\n");
  ' "$1" "$2"
}

# Lê o Location para as globais L_* (esquema, host, porta, caminho, query).
le_location() {
  local saida
  saida="$(location_resolvida "$1" "$2")" || return 1
  # Campos vazios (porta ou query implícitas) somem no fim da saída: o
  # `command substitution` come as quebras finais, então `read` pode bater em
  # EOF. O parser já validou; o status do último `read` não é o resultado.
  {
    IFS= read -r L_ESQ || true
    IFS= read -r L_HOST || true
    IFS= read -r L_PORTA || true
    IFS= read -r L_PATH || true
    IFS= read -r L_QUERY || true
  } <<< "$saida"
  L_ESQ="${L_ESQ:-}"; L_HOST="${L_HOST:-}"; L_PORTA="${L_PORTA:-}"
  L_PATH="${L_PATH:-}"; L_QUERY="${L_QUERY:-}"
  return 0
}

# Descrição segura: sem userinfo/query/fragmento no log.
descreve_location() {
  printf '%s://%s%s%s' "$L_ESQ" "$L_HOST" "${L_PORTA:+:$L_PORTA}" "$L_PATH"
}

# Host e porta do próprio destino de Location precisam ser os do alvo.
location_no_alvo() {
  [ "$L_ESQ" = "$ESQUEMA" ] && [ "$L_HOST" = "$HOST" ] && [ "$L_PORTA" = "$BASE_PORTA" ]
}

# ── 2. Health: versão e checks ──────────────────────────────────────────────
ERRO_CURL="$(mktemp)"
CABECALHOS_LOGIN="$(mktemp)"
CORPO="$(curl -sS -m "$TIMEOUT" -w '\n%{http_code}' "$BASE/api/v1/health" 2>"$ERRO_CURL")" \
  || erro "health: a requisição falhou: $(tr '\n' ' ' < "$ERRO_CURL" | head -c 300)"
STATUS="$(printf '%s' "$CORPO" | tail -n1)"
JSON="$(printf '%s' "$CORPO" | sed '$d')"
[ "$STATUS" = "200" ] || erro "health respondeu HTTP $STATUS (esperado 200)"

command -v jq >/dev/null 2>&1 || erro "jq não encontrado no runner"

STATUS_SAUDE="$(printf '%s' "$JSON" | jq -r '.data.status // empty')"

# Nomes exigidos por contrato (v4.7.2). `mercos_import` é integração externa:
# precisa EXISTIR, pode estar `degraded` (aviso), mas `down` reprova. Os outros
# seis precisam existir e estar `ok`.
ESSENCIAIS="supabase redis rate_limit waha internal_secret orcamento_pepper"
for ESSENCIAL in $ESSENCIAIS mercos_import; do
  printf '%s' "$JSON" | jq -e --arg c "$ESSENCIAL" '.data.checks[$c]' >/dev/null \
    || erro "check '$ESSENCIAL' ausente do health: contrato da v4.7.2 exige o nome no payload"
done
for ESSENCIAL in $ESSENCIAIS; do
  ESTADO_ESSENCIAL="$(printf '%s' "$JSON" | jq -r --arg c "$ESSENCIAL" '.data.checks[$c].status // "?"')"
  [ "$ESTADO_ESSENCIAL" = "ok" ] \
    || erro "check essencial '$ESSENCIAL' fora de ok ($ESSENCIAL=$ESTADO_ESSENCIAL)"
done

MERCOS_STATUS="$(printf '%s' "$JSON" | jq -r '.data.checks.mercos_import.status // "?"')"
case "$MERCOS_STATUS" in
  ok) AVISO_MERCOS="" ;;
  degraded) AVISO_MERCOS="mercos_import degraded: integração externa sem progresso; registrado, não reprova" ;;
  *) erro "check mercos_import status='$MERCOS_STATUS' (degraded é aviso; down reprova)" ;;
esac

# Qualquer outro check presente precisa estar `ok`.
CHECKS_RUINS="$(printf '%s' "$JSON" | jq -r '
  .data.checks // {} | to_entries[]
  | select(.key != "mercos_import")
  | select((.value.status // "") != "ok") | "\(.key)=\(.value.status // "?")"
' | paste -sd ',' -)"
[ -z "$CHECKS_RUINS" ] || erro "checks fora de ok: $CHECKS_RUINS"

# `healthy` é o normal. `degraded` só passa quando a única causa é o
# `mercos_import`; qualquer outra combinação é falso verde.
case "$STATUS_SAUDE" in
  healthy) ;;
  degraded)
    [ "$MERCOS_STATUS" = "degraded" ] \
      || erro "health status='degraded' sem mercos_import degraded: causa não identificada"
    ;;
  *) erro "health status='${STATUS_SAUDE:-?}' (esperado healthy, ou degraded só por mercos_import)${CHECKS_RUINS:+ · checks fora de ok: $CHECKS_RUINS}" ;;
esac

VERSAO_NO_AR="$(printf '%s' "$JSON" | jq -r '.data.version // empty')"
[ "$VERSAO_NO_AR" = "$VERSAO" ] \
  || erro "versão no ar='${VERSAO_NO_AR:-?}' é diferente da esperada '$VERSAO' (deploy não chegou ou versão errada)"
ok "health 200 · versão $VERSAO · status $STATUS_SAUDE"
ok "checks essenciais ok: ${ESSENCIAIS// /, }"
[ -z "$AVISO_MERCOS" ] || echo "aviso $AVISO_MERCOS"
[ -z "$AVISO_MERCOS" ] || ok "mercos_import degraded (aviso, não reprova)"

# ── 3. /app: o proxy e o middleware estão no caminho ────────────────────────
CABECALHOS="$(curl -sS -m "$TIMEOUT" -o /dev/null -D - "$BASE/app" 2>"$ERRO_CURL")" \
  || erro "/app: a requisição falhou: $(tr '\n' ' ' < "$ERRO_CURL" | head -c 300)"
STATUS_APP="$(printf '%s' "$CABECALHOS" | awk 'NR==1{print $2}')"
LOCAL_APP="$(printf '%s' "$CABECALHOS" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2}' | head -1)"
[ "$STATUS_APP" = "307" ] || erro "/app respondeu $STATUS_APP (esperado 307)"
# Location de outro host é recusado; `//evil.com` e URL absoluta passam pela
# resolução e caem na comparação de host/porta.
le_location "$BASE" "$LOCAL_APP" \
  || erro "/app devolveu Location inválido (não resolve contra a base)"
location_no_alvo \
  || erro "/app redirecionou para outro destino: $(descreve_location) (esperado $ESQUEMA://$HOST${BASE_PORTA:+:$BASE_PORTA}/login)"
[ "$L_PATH" = "/login" ] \
  || erro "/app redirecionou para '$(descreve_location)' (esperado /login)"
case "$L_QUERY" in
  '?next=%2Fapp'|'?next=/app') ;;
  *) erro "/app redirecionou para '$(descreve_location)' sem next=/app" ;;
esac
ok "/app 307 -> $(descreve_location)"
APP_DESTINO="$(descreve_location)"

# ── 3b. Raiz: o domínio entrega o app, não a tela padrão do proxy ──────────
# Um proxy mal configurado responde 200 ou 404 na raiz mesmo com o contêiner
# certo atrás dele. Exigir o salto para `/app` prova o roteamento do domínio.
CABECALHOS_RAIZ="$(curl -sS -m "$TIMEOUT" -o /dev/null -D - "$BASE/" 2>"$ERRO_CURL")" \
  || erro "/: a requisição falhou: $(tr '\n' ' ' < "$ERRO_CURL" | head -c 300)"
STATUS_RAIZ="$(printf '%s' "$CABECALHOS_RAIZ" | awk 'NR==1{print $2}')"
LOCAL_RAIZ="$(printf '%s' "$CABECALHOS_RAIZ" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2}' | head -1)"
case "$STATUS_RAIZ" in
  307|308) ;;
  *) erro "/ respondeu $STATUS_RAIZ (esperado 307 ou 308 para /app)" ;;
esac
le_location "$BASE" "$LOCAL_RAIZ" \
  || erro "/ devolveu Location inválido (não resolve contra a base)"
location_no_alvo \
  || erro "/ redirecionou para outro destino: $(descreve_location) (esperado $ESQUEMA://$HOST${BASE_PORTA:+:$BASE_PORTA}/app)"
case "$L_PATH" in
  /app|/app/) ;;
  *) erro "/ redirecionou para '$(descreve_location)' (esperado /app)" ;;
esac
ok "/ $STATUS_RAIZ -> $(descreve_location)"
RAIZ_DESTINO="$(descreve_location)"

# ── 4. Login: a tela renderiza os três campos ──────────────────────────────
LOGIN="$(curl -sS -m "$TIMEOUT" -D "$CABECALHOS_LOGIN" -w '\n%{http_code}' "$BASE/login" 2>"$ERRO_CURL")" \
  || erro "/login: a requisição falhou: $(tr '\n' ' ' < "$ERRO_CURL" | head -c 300)"
STATUS_LOGIN="$(printf '%s' "$LOGIN" | tail -n1)"
HTML_LOGIN="$(printf '%s' "$LOGIN" | sed '$d')"
[ "$STATUS_LOGIN" = "200" ] || erro "/login respondeu $STATUS_LOGIN (esperado 200)"

# X-Request-Id: prova que o middleware do app rodou. Uma página estática
# servida pelo proxy também teria 200 e um formulário parecido.
grep -qiE '^x-request-id: *[0-9a-f-]{8,}' "$CABECALHOS_LOGIN" \
  || erro "/login sem X-Request-Id (middleware não rodou ou quem respondeu não é o app)"

grep -q 'type="email"' <<<"$HTML_LOGIN" || erro "/login sem campo de e-mail"
grep -q 'type="password"' <<<"$HTML_LOGIN" || erro "/login sem campo de senha"
grep -q '>Entrar<' <<<"$HTML_LOGIN" || erro "/login sem o botão 'Entrar'"
ok "/login 200 · e-mail, senha e botão 'Entrar' presentes · X-Request-Id presente (não autenticou)"

# ── 5. Relatório: o que NÃO foi medido fica escrito ────────────────────────
RESUMO="### Smoke pós-deploy — $BASE

| Prova | Resultado |
|---|---|
| Versão no health | \`$VERSAO\` (igual à esperada) |
| Checks do health | essenciais ok · \`mercos_import\`: \`$MERCOS_STATUS\` |
| \`/app\` | 307 -> \`$APP_DESTINO\` |
| \`/\` | $STATUS_RAIZ -> \`$RAIZ_DESTINO\` |
| \`/login\` | 200, renderiza e-mail, senha e 'Entrar', com \`X-Request-Id\` |

${AVISO_MERCOS:+**Aviso:** $AVISO_MERCOS.}
**sidecar fiscal: NÃO MEDIDO por este workflow (não publicado no domínio).**
**Jornada de usuário: NÃO MEDIDA aqui — isso é o \`e2e-pos-deploy\`, que usa os secrets do alvo.**
"

echo
echo "sidecar fiscal: NÃO MEDIDO por este workflow (não publicado no domínio)."
echo "jornada de usuário: NÃO MEDIDA por este smoke (é o e2e-pos-deploy)."

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  printf '%s\n' "$RESUMO" >> "$GITHUB_STEP_SUMMARY"
fi
if [ -n "$RELATORIO" ]; then
  printf '%s\n' "$RESUMO" > "$RELATORIO"
fi

echo
echo "smoke pós-deploy: TUDO OK ($VERSAO em $BASE)"
