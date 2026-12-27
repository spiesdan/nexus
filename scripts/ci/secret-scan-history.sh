#!/usr/bin/env bash
# Secret scan bloqueante do Nexus (MIT) — LIC-04 / PR-N1 (ver MODIFICATIONS.md).
#
# Roda o gitleaks 8.30.1 (binário oficial, sha256 fixado para cada plataforma) sobre:
#   1) ÁRVORE: conteúdo de HEAD exportado por `git archive` (sem .git, sem node_modules);
#   2) HISTÓRICO: todos os commits alcançáveis por qualquer ref (`--log-opts=--all`).
# Usa `.gitleaks.toml` (regras padrão + allowlist estreita revisada; ver o arquivo).
# Sempre com `--redact`: segredo encontrado NUNCA é impresso.
#
# Uso:
#   bash scripts/ci/secret-scan-history.sh                  # baixa o binário fixado e varre
#   GITLEAKS_BIN=/caminho/do/gitleaks bash scripts/ci/secret-scan-history.sh  # usa binário local
#   bash scripts/ci/secret-scan-history.sh --self-test      # prova que os controles reprovam
#
# Saída: código 0 = 0 achados; código 1 = achado/erro (o job do CI fica vermelho).
# Relatórios JSON redigidos ficam num diretório temporário removido ao final.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

GITLEAKS_VERSION="8.30.1"
CONFIG="$ROOT/.gitleaks.toml"
MODO_SCAN=1
[ "${1:-}" = "--self-test" ] && MODO_SCAN=0

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

sha256_de() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

# Resolve o binário: GITLEAKS_BIN (testes/auditoria local) ou download oficial com sha256.
resolver_binario() {
  if [ -n "${GITLEAKS_BIN:-}" ]; then
    if [ ! -x "$GITLEAKS_BIN" ]; then
      echo "ERRO: GITLEAKS_BIN nao executavel: $GITLEAKS_BIN" >&2
      exit 1
    fi
    printf '%s\n' "$GITLEAKS_BIN"
    return 0
  fi

  local os arch asset esperado tmp tgz url got
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$os:$arch" in
    Linux:x86_64) asset="linux_x64"; esperado="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb" ;;
    Linux:aarch64|Linux:arm64) asset="linux_arm64"; esperado="e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080" ;;
    Darwin:arm64) asset="darwin_arm64"; esperado="b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5" ;;
    Darwin:x86_64) asset="darwin_x64"; esperado="dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709" ;;
    *)
      echo "ERRO: sem gitleaks ${GITLEAKS_VERSION} fixado para $os/$arch; defina GITLEAKS_BIN" >&2
      exit 1
      ;;
  esac

  tmp="$WORK/bin"
  mkdir -p "$tmp"
  tgz="$tmp/gitleaks.tar.gz"
  url="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_${asset}.tar.gz"
  curl -fsSL --retry 3 --retry-delay 2 -o "$tgz" "$url"
  got="$(sha256_de "$tgz")"
  if [ "$got" != "$esperado" ]; then
    echo "ERRO: sha256 do gitleaks divergente para $asset (obtido $got, esperado $esperado)" >&2
    exit 1
  fi
  tar -xzf "$tgz" -C "$tmp" gitleaks
  chmod +x "$tmp/gitleaks"
  printf '%s\n' "$tmp/gitleaks"
}

# Roda um scan; achado => rc=2 (--exit-code 2) e o script reprova com exit 1.
# Erro de execução (config inválida etc.) => rc diferente de 0 e 2; também reprova.
# O scan de diretório roda com caminho relativo (`.` dentro do alvo) para que as
# allowlists por path de `.gitleaks.toml` (ex.: `^docs/auditoria/evidencias/`) casem.
escanear_dir() {
  local rotulo="$1" dir="$2"
  local relatorio="$WORK/${rotulo}.json"
  local rc=0
  ( cd "$dir" && "$BIN" dir . --config "$CONFIG" --redact --no-banner --exit-code 2 \
    --report-format json --report-path "$relatorio" --log-level info ) || rc=$?
  avaliar_resultado "$rotulo" "$relatorio" "$rc"
}

