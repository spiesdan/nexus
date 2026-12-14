#!/usr/bin/env bash
# Prova do `scripts/ci/smoke-pos-deploy.sh` contra um alvo FALSO, em HTTP local.
# Nada aqui toca a produção: o servidor é um `python3` descartável em
# 127.0.0.1, e o script só aceita HTTP quando recebe `--permitir-http`, flag
# que existe exclusivamente para este teste.
#
#   bash tests/shell/smoke-pos-deploy.test.sh
#
# O que está sob prova:
#   1. Caminho feliz: health 200 com a versão certa, checks ok, /app 307 para
#      /login?next=%2Fapp, raiz 307 para /app e /login com os três campos -> sai 0.
#   2. Versão diferente da esperada -> sai != 0 e diz qual veio.
#   3. http:// sem `--permitir-http` -> recusado antes de qualquer requisição.
#   4. Host fora da allowlist -> recusado antes de qualquer requisição.
#   5. Check do health fora de `ok` -> sai != 0 nomeando o check.
#   6. /app sem 307 -> sai != 0.
#   7. O workflow NUNCA passa `--permitir-http` e exige versão e allowlist.
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
SCRIPT="$RAIZ/scripts/ci/smoke-pos-deploy.sh"
WORKFLOW="$RAIZ/.github/workflows/smoke-pos-deploy.yml"
WORKFLOW_E2E="$RAIZ/.github/workflows/e2e-pos-deploy.yml"

FALHAS=0
CASOS=0
passou() { CASOS=$((CASOS + 1)); echo "ok   $*"; }
falhou() { CASOS=$((CASOS + 1)); FALHAS=$((FALHAS + 1)); echo "FAIL $*"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"; [ -n "${SERVIDOR:-}" ] && kill "$SERVIDOR" 2>/dev/null' EXIT

# Servidor falso: `MODO` muda a resposta para exercitar cada falha.
cat > "$TMP/servidor.py" <<'PY'
import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

MODO = os.environ.get("MODO", "ok")

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        caminho = self.path.split("?")[0]
        if caminho == "/api/v1/health":
            checks = {c: {"status": "ok"} for c in
                      ("supabase", "redis", "rate_limit", "waha", "mercos_import",
                       "internal_secret", "orcamento_pepper")}
            if MODO == "check-ruim":
                checks["waha"] = {"status": "down"}
            if MODO == "essencial-ausente":
                checks.pop("orcamento_pepper", None)
            if MODO == "mercos-degraded":
                checks["mercos_import"] = {"status": "degraded"}
            if MODO == "mercos-down":
                checks["mercos_import"] = {"status": "down"}
            # 503 é o que o produto devolve quando o rate limit cai para memória
            # em produção (lib/ai/dispatcher/rate-limit.ts). Não é aviso: é
            # instalação declarada não saudável.
            codigo = 503 if MODO == "health-503" else 200
            degraded = MODO in ("check-ruim", "health-503", "degraded-200", "mercos-degraded", "mercos-down")
            corpo = json.dumps({
                "data": {
                    "status": "degraded" if degraded else "healthy",
                    "version": "4.7.1",
                    "checks": checks,
                }
            }).encode()
            self.send_response(codigo)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(corpo)))
            self.end_headers()
            self.wfile.write(corpo)
            return
        if caminho == "/app":
            self.send_response(200 if MODO == "app-200" else 307)
            if MODO == "app-outro-host":
                self.send_header("Location", "https://outro.host/login?next=%2Fapp")
            elif MODO == "app-protocol-relative":
                self.send_header("Location", "//evil.com/login?next=%2Fapp")
            elif MODO == "app-absoluto-ok":
                self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/login?next=%2Fapp")
            elif MODO != "app-200":
                self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/login?next=%2Fapp")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if caminho == "/login":
            corpo = b'<form><input type="email" name="email"><input type="password" name="password"><button>Entrar</button></form>'
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            if MODO != "login-sem-request-id":
                self.send_header("X-Request-Id", "11111111-2222-3333-4444-555555555555")
            self.send_header("Content-Length", str(len(corpo)))
            self.end_headers()
            self.wfile.write(corpo)
            return
        if caminho == "/":
            self.send_response(200 if MODO == "raiz-200" else 307)
            if MODO == "raiz-cross-host":
                self.send_header("Location", "https://evil.com/app")
            elif MODO != "raiz-200":
                self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/app")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

HTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
PY

# Porta livre sorteada pelo próprio sistema.
PORTA="$(python3 - <<'PY'
import socket
s = socket.socket()
s.bind(("127.0.0.1", 0))
print(s.getsockname()[1])
s.close()
PY
)"
BASE="http://127.0.0.1:$PORTA"

subir() {
  [ -n "${SERVIDOR:-}" ] && kill "$SERVIDOR" 2>/dev/null && wait "$SERVIDOR" 2>/dev/null
  MODO="$1" python3 "$TMP/servidor.py" "$PORTA" &
  SERVIDOR=$!
  for _ in $(seq 1 50); do
    curl -s -o /dev/null -m 1 "$BASE/api/v1/health" && return 0
    sleep 0.1
  done
  echo "servidor falso não subiu"; exit 1
}

rodar() { # USO: rodar <versao> [flags extras...]
  local versao="$1"; shift
  bash "$SCRIPT" --url "$BASE" --versao "$versao" --allowlist "127.0.0.1" \
    --permitir-http --timeout 3 "$@" 2>&1
}

# ── 1. Caminho feliz ────────────────────────────────────────────────────────
subir ok
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
if [ "$(printf '%s' "$SAIDA" | tail -n1)" = "rc=0" ]; then
  passou "caminho feliz sai 0"
else
  falhou "caminho feliz deveria sair 0: $(printf '%s' "$SAIDA" | tail -3)"
fi
printf '%s' "$SAIDA" | grep -q 'sidecar fiscal: NÃO MEDIDO' \
  && passou "relatório declara o sidecar fiscal como não medido" \
  || falhou "relatório não declara o sidecar fiscal"

# ── 2. Versão diferente ─────────────────────────────────────────────────────
SAIDA="$(rodar 9.9.9; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "versão diferente reprova" || falhou "versão diferente passou"
printf '%s' "$SAIDA" | grep -q "é diferente da esperada '9.9.9'" \
  && passou "mensagem aponta a versão esperada" || falhou "mensagem sem a versão esperada"

# ── 3. http:// sem a flag de teste ──────────────────────────────────────────
SAIDA="$(bash "$SCRIPT" --url "$BASE" --versao 4.7.1 --allowlist "127.0.0.1" --timeout 3 2>&1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "http sem --permitir-http reprova" || falhou "http sem flag passou"
printf '%s' "$SAIDA" | grep -q "só https é aceito" \
  && passou "recusa cita o esquema" || falhou "recusa sem mensagem de esquema"

# ── 4. Host fora da allowlist ───────────────────────────────────────────────
SAIDA="$(bash "$SCRIPT" --url "$BASE" --versao 4.7.1 --allowlist "outro.host" \
  --permitir-http --timeout 3 2>&1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "host fora da allowlist reprova" || falhou "host fora da allowlist passou"
printf '%s' "$SAIDA" | grep -q "fora da allowlist" \
  && passou "recusa cita a allowlist" || falhou "recusa sem mensagem de allowlist"

# ── 5. Check do health fora de ok ───────────────────────────────────────────
subir check-ruim
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "check fora de ok reprova" || falhou "check fora de ok passou"
printf '%s' "$SAIDA" | grep -q "waha=down" \
  && passou "mensagem nomeia o check e o estado" || falhou "mensagem não nomeia o check"

# ── 5b. Health 503 e "degraded" com 200 reprovam ────────────────────────────
# 503 é o que o produto devolve com rate limit em memória em produção: a
# instalação se declara não saudável. E 200 sozinho não prova nada — o corpo
# sai "degraded" sem mudar o código HTTP, que é o falso verde mais fácil.
subir health-503
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "health 503 reprova" || falhou "health 503 passou"
printf '%s' "$SAIDA" | grep -q "HTTP 503" \
  && passou "mensagem cita o 503" || falhou "mensagem sem o 503"

subir degraded-200
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "health 200 com status degraded reprova" || falhou "degraded com 200 passou"
printf '%s' "$SAIDA" | grep -q "status='degraded'" \
  && passou "mensagem nomeia o status degraded" || falhou "mensagem sem o status degraded"

