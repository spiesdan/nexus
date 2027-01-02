#!/usr/bin/env bash
# Prova do kit da zona Expedição em produção (spiesdan/nexus_expedicao).
#
#   bash tests/shell/kit-expedicao-zona.test.sh
#
# O que está sob prova:
#   1. Os arquivos do kit existem e dizem o que devem: overlay do
#      app/worker/scheduler (rede externa `nexus-expedicao_expedicao-bff`,
#      volume externo `nexus-expedicao_expedicao_ca` em /caddy-ca:ro,
#      NODE_EXTRA_CA_CERTS, extra_hosts zona.expedicao.invalid=198.41.0.10),
#      override do Caddy (rede externa `nexus-expedicao_expedicao-public-edge`,
#      bind do site, mantendo internal + alias do CRM) e o site
#      expedicao.billhigiene.tech -> ingress:8080.
#   2. O Caddyfile base continua GENÉRICO: sem domínio da Bill, com
#      `{$DOMAIN}` e o `import /etc/caddy/sites/*.caddyfile`.
#   3. `docker compose config` (quando o docker compose existe) aceita a
#      composição base + overlays e o resultado contém os mounts/redes/env/
#      extra_hosts esperados — e a base sozinha não contém nada da zona.
#   4. `dc` (em hostgator-setup-kit/_common.sh) só inclui os `-f` extras
#      quando o arquivo existe E o recurso externo (rede/volume) existe no
#      Docker: com a zona instalada entram os dois; sem a zona (rede/volume
#      ausentes) ou sem os arquivos o comando fica idêntico ao de antes.
#   5. `update.sh` de verdade (em repositório git descartável, docker/crontab
#      dublados) com a zona instalada passa os overlays no `up -d` e na
#      recriação do Caddy (`--force-recreate --no-deps caddy`) — o site não
#      some na atualização; sem a zona o `up -d` e o Caddy ficam sem overlay.
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT="$REPO_ROOT/hostgator-setup-kit"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <descrição> <comando de verificação...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}

has() { grep -q -- "$1" "$2"; }
hasnt() { ! grep -q -- "$1" "$2"; }

printf '── 1. arquivos do kit\n'
check "docker-compose.expedicao.yml existe" test -f "$REPO_ROOT/docker-compose.expedicao.yml"
check "docker-compose.expedicao-caddy.yml existe" test -f "$REPO_ROOT/docker-compose.expedicao-caddy.yml"
check "caddy-sites/expedicao.caddyfile existe" test -f "$REPO_ROOT/caddy-sites/expedicao.caddyfile"
check "runbook da zona existe" test -f "$REPO_ROOT/docs/runbooks/expedicao-zona-producao.md"

EXP_COMPOSE="$REPO_ROOT/docker-compose.expedicao.yml"
CADDY_COMPOSE="$REPO_ROOT/docker-compose.expedicao-caddy.yml"
SITE="$REPO_ROOT/caddy-sites/expedicao.caddyfile"
BASE_CADDY="$REPO_ROOT/Caddyfile"

check "overlay declara rede externa bff com name fixo" \
  bash -c 'grep -q "external: true" "$1" && grep -q "name: nexus-expedicao_expedicao-bff" "$1"' _ "$EXP_COMPOSE"
check "overlay declara volume externo ca com name fixo" \
  bash -c 'grep -q "name: nexus-expedicao_expedicao_ca" "$1"' _ "$EXP_COMPOSE"
check "overlay integra app, worker e scheduler" \
  bash -c 'grep -q "^  app:" "$1" && grep -q "^  worker:" "$1" && grep -q "^  scheduler:" "$1"' _ "$EXP_COMPOSE"
check "overlay monta a CA em /caddy-ca:ro" has "expedicao-ca:/caddy-ca:ro" "$EXP_COMPOSE"
check "overlay define NODE_EXTRA_CA_CERTS=/caddy-ca/root.crt" has "NODE_EXTRA_CA_CERTS: /caddy-ca/root.crt" "$EXP_COMPOSE"
check "overlay resolve zona.expedicao.invalid para 198.41.0.10" has 'zona.expedicao.invalid:198.41.0.10' "$EXP_COMPOSE"

check "override do Caddy declara rede externa public-edge com name fixo" \
  bash -c 'grep -q "external: true" "$1" && grep -q "name: nexus-expedicao_expedicao-public-edge" "$1"' _ "$CADDY_COMPOSE"
check "override do Caddy monta o site em /etc/caddy/sites/expedicao.caddyfile:ro" \
  has './caddy-sites/expedicao.caddyfile:/etc/caddy/sites/expedicao.caddyfile:ro' "$CADDY_COMPOSE"
