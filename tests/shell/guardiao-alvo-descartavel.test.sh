#!/usr/bin/env bash
# Prova do guardião do alvo descartável (`scripts/ci/guardiao-alvo-descartavel.sh`)
# e do health gate (`scripts/ci/health-gate.sh`) com as sondas que o QA mediu
# no #1246: sem estes casos, "verde" não diz nada.
#
#   bash tests/shell/guardiao-alvo-descartavel.test.sh
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
GUARD="$RAIZ/scripts/ci/guardiao-alvo-descartavel.sh"
GATE="$RAIZ/scripts/ci/health-gate.sh"

FALHAS=0
CASOS=0
passou() { CASOS=$((CASOS + 1)); echo "ok   $*"; }
falhou() { CASOS=$((CASOS + 1)); FALHAS=$((FALHAS + 1)); echo "FAIL $*"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"; [ -n "${SERVIDOR:-}" ] && kill "$SERVIDOR" 2>/dev/null' EXIT

# GUARD com app só (primeira passada). Saída e código em SAIDA/RC.
rodar_app() { # USO: rodar_app <url> [flags extras...]
  local url="$1"; shift
  SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url "$url" \
    --confirmar sim --descartavel sim "$@" 2>&1; echo "rc=$?")"
  RC="$(printf '%s' "$SAIDA" | tail -n1)"
}

espera_recusa() { # USO: espera_recusa <rótulo> <trecho da mensagem>
  local rotulo="$1" trecho="$2"
  if [ "$RC" != "rc=0" ] && printf '%s' "$SAIDA" | grep -q -- "$trecho"; then
    passou "$rotulo"
  else
    falhou "$rotulo (rc=$RC, saída: $(printf '%s' "$SAIDA" | head -1))"
  fi
}

# ── 1. Host do app: as formas que o QA mediu como escape ────────────────────
rodar_app 'https://CRM.billhigiene.tech/'
espera_recusa "host em maiúsculas é recusado" "é produção"

rodar_app 'https://crm.billhigiene.tech./'
espera_recusa "host com ponto final é recusado" "é produção"

rodar_app 'https://user@crm.billhigiene.tech/'
espera_recusa "userinfo na URL é recusado" "userinfo"

rodar_app 'https://crm.billhigiene.tech/?a=1'
espera_recusa "query na URL é recusada" "query é recusada"

rodar_app 'https://crm.billhigiene.tech/#x'
espera_recusa "fragmento na URL é recusado" "fragmento é recusada"

# ── 2. Declarações ──────────────────────────────────────────────────────────
SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --confirmar nao --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "sem 'confirmar=sim' recusa" "Confirmação ausente"

SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --confirmar sim --descartavel nao 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "sem 'descartavel=sim' recusa" "Declaração ausente"

# ── 3. Alvo coerente é aceito e o ALVO normalizado vai para o GITHUB_ENV ────
rodar_app 'https://staging.exemplo.com/'
if [ "$RC" = "rc=0" ] && grep -q '^ALVO=https://staging.exemplo.com$' "$TMP/genv"; then
  passou "alvo coerente é aceito e ALVO normalizado é gravado"
else
  falhou "alvo coerente não foi aceito ($RC)"
fi

# ── 4. Staging com Supabase e BANCO de produção (o furo crítico) ────────────
SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --supabase-url https://crm.billhigiene.tech \
  --db-url 'postgresql://u:p@crm.billhigiene.tech:5432/postgres' \
  --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "app staging com Supabase/banco de produção é recusado" "é produção"

# ── 5. Banco fora do host do Supabase ──────────────────────────────────────
SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --supabase-url https://abc.supabase.co \
  --db-url 'postgresql://u:p@db.outrodominio.com:5432/postgres' \
  --dominios-extra supabase.co,outrodominio.com \
  --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "banco fora do Supabase é recusado" "não pertence ao alvo do Supabase"

