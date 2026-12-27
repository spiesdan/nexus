#!/usr/bin/env bash
# Coleta evidência somente-leitura do staging G2 integrado em EVIDENCE_DIR.
# Nunca imprime valores de segredos; falha se algum valor de .env.staging* vazar.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
EVIDENCE_DIR="${1:?uso: $0 <diretorio-de-evidencia>}"
ZONA_WORKTREE="${ZONA_WORKTREE:-/Users/bill/OpenBot/Shared/nexus-expedicao/work-g1/nexus-expedicao}"
ENV_COMPOSE="$HERE/.env.staging"
ENV_APP="$HERE/.env.staging.app"
DC=(docker compose --env-file "$ENV_COMPOSE" -f "$HERE/docker-compose.yml")

mkdir -p "$EVIDENCE_DIR"

# 1) compose config sem interpolação (valores ficam como ${VAR}; caminho relativo)
"${DC[@]}" config --no-interpolate > "$EVIDENCE_DIR/compose-config-mascarado.yml"
python3 - "$EVIDENCE_DIR/compose-config-mascarado.yml" "$REPO_ROOT" <<'PY'
import sys, pathlib
p = pathlib.Path(sys.argv[1]); root = sys.argv[2]
s = p.read_text()
s = s.replace(root + "/", "").replace(root, ".")
p.write_text(s)
PY
# varredura: nenhum valor dos arquivos de ambiente pode aparecer na evidência
python3 - "$EVIDENCE_DIR/compose-config-mascarado.yml" "$ENV_COMPOSE" "$ENV_APP" <<'PY'
import re, sys, pathlib
target = pathlib.Path(sys.argv[1]).read_text()
segredo = re.compile(r"(SECRET|KEY|TOKEN|PASSWORD|PEPPER|AES|HMAC|JWT|CRED)", re.I)
for envpath in sys.argv[2:]:
    for line in pathlib.Path(envpath).read_text().splitlines():
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        val = val.strip()
        if not segredo.search(key):
            continue
        # valores curtos/booleanos não são segredo; o que importa é que
        # nenhum segredo sintético (>=16 chars) saia do .env para a evidência
        if len(val) >= 16 and val in target:
            raise SystemExit(f"VAZOU valor de {key} na config mascarada")
print("config mascarada: nenhum valor de .env.staging* presente")
PY

# 2) containers/serviços/portas/redes
{
  echo "data_utc=$(date -u +%FT%TZ)"
  echo "== docker ps (staging G2 + base zona) =="
  docker ps --format '{{.Names}}\t{{.Status}}\t{{.Image}}\t{{.Ports}}\t{{.Networks}}' \
    | grep -E '^nexus-staging-g2-|^nexus-expedicao-staging-' | sort
  echo "== compose ps (projeto nexus-staging-g2) =="
  "${DC[@]}" ps --format 'table {{.Name}}\t{{.Status}}\t{{.Ports}}' 2>&1 || true
} > "$EVIDENCE_DIR/docker-ps.txt"

# 3) prova de que toda porta publicada do staging é loopback
python3 - "$EVIDENCE_DIR/portas-loopback.txt" <<'PY'
import json, subprocess, sys
names = subprocess.check_output(["docker", "ps", "--format", "{{.Names}}"]).decode().split()
rows = []
all_loopback = True
for n in names:
    if not (n.startswith("nexus-staging-g2-") or n.startswith("nexus-expedicao-staging-")):
        continue
    d = json.loads(subprocess.check_output(["docker", "inspect", n]))[0]
    bindings = (d.get("HostConfig") or {}).get("PortBindings") or {}
    for cport, hosts in bindings.items():
        for h in hosts or []:
            hip = h.get("HostIp", "")
            hp = h.get("HostPort", "")
            ok = hip == "127.0.0.1"
            all_loopback = all_loopback and ok
            rows.append(f"{n} {hip}:{hp}->{cport} loopback={'yes' if ok else 'NO'}")
out = ["data_utc=" + subprocess.check_output(["date", "-u", "+%FT%TZ"]).decode().strip()]
out += rows or ["(nenhuma porta publicada)"]
out.append("ALL_LOOPBACK=" + ("yes" if all_loopback else "no"))
open(sys.argv[1], "w").write("\n".join(out) + "\n")
print("\n".join(out))
if not all_loopback:
    raise SystemExit("porta publicada fora de 127.0.0.1")
PY