check "override do Caddy preserva internal + alias crm.billhigiene.tech" \
  bash -c 'grep -q "internal:" "$1" && grep -q "crm.billhigiene.tech" "$1"' _ "$CADDY_COMPOSE"
check "site é só expedicao.billhigiene.tech -> ingress:8080" \
  bash -c 'grep -q "^expedicao.billhigiene.tech {" "$1" && grep -q "reverse_proxy ingress:8080" "$1"' _ "$SITE"
check "site não publica API/console/socket (sem outras rotas)" \
  bash -c '[ "$(grep -c "reverse_proxy" "$1")" -eq 1 ]' _ "$SITE"

printf '\n── 2. Caddyfile base intocado e genérico\n'
check "base mantém {\$DOMAIN} e o import de /etc/caddy/sites/*.caddyfile" \
  bash -c 'grep -q "{\$DOMAIN} {" "$1" && grep -q "import /etc/caddy/sites/\*.caddyfile" "$1"' _ "$BASE_CADDY"
check "base NÃO contém o domínio da zona" hasnt "expedicao.billhigiene.tech" "$BASE_CADDY"
check "base NÃO contém o ingress da zona" hasnt "ingress:8080" "$BASE_CADDY"

printf '\n── 3. docker compose config (base + overlays)\n'
if docker compose version >/dev/null 2>&1; then
  CFG="$WORK/compose"
  mkdir -p "$CFG/caddy-sites"
  cp "$REPO_ROOT/docker-compose.prod.yml" "$EXP_COMPOSE" "$CADDY_COMPOSE" "$BASE_CADDY" "$CFG/"
  cp "$SITE" "$CFG/caddy-sites/"
  cat > "$CFG/.env" <<'ENV'
ACME_EMAIL=a@example.com
DOMAIN=crm.example.com
FISCAL_SIDECAR_SECRET=x
INTERNAL_SECRET=x
NEXT_PUBLIC_SUPABASE_URL=https://example.com
SRH_TOKEN=x
SUPABASE_SERVICE_ROLE_KEY=x
WAHA_API_KEY_SHA512=x
WAHA_HMAC_SECRET=x
WAHA_WEBHOOK_BASE_URL=https://example.com
ENV
  (cd "$CFG" && docker compose -f docker-compose.prod.yml -f docker-compose.expedicao.yml \
     -f docker-compose.expedicao-caddy.yml config) > "$WORK/merged.yml" 2> "$WORK/merged.err"
  RC_MERGE=$?
  check "config base + overlays é válido" test "$RC_MERGE" -eq 0
  check "app, worker e scheduler recebem a CA em /caddy-ca (3x)" \
    test "$(grep -c 'target: /caddy-ca' "$WORK/merged.yml")" -eq 3
  check "os três recebem extra_hosts da zona (3x)" \
    test "$(grep -c 'zona.expedicao.invalid=198.41.0.10' "$WORK/merged.yml")" -eq 3
  check "os três recebem NODE_EXTRA_CA_CERTS (3x)" \
    test "$(grep -c 'NODE_EXTRA_CA_CERTS: /caddy-ca/root.crt' "$WORK/merged.yml")" -ge 3
  check "rede externa bff resolvida para o nome fixo" has "name: nexus-expedicao_expedicao-bff" "$WORK/merged.yml"
  check "volume externo ca resolvido para o nome fixo" has "name: nexus-expedicao_expedicao_ca" "$WORK/merged.yml"
  check "rede externa public-edge resolvida para o nome fixo" has "name: nexus-expedicao_expedicao-public-edge" "$WORK/merged.yml"
  check "Caddy monta /etc/caddy/sites/expedicao.caddyfile" has 'target: /etc/caddy/sites/expedicao.caddyfile' "$WORK/merged.yml"
  check "Caddy preserva o alias crm.billhigiene.tech" has 'crm.billhigiene.tech' "$WORK/merged.yml"

  (cd "$CFG" && docker compose -f docker-compose.prod.yml config) > "$WORK/base.yml" 2> "$WORK/base.err"
  RC_BASE=$?
  check "config só da base é válido" test "$RC_BASE" -eq 0
  check "base sozinha NÃO tem a zona" bash -c '! grep -q "expedicao\|zona.expedicao.invalid" "$1"' _ "$WORK/base.yml"
else
  printf '  ⚠ docker compose não disponível — validação de compose config pulada\n'
fi