# ── 6. Domínio registrável diferente sem allowlist ─────────────────────────
SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --supabase-url https://abc.supabase.co \
  --db-url 'postgresql://u:p@db.abc.supabase.co:5432/postgres' \
  --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "Supabase em outro domínio sem allowlist é recusado" "difere do domínio do app"

# Com allowlist explícita, o mesmo alvo passa.
SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --supabase-url https://abc.supabase.co \
  --db-url 'postgresql://u:p@db.abc.supabase.co:5432/postgres' \
  --dominios-extra supabase.co \
  --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
[ "$RC" = "rc=0" ] && passou "allowlist explícita libera domínio diferente" \
  || falhou "allowlist explícita não liberou ($RC)"

# ── 7. A senha do banco não aparece na saída ───────────────────────────────
if printf '%s' "$SAIDA" | grep -q 'p@db\|:p@\|senha'; then
  falhou "saída do guardião contém credencial do banco"
else
  passou "saída do guardião imprime só hostnames, sem credencial"
fi

# ── 7a. Erro de esquema inválido não imprime a URL com senha ───────────────
# O QA mediu `ftp://user:senha@host` e `mysql://user:senha@host` saindo
# inteiros na mensagem de erro. Caminho de erro também é log.
SEGREDO="senha-que-nao-pode-vazar-123"
SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url "ftp://user:$SEGREDO@staging.exemplo.com" \
  --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "esquema ftp é recusado" "esquema inválido"
printf '%s' "$SAIDA" | grep -q "$SEGREDO" \
  && falhou "erro de esquema ftp imprime a senha" \
  || passou "erro de esquema ftp não imprime a senha"

SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url "https://user:$SEGREDO@staging.exemplo.com" \
  --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "userinfo https no app é recusado" "userinfo"
printf '%s' "$SAIDA" | grep -q "$SEGREDO" \
  && falhou "erro de userinfo https imprime a senha" \
  || passou "erro de userinfo https não imprime a senha"

SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --supabase-url https://abc.supabase.co \
  --db-url "mysql://user:$SEGREDO@db.abc.supabase.co:3306/postgres" \
  --dominios-extra supabase.co --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "esquema mysql no banco é recusado" "esquema inválido"
printf '%s' "$SAIDA" | grep -q "$SEGREDO" \
  && falhou "erro de esquema mysql imprime a senha" \
  || passou "erro de esquema mysql não imprime a senha"

# ── 7b. Query/fragmento são recusados e não entram no ALVO ─────────────────
# `?token=...` gravado em ALVO ia para o `.env.e2e` e para o log do health gate.
rm -f "$TMP/genv"
rodar_app 'https://staging.exemplo.com/?token=SEGREDO#frag'
espera_recusa "query/fragmento no alvo são recusados" "query é recusada"
if printf '%s' "$SAIDA" | grep -q 'SEGREDO' || grep -q 'ALVO=' "$TMP/genv" 2>/dev/null; then
  falhou "query/token vazou para o log ou para o ALVO"
else
  passou "query/token não aparecem no log nem no ALVO"
fi

rodar_app 'https://staging.exemplo.com/#frag'
espera_recusa "fragmento sozinho é recusado" "fragmento é recusada"

# ── 7c. Usuário de banco com `_` não é confundido com host ─────────────────
# O corte no primeiro dois-pontos lia `postgres_user` como host e recusava.
SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --supabase-url https://abc.supabase.co \
  --db-url 'postgresql://postgres_user:senha@db.abc.supabase.co:5432/postgres' \
  --dominios-extra supabase.co --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
if [ "$RC" = "rc=0" ] && printf '%s' "$SAIDA" | grep -q 'postgres do alvo: db.abc.supabase.co'; then
  passou "usuário de banco com '_' é aceito e só o host sai"
else
  falhou "usuário de banco com '_' foi recusado ($RC: $(printf '%s' "$SAIDA" | head -1))"
