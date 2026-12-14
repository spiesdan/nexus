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
espera_recusa "query na URL é recusada" "é produção"

rodar_app 'https://crm.billhigiene.tech/#x'
espera_recusa "fragmento na URL é recusado" "é produção"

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

# ── 8. Health gate: 302 NÃO é sucesso ─────────────────────────────────────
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
        if CODIGO == 302:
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

subir 302
SAIDA="$(bash "$GATE" --url "http://127.0.0.1:$PORTA/api/v1/health" --timeout 3 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
espera_recusa "health gate reprova 302" "HTTP 302"

subir 200
SAIDA="$(bash "$GATE" --url "http://127.0.0.1:$PORTA/api/v1/health" --timeout 3 2>&1; echo "rc=$?")"
RC="$(printf '%s' "$SAIDA" | tail -n1)"
[ "$RC" = "rc=0" ] && passou "health gate aceita 200" || falhou "health gate reprovou 200"

echo
if [ "$FALHAS" -eq 0 ]; then
  echo "guardiao-alvo-descartavel: $CASOS/$CASOS ok"
else
  echo "guardiao-alvo-descartavel: $FALHAS de $CASOS falharam"
  exit 1
fi