# 4) redes: internal sem gateway + edge fechada pelo firewall da zona
{
  echo "data_utc=$(date -u +%FT%TZ)"
  for net in nexus-expedicao-staging_internal nexus-expedicao-staging_edge nexus-staging-g2_g2-ssrf; do
    echo "== $net =="
    docker network inspect "$net" --format 'internal={{.Internal}} subnet={{range .IPAM.Config}}{{.Subnet}} {{end}} gateway={{range .IPAM.Config}}{{.Gateway}} {{end}} containers={{len .Containers}}' 2>&1 || true
  done
  echo "== membros das redes =="
  for c in $(docker ps --format '{{.Names}}' | grep -E '^nexus-staging-g2-|^nexus-expedicao-staging-' | sort); do
    echo "$c: $(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$c")"
  done
} > "$EVIDENCE_DIR/redes.txt"

# 5) egresso: firewall da zona + testes negativos
{
  echo "data_utc=$(date -u +%FT%TZ)"
  echo "== DOCKER-USER (zona) =="
  if [ -x "$ZONA_WORKTREE/scripts/egress-lockdown.sh" ]; then
    "$ZONA_WORKTREE/scripts/egress-lockdown.sh" status 2>&1 | tail -14 || true
  else
    echo "ZONA_WORKTREE sem scripts/egress-lockdown.sh"
  fi
  echo "== app -> internet (deve falhar) =="
  "${DC[@]}" exec -T app node -e "fetch('https://example.com',{signal:AbortSignal.timeout(4000)}).then(r=>console.log('code='+r.status)).catch(e=>console.log('EGRESS_BLOQUEADO '+String(e.cause?.code||e.name)))" 2>&1 || true
  echo "== ingress (edge) -> internet (deve falhar) =="
  "${DC[@]}" exec -T g2-ingress sh -c 'wget -T 3 -q -O - http://example.com >/dev/null 2>&1; echo rc=$?' 2>&1 || true
  "${DC[@]}" exec -T g2-ingress sh -c 'wget -T 3 -q -O - https://api.fleetbase.io >/dev/null 2>&1; echo rc=$?' 2>&1 || true
  echo "== zona DNS fleetbase (deve falhar) =="
  docker exec nexus-expedicao-staging-application-1 sh -c 'getent hosts api.fleetbase.io || echo SEM_DNS_FLEETBASE' 2>&1 || true
} > "$EVIDENCE_DIR/egress.txt"

# 6) exchange SSO fora do ingress e só na rede interna
{
  echo "data_utc=$(date -u +%FT%TZ)"
  echo "== host -> ingress :8089 /api/internal/expedicao/sso/exchange (deve ser 404) =="
  for m in GET POST; do
    code=$(/usr/bin/curl -s -o /dev/null -w '%{http_code}' -X "$m" "http://127.0.0.1:8089/api/internal/expedicao/sso/exchange" || true)
    echo "$m -> $code"
  done
  echo "== host -> :8081 (listener interno não publicado; deve falhar) =="
  /usr/bin/curl -sS -o /dev/null -w 'code=%{http_code}' --max-time 2 "http://127.0.0.1:8081/api/internal/expedicao/sso/exchange" 2>&1 || true
  echo
  EXCHANGE_PORT="${G2_EXCHANGE_LOOPBACK_PORT:-}"
  if [ -z "$EXCHANGE_PORT" ]; then
    EXCHANGE_PORT="$(grep '^G2_EXCHANGE_LOOPBACK_PORT=' "$ENV_COMPOSE" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
  fi
  EXCHANGE_PORT="${EXCHANGE_PORT:-18081}"
  echo "== host -> 127.0.0.1:$EXCHANGE_PORT (loopback dedicado b3): exchange sem segredo = 401; outro path = 404 =="
  code=$(/usr/bin/curl -s -o /dev/null -w '%{http_code}' --max-time 6 -X POST -H 'content-type: application/json' -d '{}' "http://127.0.0.1:${EXCHANGE_PORT}/api/internal/expedicao/sso/exchange" || true)
  echo "POST exchange -> $code"
  code=$(/usr/bin/curl -s -o /dev/null -w '%{http_code}' --max-time 6 "http://127.0.0.1:${EXCHANGE_PORT}/api/v1/health" || true)
  echo "GET outro path -> $code"
  echo "== interno (app -> g2-ingress:8081) -> exchange existe (sem segredo = 401) =="
  "${DC[@]}" exec -T app node -e "fetch('http://g2-ingress:8081/api/internal/expedicao/sso/exchange',{method:'POST',headers:{'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(8000)}).then(async r=>console.log('http_code='+r.status+' body='+(await r.text()).slice(0,120))).catch(e=>console.log('FALHA '+String(e.cause?.code||e.name)))" 2>&1 || true
} > "$EVIDENCE_DIR/exchange-isolamento.txt"

