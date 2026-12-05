#!/usr/bin/env bash
# Prova os GUARDAS da varredura diária do CNEFE — sem Docker de verdade.
#
#   bash tests/shell/cnefe-varredura.test.sh
#
# O que este arquivo prende: o cron não pode varrer todas as orgs por
# acidente, não pode competir com uma rodada anterior, não pode rodar sem
# índice/runner/compose, e DRY_RUN não pode chamar Docker. O `docker` é um
# dublê que DENUNCIA se for chamado no modo de ensaio.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$RAIZ/scripts/cnefe-varredura-diaria.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() { # check <descrição> <comando...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}
contem() { grep -q -F -- "$1" <<<"$2"; }
nao_contem() { ! grep -q -F -- "$1" <<<"$2"; }

mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<STUB
#!/usr/bin/env bash
echo "\$*" >> "$WORK/docker.log"
exit 0
STUB
chmod +x "$WORK/bin/docker"
docker_chamado() { [ -s "$WORK/docker.log" ]; }
limpar_docker() { rm -f "$WORK/docker.log"; }

# ── Fixtures ───────────────────────────────────────────────────────────────
# instalar <dir> [com_indice=1] [com_runner=1]
instalar() {
  local dir="$1" indice="${2:-1}" runner="${3:-1}"
  mkdir -p "$dir/cnefe"
  : > "$dir/docker-compose.prod.yml"
  : > "$dir/docker-compose.traefik.yml"
  : > "$dir/.env"
  if [ "$runner" = "1" ]; then : > "$dir/cnefe/cnefe-destinos.mjs"; fi
  if [ "$indice" = "1" ]; then gzip -c </dev/null > "$dir/cnefe/cnefe-sc.jsonl.gz"; fi
}

rodar() { # rodar <dir> [env...]
  local dir="$1"; shift
  ( cd "$dir" && env PATH="$WORK/bin:$PATH" INSTALACAO_DIR="$dir" CNEFE_DIR="$dir/cnefe" "$@" \
      bash "$SCRIPT" 2>&1 )
}

# ── 0. sintaxe ─────────────────────────────────────────────────────────────
check "o script passa em 'bash -n'" bash -n "$SCRIPT"

# ── 1. falta compose/.env → exit 2 ─────────────────────────────────────────
D="$WORK/sem-compose"; instalar "$D"
rm -f "$D/docker-compose.prod.yml"
SAIDA="$(rodar "$D" CNEFE_TODAS=1)"; RC=$?
check "sem docker-compose.prod.yml sai 2" [ "$RC" -eq 2 ]
check "a mensagem nomeia o arquivo que falta" contem "docker-compose.prod.yml" "$SAIDA"

# ── 2. falta runner → exit 2 ───────────────────────────────────────────────
D="$WORK/sem-runner"; instalar "$D" 1 0
SAIDA="$(rodar "$D" CNEFE_TODAS=1)"; RC=$?
check "sem o runner .mjs sai 2" [ "$RC" -eq 2 ]
check "a mensagem nomeia o runner" contem "runner ausente" "$SAIDA"

# ── 3. sem índice → exit 0 e nada executado ────────────────────────────────
D="$WORK/sem-indice"; instalar "$D" 0 1; limpar_docker
SAIDA="$(rodar "$D" CNEFE_TODAS=1)"; RC=$?
check "sem índice sai 0" [ "$RC" -eq 0 ]
check "sem índice avisa que não há operação regional" contem "sem índice" "$SAIDA"
check "sem índice NÃO chama docker" [ ! -s "$WORK/docker.log" ]

# ── 4. checksum divergente → exit 1 e nada executado ───────────────────────
D="$WORK/checksum"; instalar "$D"; limpar_docker
printf '%s  cnefe-sc.jsonl.gz\n' "0000000000000000000000000000000000000000000000000000000000000000" > "$D/cnefe/SHA256SUMS"
SAIDA="$(rodar "$D" CNEFE_ORG=00000000-0000-4000-8000-000000000001)"; RC=$?
check "SHA256SUMS divergente sai 1" [ "$RC" -eq 1 ]
check "checksum divergente avisa e aborta" contem "checksum" "$SAIDA"
check "checksum divergente NÃO chama docker" [ ! -s "$WORK/docker.log" ]

# ── 5. CNEFE_ORG vazio sem CNEFE_TODAS → exit 0 com escolha consciente ─────
D="$WORK/sem-org"; instalar "$D"; limpar_docker
SAIDA="$(rodar "$D")"; RC=$?
check "sem org e sem opt-in sai 0" [ "$RC" -eq 0 ]
check "a mensagem exige CNEFE_ORG ou CNEFE_TODAS=1" contem "CNEFE_ORG" "$SAIDA"
check "sem org NÃO chama docker" [ ! -s "$WORK/docker.log" ]

# ── 6. DRY_RUN com --todas imprime e NÃO chama docker ──────────────────────
D="$WORK/dry-todas"; instalar "$D"; limpar_docker
SAIDA="$(rodar "$D" CNEFE_TODAS=1 DRY_RUN=1)"; RC=$?
check "DRY_RUN com CNEFE_TODAS=1 sai 0" [ "$RC" -eq 0 ]
check "DRY_RUN imprime --todas" contem "--todas" "$SAIDA"
check "caddy padrão NÃO usa o compose do traefik" nao_contem "docker-compose.traefik.yml" "$SAIDA"
check "DRY_RUN NÃO chama docker" [ ! -s "$WORK/docker.log" ]