# ── 5c. Os SETE checks essenciais existem ────────────────────────────────────
# Exigir só cinco deixava alvo sem `internal_secret` e sem `orcamento_pepper`
# passar: são checks que a v4.7.2 devolve e que provam o segredo interno.
subir essencial-ausente
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "check essencial ausente reprova" || falhou "alvo sem orcamento_pepper passou"
printf '%s' "$SAIDA" | grep -q "orcamento_pepper" \
  && passou "mensagem nomeia o check essencial ausente" \
  || falhou "mensagem não nomeia o check ausente"

# ── 5d. mercos_import: degraded é aviso, down reprova ──────────────────────
# É integração externa: pode estar sem progresso sem que a instalação esteja
# quebrada. Mas o nome tem de existir no payload (contrato) e `down` é falha.
subir mercos-degraded
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
if [ "$(printf '%s' "$SAIDA" | tail -n1)" = "rc=0" ] \
  && printf '%s' "$SAIDA" | grep -q 'mercos_import degraded'; then
  passou "mercos_import degraded passa com aviso"
else
  falhou "mercos_import degraded não passou com aviso"
fi

subir mercos-down
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "mercos_import down reprova" || falhou "mercos_import down passou"

# ── 6. /app sem 307 ─────────────────────────────────────────────────────────
subir app-200
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "/app sem 307 reprova" || falhou "/app 200 passou"
printf '%s' "$SAIDA" | grep -q "esperado 307" \
  && passou "mensagem diz o status esperado" || falhou "mensagem sem o 307"

# ── 6a. /app apontando para outro host ──────────────────────────────────────
subir app-outro-host
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "/app para outro host reprova" || falhou "/app cross-host passou"
printf '%s' "$SAIDA" | grep -q "outro destino" \
  && passou "mensagem aponta o destino de fora" || falhou "mensagem sem o destino de fora"

# ── 6a2. Location protocol-relative (`//evil.com`) ──────────────────────────
# Começa com `/`, então a checagem antiga de caminho absoluto deixava passar.
subir app-protocol-relative
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "/app com Location //evil.com reprova" || falhou "/app protocol-relative passou"
printf '%s' "$SAIDA" | grep -q "outro destino" \
  && passou "mensagem aponta o destino resolvido fora do alvo" \
  || falhou "mensagem não aponta o destino fora do alvo"

# ── 6a3. Location absoluto no MESMO host (com porta) continua aceito ────────
subir app-absoluto-ok
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" = "rc=0" ] \
  && passou "/app com Location absoluto no mesmo host passa" \
  || falhou "/app absoluto no mesmo host foi recusado"

# ── 6c. /login sem X-Request-Id ─────────────────────────────────────────────
subir login-sem-request-id
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "/login sem X-Request-Id reprova" || falhou "/login sem request-id passou"
printf '%s' "$SAIDA" | grep -q "sem X-Request-Id" \
  && passou "mensagem cita o header ausente" || falhou "mensagem sem o X-Request-Id"

# ── 6b. Raiz sem salto para /app ─────────────────────────────────────────────
# Proxy servindo a própria tela na raiz (200) é o sintoma de roteamento
# quebrado: o domínio responde, mas não é o app que atende.
subir raiz-200
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "/ sem salto para /app reprova" || falhou "/ 200 passou"
printf '%s' "$SAIDA" | grep -q "esperado 307 ou 308" \
  && passou "mensagem diz o status esperado na raiz" || falhou "mensagem sem o 307/308 da raiz"

# ── 6b2. Raiz para outro host ───────────────────────────────────────────────
# A checagem antiga olhava só o sufixo `/app`: `https://evil.com/app` passava.
subir raiz-cross-host
SAIDA="$(rodar 4.7.1; echo "rc=$?")"
[ "$(printf '%s' "$SAIDA" | tail -n1)" != "rc=0" ] \
  && passou "/ para outro host reprova" || falhou "/ cross-host passou"
printf '%s' "$SAIDA" | grep -q "outro destino" \
  && passou "mensagem da raiz aponta o destino fora do alvo" \
  || falhou "mensagem da raiz não aponta o destino fora do alvo"

# ── 7. O workflow não pode afrouxar o que o teste afrouxa ───────────────────
grep -q -- '--permitir-http' "$WORKFLOW" \
  && falhou "workflow passa --permitir-http (só o teste pode)" \
  || passou "workflow não usa --permitir-http"
grep -q '^      versao:' "$WORKFLOW" && grep -q 'required: true' "$WORKFLOW" \
  && passou "versão esperada é obrigatória no workflow" \
  || falhou "versão esperada não consta como obrigatória"