escanear_git() {
  local rotulo="$1" repo="$2"
  shift 2
  local relatorio="$WORK/${rotulo}.json"
  local rc=0
  "$BIN" git "$repo" "$@" --config "$CONFIG" --redact --no-banner --exit-code 2 \
    --report-format json --report-path "$relatorio" --log-level info || rc=$?
  avaliar_resultado "$rotulo" "$relatorio" "$rc"
}

avaliar_resultado() {
  local rotulo="$1" relatorio="$2" rc="$3"
  if [ "$rc" -eq 2 ]; then
    echo "FALHA: secret scan encontrou segredo(s) em ${rotulo} (relatorio redigido: ${relatorio})" >&2
    return 1
  fi
  if [ "$rc" -ne 0 ]; then
    echo "ERRO: gitleaks falhou em ${rotulo} (rc=${rc})" >&2
    return 1
  fi
  echo "OK: secret scan ${rotulo}: 0 achados"
}

# Autoteste: repositório git descartável com segredo sintético TEM de reprovar, inclusive
# dentro de tests/; fixture limpa TEM de passar. Prova que o portão fecha de verdade.
autoteste() {
  local fake_repo="$WORK/fixture-repo"
  local fake_secret="ghp_$(openssl rand -hex 18)"
  local fake_secret_2="ghp_$(openssl rand -hex 18)"
  local antes
  antes="$(pwd)"
  mkdir -p "$fake_repo"
  cd "$fake_repo"
  git init -q
  git config user.name "Nexus Self Test"
  git config user.email "self-test@localhost"
  git config commit.gpgsign false
  echo "fixture sintetica — sem segredo" > README.md
  git add README.md
  git -c commit.gpgsign=false commit -q -m "base"
  cd "$antes"
  if ! "$BIN" dir "$fake_repo" --config "$CONFIG" --redact --no-banner --exit-code 2 \
    --report-format json --report-path "$WORK/self-clean.json" --log-level error; then
    echo "AUTOTESTE SECRET SCAN FALHOU: fixture limpa reprovou" >&2
    return 1
  fi

  # Segredo em código de app e em tests/ (a allowlist não é por diretório de teste).
  cd "$fake_repo"
  mkdir -p lib tests
  printf 'export const GH = "%s";\n' "$fake_secret" > lib/credencial.ts
  printf 'export const GH_TEST = "%s";\n' "$fake_secret_2" > tests/exemplo.test.ts
  git add lib/credencial.ts tests/exemplo.test.ts
  git -c commit.gpgsign=false commit -q -m "segredo sintetico de autoteste"
  cd "$antes"
  local rc=0
  "$BIN" git "$fake_repo" --log-opts="--all" --config "$CONFIG" --redact --no-banner --exit-code 2 \
    --report-format json --report-path "$WORK/self-dirty.json" --log-level error || rc=$?
  if [ "$rc" -ne 2 ]; then
    echo "AUTOTESTE SECRET SCAN FALHOU: segredo sintetico nao foi detectado (rc=${rc})" >&2
    return 1
  fi
  local achados
  achados="$(grep -o '"RuleID"' "$WORK/self-dirty.json" | wc -l | tr -d ' ')"
  if [ "$achados" -lt 2 ]; then
    echo "AUTOTESTE SECRET SCAN FALHOU: esperava >=2 achados (app + tests), obtive ${achados}" >&2
    return 1
  fi
  echo "AUTOTESTE SECRET SCAN OK: fixture limpa passa; 2 segredos sinteticos (app e tests/) reprovam (achados=${achados}, redigidos)."
}

BIN="$(resolver_binario)"

if [ "$MODO_SCAN" -eq 0 ]; then
  autoteste
  exit 0
fi

# 1) Árvore de HEAD (sem .git; o que esta versão do repositório entrega).
mkdir -p "$WORK/tree"
if ! git archive --format=tar HEAD | tar -x -C "$WORK/tree"; then
  echo "ERRO: falha ao exportar HEAD com git archive" >&2
  exit 1
fi
escanear_dir "arvore-head" "$WORK/tree"

# 2) Histórico completo: todos os commits alcançáveis por qualquer ref.
escanear_git "historico-completo" . --log-opts="--all"

echo "OK: secret scan da árvore e do histórico completo: 0 achados (gitleaks ${GITLEAKS_VERSION}, config .gitleaks.toml)."