# ── 7. CNEFE_ORG gera --org e não --todas ──────────────────────────────────
D="$WORK/org"; instalar "$D"; limpar_docker
ORG="11111111-1111-4111-8111-111111111111"
SAIDA="$(rodar "$D" CNEFE_ORG="$ORG" DRY_RUN=1)"; RC=$?
check "DRY_RUN com org sai 0" [ "$RC" -eq 0 ]
check "DRY_RUN usa --org <uuid>" contem "--org $ORG" "$SAIDA"
check "DRY_RUN com org NÃO usa --todas" nao_contem "--todas" "$SAIDA"
check "DRY_RUN com org NÃO chama docker" [ ! -s "$WORK/docker.log" ]

# ── 7.1 caddy sem o arquivo do traefik funciona ────────────────────────────
D="$WORK/caddy-sem-traefik"; instalar "$D"; rm -f "$D/docker-compose.traefik.yml"
SAIDA="$(rodar "$D" CNEFE_TODAS=1 DRY_RUN=1)"; RC=$?
check "caddy sem docker-compose.traefik.yml sai 0" [ "$RC" -eq 0 ]
check "caddy não exige o compose do traefik" nao_contem "docker-compose.traefik.yml" "$SAIDA"

# ── 7.2 traefik com o arquivo usa os dois ──────────────────────────────────
D="$WORK/traefik"; instalar "$D"
printf 'REVERSE_PROXY=traefik\n' >> "$D/.env"
SAIDA="$(rodar "$D" CNEFE_TODAS=1 DRY_RUN=1)"; RC=$?
check "traefik sai 0" [ "$RC" -eq 0 ]
check "traefik usa prod e traefik" contem "docker-compose.traefik.yml" "$SAIDA"

# ── 7.3 traefik sem o arquivo → exit 2 ─────────────────────────────────────
D="$WORK/traefik-sem-arquivo"; instalar "$D"; rm -f "$D/docker-compose.traefik.yml"
printf 'REVERSE_PROXY=traefik\n' >> "$D/.env"
SAIDA="$(rodar "$D" CNEFE_TODAS=1 DRY_RUN=1)"; RC=$?
check "traefik sem o arquivo sai 2" [ "$RC" -eq 2 ]
check "a mensagem nomeia o compose do traefik" contem "docker-compose.traefik.yml" "$SAIDA"

# ── 7.4 .env com aspas e espaço em volta do '=' ────────────────────────────
D="$WORK/proxy-aspas"; instalar "$D"
printf 'REVERSE_PROXY = "traefik"\n' >> "$D/.env"
SAIDA="$(rodar "$D" CNEFE_TODAS=1 DRY_RUN=1)"; RC=$?
check "REVERSE_PROXY com aspas/espaço é lido" [ "$RC" -eq 0 ]
check "aspas não impedem o modo traefik" contem "docker-compose.traefik.yml" "$SAIDA"

# ── 8. execução chama docker uma vez e remove o lock ───────────────────────
D="$WORK/executa"; instalar "$D"; limpar_docker
SAIDA="$(rodar "$D" CNEFE_TODAS=1)"; RC=$?
check "execução sai 0 com docker dublê" [ "$RC" -eq 0 ]
check "execução chama docker" docker_chamado
check "execução usa run --rm --no-deps" contem "run --rm --no-deps" "$(cat "$WORK/docker.log" 2>/dev/null)"
check "o lock é removido ao fim" [ ! -d "$D/cnefe/.cnefe-varredura.lock" ]

# ── 9. lock existente → exit 0 e não compete ───────────────────────────────
D="$WORK/lock"; instalar "$D"; limpar_docker
mkdir "$D/cnefe/.cnefe-varredura.lock"
SAIDA="$(rodar "$D" CNEFE_TODAS=1)"; RC=$?
check "com lock existente sai 0" [ "$RC" -eq 0 ]
check "com lock existente avisa" contem "em andamento" "$SAIDA"
check "com lock existente NÃO chama docker" [ ! -s "$WORK/docker.log" ]

# ── 10. checksum válido deixa passar ───────────────────────────────────────
D="$WORK/checksum-ok"; instalar "$D"
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$D/cnefe" && sha256sum cnefe-destinos.mjs cnefe-sc.jsonl.gz > SHA256SUMS)
elif command -v shasum >/dev/null 2>&1; then
  (cd "$D/cnefe" && shasum -a 256 cnefe-destinos.mjs cnefe-sc.jsonl.gz > SHA256SUMS)
fi
if [ -f "$D/cnefe/SHA256SUMS" ]; then
  SAIDA="$(rodar "$D" CNEFE_TODAS=1 DRY_RUN=1)"; RC=$?
  check "checksum válido não bloqueia" [ "$RC" -eq 0 ]
fi

printf '\n%s\n' "$([ "$FAILS" -eq 0 ] && echo 'TUDO CERTO' || echo "$FAILS FALHA(S)")"
exit "$FAILS"