fi

# ── 7d. Allowlist não libera subdomínio de produção ────────────────────────
# `--dominios-extra billhigiene.tech` passava com supabase.crm.billhigiene.tech
# e o banco logo abaixo, ou seja, seeds no banco de produção.
SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --supabase-url https://supabase.crm.billhigiene.tech \
  --db-url 'postgresql://u:p@db.supabase.crm.billhigiene.tech:5432/postgres' \
  --dominios-extra billhigiene.tech --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "allowlist com domínio de produção é recusada explicitamente" "protegido"

SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.exemplo.com \
  --dominios-extra 'BILLHIGIENE.TECH.' --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "allowlist canonicaliza maiúscula/ponto antes de checar produção" "protegido"

SAIDA="$(GITHUB_ENV="$TMP/genv" bash "$GUARD" --url https://staging.crm.billhigiene.tech \
  --confirmar sim --descartavel sim 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "app em subdomínio de produção é recusado" "é produção"

# ── 8. Health gate: 3xx NÃO é sucesso ─────────────────────────────────────
PORTA="$(python3 - <<'PY'
import socket
s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()
PY
)"
cat > "$TMP/servidor.py" <<'PY'
import os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
CODIGO = int(os.environ.get("CODIGO", "200"))
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        corpo = b'{"data":{"status":"healthy"}}'
        self.send_response(CODIGO)
        self.send_header("Content-Type", "application/json")
        if 300 <= CODIGO < 400:
            self.send_header("Location", "https://outro.host/health")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)
HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY

subir() {
  [ -n "${SERVIDOR:-}" ] && kill "$SERVIDOR" 2>/dev/null && wait "$SERVIDOR" 2>/dev/null
  CODIGO="$1" python3 "$TMP/servidor.py" "$PORTA" &
  SERVIDOR=$!
  for _ in $(seq 1 50); do
    curl -s -o /dev/null -m 1 "http://127.0.0.1:$PORTA/" && return 0
    sleep 0.1
  done
  echo "servidor falso não subiu"; exit 1
}

for C in 301 302 307 308; do
  subir "$C"
  SAIDA="$(bash "$GATE" --url "http://127.0.0.1:$PORTA/api/v1/health" --timeout 3 2>&1; echo "rc=$?")"
  RC="$(printf '%s' "$SAIDA" | tail -n1)"
  espera_recusa "health gate reprova $C" "HTTP $C"
done

subir 200
SAIDA="$(bash "$GATE" --url "http://127.0.0.1:$PORTA/api/v1/health" --timeout 3 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
[ "$RC" = "rc=0" ] && passou "health gate aceita 200" || falhou "health gate reprovou 200"

# ── 8b. O health gate não imprime query (token) no log ─────────────────────
SAIDA="$(bash "$GATE" --url "http://127.0.0.1:$PORTA/api/v1/health?token=$SEGREDO" --timeout 3 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
if [ "$RC" = "rc=0" ] && ! printf '%s' "$SAIDA" | grep -q "$SEGREDO"; then
  passou "health gate não imprime query/token no log"
else
  falhou "health gate imprimiu a query/token ($RC)"
fi

# ── 8c. URL inválida não é impressa (pode conter credencial) ───────────────
SAIDA="$(bash "$GATE" --url "ftp://user:$SEGREDO@host/health" --timeout 3 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
if [ "$RC" != "rc=0" ] && ! printf '%s' "$SAIDA" | grep -q "$SEGREDO"; then
  passou "health gate recusa esquema inválido sem imprimir a senha"
else
  falhou "health gate imprimiu a senha no erro de esquema ($RC)"
fi

echo
if [ "$FALHAS" -eq 0 ]; then
  echo "guardiao-alvo-descartavel: $CASOS/$CASOS ok"
else
  echo "guardiao-alvo-descartavel: $FALHAS de $CASOS falharam"
  exit 1
fi