printf '\n── 4. dc/dc_files: overlay só com arquivo + recurso externo\n'
PROJ="$WORK/proj"
mkdir -p "$PROJ/hostgator-setup-kit" "$PROJ/caddy-sites"
cp "$KIT/_common.sh" "$KIT/update.sh" "$PROJ/hostgator-setup-kit/"
cp "$EXP_COMPOSE" "$CADDY_COMPOSE" "$PROJ/"
cp "$SITE" "$PROJ/caddy-sites/"
printf 'services:\n  app:\n    image: ${APP_IMAGE:-x}\n' > "$PROJ/docker-compose.prod.yml"
# O namespace das imagens vem da FONTE (_common.sh, IMG_NS) — o namespace
# não pode ser escrito à mão aqui (guarda em
# tests/unit/namespace-das-imagens.test.ts).
NS="$(sed -n 's/^IMG_NS="\(.*\)"$/\1/p' "$KIT/_common.sh" | head -1)"
export NS
cat > "$PROJ/.env" <<ENV
APP_IMAGE=${NS}/nexus:latest
APP_PULL_POLICY=always
SUPABASE_DB_URL=postgresql://x/y
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br
INTERNAL_SECRET=segredo
ENV
chmod 600 "$PROJ/.env"
printf '.env\n' > "$PROJ/.gitignore"
cat > "$PROJ/hostgator-setup-kit/backup.sh" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB

mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case " $* " in
  *" network inspect nexus-expedicao_expedicao-bff "*) [ "${EXP_NET_BFF:-0}" = "1" ] || exit 1 ;;
  *" volume inspect nexus-expedicao_expedicao_ca "*) [ "${EXP_VOL_CA:-0}" = "1" ] || exit 1 ;;
  *" network inspect nexus-expedicao_expedicao-public-edge "*) [ "${EXP_NET_EDGE:-0}" = "1" ] || exit 1 ;;
  *" exec "*)
    printf 'healthy\n{"data":{"status":"healthy","version":"0.1.0","checks":{"supabase":{"status":"ok","latency_ms":268},"redis":{"status":"ok","latency_ms":4},"waha":{"status":"ok","latency_ms":6}}}}\n' ;;
  *" image inspect "*) printf '%s/nexus@sha256:cafe\n' "$NS" ;;
  *" buildx imagetools inspect "*) printf 'Digest: sha256:cafe\n' ;;
  *" images "*) printf 'sha256:deadbeef\n' ;;
esac
exit 0
STUB
cat > "$WORK/bin/crontab" <<'STUB'
#!/usr/bin/env bash
[ "${1:-}" = "-l" ] && { [ -f "$FAKE_CRONTAB" ] && cat "$FAKE_CRONTAB"; exit 0; }
[ "${1:-}" = "-" ] && { cat > "$FAKE_CRONTAB"; exit 0; }
exit 0
STUB
printf '#!/usr/bin/env bash\nexit 0\n' > "$WORK/bin/flock"
chmod +x "$WORK/bin/docker" "$WORK/bin/crontab" "$WORK/bin/flock"
export PATH="$WORK/bin:$PATH"
export DOCKER_LOG="$WORK/docker.log" FAKE_CRONTAB="$WORK/crontab.txt"
: > "$DOCKER_LOG"

run_dc() {  # roda `dc "$@"` no diretório do fixture, com o log do dublê limpo
  : > "$DOCKER_LOG"
  ( cd "$PROJ" && source "$PROJ/hostgator-setup-kit/_common.sh" && dc "$@" ) >/dev/null 2>&1
  cat "$DOCKER_LOG"
}
run_dc_files() {
  ( cd "$PROJ" && source "$PROJ/hostgator-setup-kit/_common.sh" && dc_files ) 2>/dev/null
}

out="$(EXP_NET_BFF=1 EXP_VOL_CA=1 EXP_NET_EDGE=1 run_dc up -d)"
check "com a zona instalada, up -d leva os dois overlays" \
  has 'compose -f docker-compose.prod.yml -f docker-compose.expedicao.yml -f docker-compose.expedicao-caddy.yml up -d' "$DOCKER_LOG"
check "dc_files anuncia os dois overlays" \
  test "$(EXP_NET_BFF=1 EXP_VOL_CA=1 EXP_NET_EDGE=1 run_dc_files)" = \
    "-f docker-compose.prod.yml -f docker-compose.expedicao.yml -f docker-compose.expedicao-caddy.yml"

out="$(EXP_NET_BFF=0 EXP_VOL_CA=0 EXP_NET_EDGE=0 run_dc up -d)"
check "sem a zona instalada, up -d fica idêntico ao antigo" \
  has 'compose -f docker-compose.prod.yml up -d' "$DOCKER_LOG"
check "sem a zona instalada, nenhum overlay no comando" hasnt 'expedicao.yml' "$DOCKER_LOG"
check "sem a zona, dc_files fica idêntico ao antigo" \
  test "$(EXP_NET_BFF=0 EXP_VOL_CA=0 EXP_NET_EDGE=0 run_dc_files)" = "-f docker-compose.prod.yml"