grep -q 'allowlist' "$WORKFLOW" \
  && passou "workflow declara allowlist" || falhou "workflow sem allowlist"
grep -q -- '--allowlist' "$WORKFLOW" \
  && passou "workflow passa a allowlist para o script" \
  || falhou "workflow não passa --allowlist (guard inútil)"
grep -q 'digest_esperado' "$WORKFLOW" \
  && passou "workflow compara o digest da tag" || falhou "workflow sem digest"

# A URL crua só pode entrar no primeiro passo: ele grava o BASE já sem query,
# fragmento ou userinfo, e os passos seguintes herdam do GITHUB_ENV. Se um
# passo voltar a ler `inputs.url`, um `?token=` vaza no resumo/log.
[ "$(grep -c 'BASE: \${{ inputs.url }}' "$WORKFLOW")" -eq 1 ] \
  && passou "só o primeiro passo lê a URL crua (resto usa BASE sanitizado)" \
  || falhou "workflow volta a ler inputs.url em passo posterior"
grep -n 'uses:' "$WORKFLOW" | grep -qvE '@[0-9a-f]{40}( |$)' \
  && falhou "smoke-pos-deploy tem action em tag móvel" \
  || passou "smoke-pos-deploy pina as actions por SHA"

# ── 8. Aviso de não cobertura no workflow ───────────────────────────────────
grep -q 'sidecar fiscal: NÃO MEDIDO' "$WORKFLOW" \
  && passou "workflow escreve a não cobertura do sidecar" \
  || falhou "workflow não declara a não cobertura do sidecar"

# ── 9. Não existe segundo input de URL ──────────────────────────────────────
# O sidecar fiscal não é publicado no domínio: medido, a rota responde 307 na
# borda. Um input de URL para ele seria um GET livre fora do guard de
# https/allowlist — e sem uso real a partir do runner. Por isso ele não existe.
grep -q '^      sidecar_url:' "$WORKFLOW" \
  && falhou "workflow ainda declara sidecar_url (GET fora do guard)" \
  || passou "workflow não declara sidecar_url"
grep -q 'inputs\.sidecar' "$WORKFLOW" \
  && falhou "workflow ainda referencia inputs.sidecar" \
  || passou "workflow não referencia inputs.sidecar"

# ── 10. O workflow manual NÃO pode rodar em produção nem solto ──────────────
# Ele ESCREVE no alvo (seeds, TOTP). O degrau não é texto no cabeçalho: o
# guardião recusa produção nos três hosts, amarra o banco ao Supabase e exige
# domínio do app ou allowlist; ele tem prova própria em
# tests/shell/guardiao-alvo-descartavel.test.sh (33 casos).
grep -q '^      descartavel:' "$WORKFLOW_E2E" \
  && passou "e2e-pos-deploy exige o input descartavel" \
  || falhou "e2e-pos-deploy sem input descartavel"
grep -q 'guardiao-alvo-descartavel.sh' "$WORKFLOW_E2E" \
  && passou "e2e-pos-deploy usa o guardião testável" \
  || falhou "e2e-pos-deploy não usa o guardião"
grep -q 'health-gate.sh' "$WORKFLOW_E2E" \
  && passou "e2e-pos-deploy usa o health gate testável" \
  || falhou "e2e-pos-deploy sem health gate testável"
if grep -n -- '--location' "$WORKFLOW_E2E" | grep -qvE '^[0-9]+: *#'; then
  falhou "e2e-pos-deploy usa --location (3xx pode desviar o alvo)"
else
  passou "e2e-pos-deploy não segue redirecionamento"
fi
if grep -n 'uses:' "$WORKFLOW_E2E" | grep -qvE '@[0-9a-f]{40}( |$)'; then
  falhou "e2e-pos-deploy tem action em tag móvel"
else
  passou "e2e-pos-deploy pina todas as actions por SHA"
fi
grep -q 'nunca de produção' "$WORKFLOW_E2E" \
  && passou "e2e-pos-deploy não sugere pegar valor de produção" \
  || falhou "e2e-pos-deploy ainda sugere valor de produção"

echo
if [ "$FALHAS" -eq 0 ]; then  echo "smoke-pos-deploy: $CASOS/$CASOS ok"
else
  echo "smoke-pos-deploy: $FALHAS de $CASOS falharam"
  exit 1
fi