# 6b) saúde do app, BFF sem sessão e caminho TLS app->zona.g2.invalid
{
  echo "data_utc=$(date -u +%FT%TZ)"
  echo "== GET /api/v1/health via ingress :8089 =="
  TMP_HEALTH="$(mktemp "${TMPDIR:-/tmp}/g2-health.XXXXXX")"
  code=$(/usr/bin/curl -s -o "$TMP_HEALTH" -w '%{http_code}' --max-time 10 "http://127.0.0.1:8089/api/v1/health" || true)
  echo "http_code=$code"
  python3 - "$TMP_HEALTH" <<'PY' || true
import json, sys
try:
    d = json.load(open(sys.argv[1]))
    print("status=", d.get("status") or d.get("data", {}).get("status"))
    checks = d.get("checks") or d.get("data", {}).get("checks") or {}
    if isinstance(checks, dict):
        for k in sorted(checks):
            v = checks[k]
            print(f"check[{k}]=", v.get("status") if isinstance(v, dict) else v)
except Exception as e:
    print("health_body_nao_json")
PY
  rm -f "$TMP_HEALTH"
  echo "== GET /api/v1/expedicao-bff/session sem sessao (deve ser 401) =="
  code=$(/usr/bin/curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:8089/api/v1/expedicao-bff/session" || true)
  echo "http_code=$code"
  echo "== app -> https://zona.g2.invalid/source.json (DNS fixado + CA local Caddy) =="
  "${DC[@]}" exec -T app node -e "fetch('https://zona.g2.invalid/source.json',{signal:AbortSignal.timeout(8000)}).then(async r=>console.log('http_code='+r.status+' bytes='+((await r.text()).length))).catch(e=>console.log('FALHA '+String(e.cause?.code||e.name)))" 2>&1 || true
  echo "== Supabase Realtime via Kong (loopback :54421, chave sintetica do .env) =="
  ANON_KEY="$(grep '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' "$ENV_APP" | cut -d= -f2-)"
  RT_TMP="$(mktemp "${TMPDIR:-/tmp}/g2-rt.XXXXXX")"
  rt_code=$(/usr/bin/curl -s -o "$RT_TMP" -w '%{http_code}' --max-time 10 -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" "http://127.0.0.1:54421/realtime/v1/api/ping" || true)
  echo "http_code=$rt_code body=$(head -c 120 "$RT_TMP" 2>/dev/null)"
  rm -f "$RT_TMP"
} > "$EVIDENCE_DIR/saude-bff-zona.txt"

# 6c) banco de staging: schema aplicado e bucket privado (sem dados reais)
{
  echo "data_utc=$(date -u +%FT%TZ)"
  echo "== tabelas em public =="
  "${DC[@]}" exec -T g2-db psql -U supabase_admin -d postgres -Atc "select count(*) from information_schema.tables where table_schema='public';" 2>&1 || true
  echo "== tabelas-chave =="
  "${DC[@]}" exec -T g2-db psql -U supabase_admin -d postgres -Atc "select to_regclass('public.organizations'), to_regclass('public.expedicao_conexoes'), to_regclass('public.expedicao_bff_arquivos'), to_regclass('public.expedicao_bff_tokens_fleetbase'), to_regclass('public.expedicao_sso_sessoes'), to_regclass('public.expedicao_sso_replay');" 2>&1 || true
  echo "== bucket expedicao-provas (id|public) =="
  "${DC[@]}" exec -T g2-db psql -U supabase_admin -d postgres -Atc "select id||'|'||public from storage.buckets where id='expedicao-provas';" 2>&1 || true
  echo "== extensoes =="
  "${DC[@]}" exec -T g2-db psql -U supabase_admin -d postgres -Atc "select extname from pg_extension order by 1;" 2>&1 || true
} > "$EVIDENCE_DIR/banco.txt"

# 6d) decisão CTO (opção A): origem BFF->zona em subnet isolada considerada pública
{
  echo "data_utc=$(date -u +%FT%TZ)"
  echo "== rede g2-ssrf: internal, subnet pública e membros =="
  docker network inspect nexus-staging-g2_g2-ssrf --format 'internal={{.Internal}} subnet={{range .IPAM.Config}}{{.Subnet}}{{end}} gateway_ipam={{range .IPAM.Config}}{{.Gateway}}{{end}} containers={{range .Containers}}{{.Name}}={{.IPv4Address}} {{end}}' 2>&1 || true
  echo "== rotas dentro do app (sem default route) =="
  "${DC[@]}" exec -T app sh -c 'ip route 2>/dev/null || cat /proc/net/route' 2>&1 || true
  echo "== rotas dentro do g2-zona-tls (sem default route) =="
  "${DC[@]}" exec -T g2-zona-tls sh -c 'ip route 2>/dev/null || cat /proc/net/route' 2>&1 || true
  echo "== app resolve zona.g2.invalid =="
  "${DC[@]}" exec -T app node -e "require('dns').lookup('zona.g2.invalid',(e,a)=>console.log(e?String(e):a))" 2>&1 || true
  echo "== origem padrao configurada (EXPEDICAO_ZONA_ORIGEM_PADRAO) =="
  grep '^EXPEDICAO_ZONA_ORIGEM_PADRAO=' "$ENV_APP" | cut -d= -f2- || true
  echo "== expedicao_conexoes: total de linhas (seed P3; 0 = ainda sem seed) =="
  "${DC[@]}" exec -T g2-db psql -U supabase_admin -d postgres -Atc "select count(*) from public.expedicao_conexoes;" 2>&1 || true
  echo "== porta 443 do g2-zona-tls sem publicacao no host =="
  docker ps --filter name=nexus-staging-g2-g2-zona-tls --format '{{.Names}} ports={{.Ports}}' 2>&1 || true
  echo "== CA de staging confiada pelo app (NODE_EXTRA_CA_CERTS + volume read-only) =="
  APP_ID="$("${DC[@]}" ps -q app 2>/dev/null | head -1)"
  if [ -n "$APP_ID" ]; then
    docker inspect "$APP_ID" --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^NODE_EXTRA_CA_CERTS=' || true
    docker inspect "$APP_ID" --format '{{range .Mounts}}{{if eq .Destination "/caddy-ca"}}mount={{.Destination}} rw={{.RW}}{{end}}{{end}}' 2>&1 || true
    "${DC[@]}" exec -T app ls -l /caddy-ca/root.crt 2>&1 || true
  fi
  echo "== app -> https://zona.g2.invalid/source.json (deve ser 200) =="
  "${DC[@]}" exec -T app node -e "fetch('https://zona.g2.invalid/source.json',{signal:AbortSignal.timeout(8000)}).then(async r=>console.log('http_code='+r.status+' bytes='+((await r.text()).length))).catch(e=>console.log('FALHA '+String(e.cause?.code||e.name)))" 2>&1 || true
  echo "== app -> internet (deve falhar) =="
  "${DC[@]}" exec -T app node -e "fetch('https://example.com',{signal:AbortSignal.timeout(5000)}).then(r=>console.log('INESPERADO code='+r.status)).catch(e=>console.log('EGRESS_BLOQUEADO '+String(e.cause?.code||e.name)))" 2>&1 || true
  echo "== g2-zona-tls -> internet (deve falhar) =="
  "${DC[@]}" exec -T g2-zona-tls sh -c 'wget -T 4 -q -O /dev/null https://example.com >/dev/null 2>&1; echo rc=$?' 2>&1 || true
  echo "== zona AGPL: unica porta publicada (ingress loopback :8088) =="
  docker ps --filter name=nexus-expedicao-staging --format '{{.Names}} ports={{.Ports}}' 2>&1 || true
} > "$EVIDENCE_DIR/cto-origem-bff-zona.txt"

# 7) URLs sintéticas
cat > "$EVIDENCE_DIR/urls-sinteticas.txt" <<'EOF'
G2_URL_BFF=http://127.0.0.1:8089
G2_URL_PUBLICO=http://127.0.0.1:8089
G2_URL_ZONA=http://127.0.0.1:8089
G2_ORIGEM_BFF=http://127.0.0.1:8089
NEXT_PUBLIC_SUPABASE_URL(http host loopback)=http://127.0.0.1:54421
NEXT_PUBLIC_SUPABASE_URL(interno)=http://g2-kong:8000
ZONA_AGPL_SOURCE_LEGAL=http://127.0.0.1:8088
dominios_sinteticos=*.invalid (zona.g2.invalid, nexus-gate.g2.invalid, g2-waha.invalid)
EOF

echo "coleta ok em $EVIDENCE_DIR"