out="$(EXP_NET_BFF=1 EXP_VOL_CA=1 EXP_NET_EDGE=0 run_dc up -d)"
check "sem a rede public-edge, só o overlay do app/worker/scheduler entra" \
  bash -c 'grep -q -- "-f docker-compose.expedicao.yml up -d" "$1" && ! grep -q "expedicao-caddy.yml" "$1"' _ "$DOCKER_LOG"

out="$(EXP_NET_BFF=1 EXP_VOL_CA=0 EXP_NET_EDGE=1 run_dc up -d)"
check "sem o volume da CA, o overlay do app/worker/scheduler fica de fora" \
  hasnt 'docker-compose.expedicao.yml' "$DOCKER_LOG"
check "mas o do Caddy entra (rede public-edge presente)" \
  has 'compose -f docker-compose.prod.yml -f docker-compose.expedicao-caddy.yml up -d' "$DOCKER_LOG"

out="$(EXP_NET_BFF=1 EXP_VOL_CA=1 EXP_NET_EDGE=1 run_dc up -d --force-recreate --no-deps caddy)"
check "recriação do Caddy com a zona leva o override do site" \
  has 'compose -f docker-compose.prod.yml -f docker-compose.expedicao.yml -f docker-compose.expedicao-caddy.yml up -d --force-recreate --no-deps caddy' "$DOCKER_LOG"

mv "$PROJ/docker-compose.expedicao.yml" "$PROJ/docker-compose.expedicao.yml.off"
mv "$PROJ/docker-compose.expedicao-caddy.yml" "$PROJ/docker-compose.expedicao-caddy.yml.off"
out="$(EXP_NET_BFF=1 EXP_VOL_CA=1 EXP_NET_EDGE=1 run_dc up -d)"
check "sem os arquivos do overlay, nada é incluído mesmo com redes presentes" \
  bash -c 'grep -q "compose -f docker-compose.prod.yml up -d" "$1" && ! grep -q "expedicao.yml" "$1"' _ "$DOCKER_LOG"
mv "$PROJ/docker-compose.expedicao.yml.off" "$PROJ/docker-compose.expedicao.yml"
mv "$PROJ/docker-compose.expedicao-caddy.yml.off" "$PROJ/docker-compose.expedicao-caddy.yml"

printf '\n── 5. update.sh de verdade: up e Caddy mantêm o site\n'
(
  cd "$PROJ" || exit 1
  git init --quiet
  git config user.email t@t.t; git config user.name t
  git add -A
  git commit --quiet -m "v0.9.0"
  git tag v0.9.0
  echo topo > topo.txt
  git add -A
  git commit --quiet -m "v1.1.0"
  git tag v1.1.0
  git checkout --quiet v0.9.0
)

RC=0
: > "$DOCKER_LOG"
(cd "$PROJ" && EXP_NET_BFF=1 EXP_VOL_CA=1 EXP_NET_EDGE=1 bash hostgator-setup-kit/update.sh --to v1.1.0) > "$WORK/update-com-zona.out" 2>&1 || RC=$?
check "update com a zona termina 0" test "$RC" -eq 0
check "up -d do update leva os dois overlays" \
  has 'compose -f docker-compose.prod.yml -f docker-compose.expedicao.yml -f docker-compose.expedicao-caddy.yml up -d' "$DOCKER_LOG"
check "recriação do Caddy do update leva o override do site" \
  has 'compose -f docker-compose.prod.yml -f docker-compose.expedicao.yml -f docker-compose.expedicao-caddy.yml up -d --force-recreate --no-deps caddy' "$DOCKER_LOG"

(cd "$PROJ" && git checkout --quiet v0.9.0)
RC=0
: > "$DOCKER_LOG"
(cd "$PROJ" && EXP_NET_BFF=0 EXP_VOL_CA=0 EXP_NET_EDGE=0 bash hostgator-setup-kit/update.sh --to v1.1.0 --force) > "$WORK/update-sem-zona.out" 2>&1 || RC=$?
check "update sem a zona termina 0" test "$RC" -eq 0
check "up -d do update sem a zona fica só com o compose base" \
  has 'compose -f docker-compose.prod.yml up -d' "$DOCKER_LOG"
check "recriação do Caddy sem a zona fica só com o compose base" \
  has 'compose -f docker-compose.prod.yml up -d --force-recreate --no-deps caddy' "$DOCKER_LOG"
check "e nenhum overlay aparece no log do update sem a zona" hasnt 'docker-compose.expedicao' "$DOCKER_LOG"

printf '\n'
if [ "$FAILS" -eq 0 ]; then
  echo "OK — o kit da zona Expedição está coberto (arquivos, compose config, update.sh)."
  exit 0
fi
printf 'FALHOU — %d asserção(ões)\n' "$FAILS"
exit 1
