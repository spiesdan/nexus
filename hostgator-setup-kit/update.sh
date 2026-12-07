#!/usr/bin/env bash
# Atualiza o Nexus na VPS: código novo + banco + app — com BACKUP antes e
# CHECAGEM DE SAÚDE depois. Um comando só, pensado pra quem não é técnico:
#
#   bash hostgator-setup-kit/update.sh
#
# Flags:
#   --force        instala a versão pedida mesmo que ela seja igual ou ANTERIOR
#                  à que já está aqui (é o jeito explícito de voltar no tempo)
#   --skip-backup  pula o backup automático (não recomendado)
#   --to <tag>     instala essa tag em vez da mais recente publicada
# Absoluto e resolvido ANTES do `enter_project`, que faz `cd`: depois dele um
# `dirname "$0"` relativo apontaria para o lugar errado, e o único sintoma seria
# um script do kit "não encontrado" no meio da atualização.
KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
source "$KIT_DIR/_common.sh"

# ── 0-. Um deploy por vez ────────────────────────────────────────────────────
# A política de deploy promete um lock (`.update.lock`) e nenhum script o
# aplicava: dois `update.sh` ao mesmo tempo — o da tela a cada 5 minutos e um
# disparado à mão, por exemplo — puxam imagens, aplicam baseline e recriam o
# parque em paralelo. O segundo `up -d` no meio do primeiro deixa serviço
# recém-criado sem health, e o sintoma que o dono vê é "a atualização travou".
#
# `flock` no descritor 9 é atômico e morre com o processo: não há lock órfão
# para limpar à mão depois de um reboot ou de um Ctrl+C.
#
# A aquisição vem ANTES do `enter_project`, de propósito: um segundo deploy não
# deve nem trocar de diretório para descobrir que não é a vez dele.
#
# O arquivo mora dentro de `.git/`, e não na raiz do projeto, porque o próprio
# update faz `git checkout <tag>`: um `.update.lock` não rastreado na raiz é
# recusado pelo git com "untracked working tree files would be overwritten" no
# instante em que a tag alvo tiver o arquivo — e o deploy morre por causa do
# próprio mecanismo que deveria protegê-lo (medido em `tests/shell/update-guard`).
# Instalação sem git (cópia por rsync, por exemplo) mantém o caminho clássico.
PROJETO_DIR="$(cd "$KIT_DIR/.." && pwd)"
if [ -d "$PROJETO_DIR/.git" ]; then
  LOCK_FILE="$PROJETO_DIR/.git/nexus-update.lock"
else
  LOCK_FILE="$PROJETO_DIR/.update.lock"
fi
if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE" || die "Não consegui abrir o lock $LOCK_FILE."
  if ! flock -n 9; then
    c_red "✗ Já existe uma atualização em andamento nesta instalação."
    c_ylw "  Outro update.sh está rodando (lock: $LOCK_FILE). Espere ele terminar e rode de novo."
    c_ylw "  Nada foi alterado por esta execução."
    exit 4
  fi
fi

enter_project

# O script em execução veio do checkout ANTIGO. Guardamos o hash do que está
# rodando para, depois do checkout, saber se a versão ALVO trocou o próprio
# atualizador (ou a _common.sh) e precisa re-executar antes do pull/up. Sem
# isso, um secret introduzido na versão nova nunca é criado pelo script velho —
# foi o que subiu a 3.2.9 sem ORCAMENTO_CODE_PEPPER e deixou o app em 500.
HASH_UPDATE_ANTES="$(hash_arquivo "$KIT_DIR/update.sh")"
HASH_COMMON_ANTES="$(hash_arquivo "$KIT_DIR/_common.sh")"

FORCE=""; SKIP_BACKUP=""; TARGET_TAG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --force) FORCE=1 ;;
    --skip-backup) SKIP_BACKUP=1 ;;
    --to) shift; TARGET_TAG="$1" ;;
  esac
  shift
done

# ── 0-. Esta cópia do repo é a dona dos contêineres? ─────────────────────────
# Antes do cron e antes do git: uma segunda cópia que atualiza por cima recria o
# parque com o .env DELA. Foi o que deixou o WhatsApp de uma VPS real três dias
# em 401. Ver `recusar_projeto_de_outra_arvore` em _common.sh.
recusar_projeto_de_outra_arvore || die "Atualização interrompida para não quebrar a instalação que está no ar."

# ── 0. Liga o agente da tela ANTES de qualquer decisão de versão ─────────────
# Instalar o cron aqui, e não no fim, é o que faz o bootstrap ter fim: os
# caminhos "já está na versão mais recente" e "essa versão é anterior à sua"
# saem do script mais abaixo, e se o cron dependesse deles a atualização pela
# tela nunca ligaria justamente em quem já está em dia. É idempotente.
setup_update_agent_cron

# ── 1. Tem atualização mesmo? ────────────────────────────────────────────────
step "Procurando atualizações"
git fetch --tags --quiet origin 2>/dev/null || c_ylw "⚠ não consegui falar com o GitHub — sigo com o código que já está aqui."
[ -n "$TARGET_TAG" ] || TARGET_TAG="$(git tag -l 'v*' --sort=-v:refname | head -1)"
[ -n "$TARGET_TAG" ] || die "Não encontrei nenhuma versão publicada para instalar."
git rev-parse --verify --quiet "${TARGET_TAG}^{commit}" >/dev/null \
  || die "Não conheço a versão $TARGET_TAG aqui. Confira o nome (ex.: v1.1.0) ou tente de novo quando o servidor conseguir falar com o GitHub."
CURRENT_TAG="$(git describe --tags --exact-match HEAD 2>/dev/null || true)"

# O código estar em dia NÃO significa que o app está: quem roda é a imagem.
# Uma atualização interrompida depois do checkout (queda de rede, falta de
# memória no meio do docker pull) deixa o repositório novo e a imagem velha — e
# a partir dali TODO update.sh respondia "já está na versão mais recente",
# prendendo o CRM na versão antiga sem nenhuma saída visível para o dono.
# Também cobre imagem republicada sem commit novo (rebuild de segurança).
# (Veio da `main`; a versão por tag cai exatamente na mesma armadilha, porque a
# comparação de tags também fica satisfeita com a imagem velha no lugar.)
image_desatualizada() {
  # O fallback vem de `IMG_APP` (_common.sh, sourceado no topo deste arquivo) e não de
  # um literal: num fork com namespace próprio, o literal apontava para a
  # imagem do UPSTREAM, e um `.env` sem APP_IMAGE comparava o digest local
  # contra um registry que não é o dele.
  local img="${APP_IMAGE:-${IMG_APP}:latest}" local_d remote_d
  local_d="$(docker image inspect "$img" --format '{{if .RepoDigests}}{{index .RepoDigests 0}}{{end}}' 2>/dev/null | sed 's/.*@//')"
  [ -z "$local_d" ] && return 0                 # nem baixada ainda → atualizar
  remote_d="$(docker buildx imagetools inspect "$img" 2>/dev/null | awk '/^Digest:/{print $2; exit}')"
  [ -z "$remote_d" ] && return 1                # sem como consultar → não forçar
  [ "$local_d" != "$remote_d" ]
}

# O PARQUE, e não só a imagem do APP.
#
# `image_desatualizada` compara o digest da imagem do app com o registro: basta
# ela estar baixada para responder "em dia". Numa atualização que morreu no meio
# do pull (disco cheio, rede), o `.env` já aponta para a versão nova, a imagem
# do app já veio — e worker/mercos/ocr continuam na antiga. Medido em
# 03/11/2026: o script disse "Você já está na versão mais recente (v1.38.4)"
# com os seis contêineres rodando 1.38.3. A saída era `--force`, que ninguém
# adivinha; a comparação abaixo fecha isso sozinha.
parque_desatualizado() {
  local esperada rodando
  rodando="$(docker ps --format '{{.Image}}' 2>/dev/null | sort -u)"
  for esperada in $(dc config --images 2>/dev/null | grep "^${IMG_NS}/" | sort -u); do
    printf '%s\n' "$rodando" | grep -qx -- "$esperada" || return 0
  done
  return 1
}

MESMA_TAG=""
[ "$CURRENT_TAG" = "$TARGET_TAG" ] && MESMA_TAG=1

# ── A tag do CHECKOUT não diz o que está INSTALADO ───────────────────────────
# O `.env` é o registro do que o script gravou. Uma execução que morre entre o
# `git checkout` e o `gravar_imagens` — deadlock no baseline, pull interrompido,
# schema recusado — deixa o repositório na versão NOVA e o `.env` na ANTIGA.
# As comparações abaixo usam a imagem do `.env`, então comparam a versão antiga
# com ela mesma, e o script responde "já está na versão mais recente" com o CRM
# rodando a versão anterior. Medido em produção em 28/11/2026, na v3.0.0: o
# checkout ficou em 3.0.0, o `.env` em 2.3.1, e a única saída era `--force`,
# que ninguém adivinha.
#
# A régua passa a ser: checkout E `.env` na mesma versão. Divergiu, não está
# "em dia" — o script retoma daqui, sem exigir `--force`.
versao_no_env() {
  local img
  img="$(grep -m1 '^APP_IMAGE=' .env 2>/dev/null | cut -d= -f2- || true)"
  [ -n "$img" ] || return 1
  printf '%s\n' "${img##*:}"
}
VERSAO_ENV="$(versao_no_env || true)"
VERSAO_ALVO="${TARGET_TAG#v}"

if [ -n "$MESMA_TAG" ] && [ -z "$FORCE" ] && [ "$VERSAO_ENV" = "$VERSAO_ALVO" ] \
   && ! image_desatualizada && ! parque_desatualizado; then
  c_grn "✓ Você já está na versão mais recente ($TARGET_TAG). Nada a atualizar."
  exit 0
fi

# Alvo que JÁ está contido no que roda aqui = andar pra trás, não pra frente.
# Numa instalação que segue a `main`, `git describe --exact-match` é vazio: a
# comparação de tags acima passa batido e, sem esta guarda, o script instalaria
# alegremente uma versão MAIS VELHA que a instalada — desligando o que o dono
# já tem (foi assim que este próprio botão se autodestruiria, voltando pra uma
# imagem que não conhece o agente de atualização). Recusar é o padrão; voltar
# no tempo continua possível, mas só quando alguém pede de propósito.
# Quando o alvo é a MESMA tag já instalada, a guarda não se aplica: não há para
# onde voltar no tempo — só a imagem é que ficou para trás.
if [ -z "$FORCE" ] && [ -z "$MESMA_TAG" ]; then
  is_already_in_head "$TARGET_TAG" && CONTIDA=0 || CONTIDA=$?
  case "$CONTIDA" in
    0) refuse "A versão $TARGET_TAG é ANTERIOR à que já está instalada neste servidor.
     Instalar ela seria voltar no tempo e desligar coisas que você já tem.
     Não mexi em nada: nem no banco, nem no app — está tudo como estava.
     Se você REALMENTE quer voltar para a $TARGET_TAG, rode:
       bash hostgator-setup-kit/update.sh --to $TARGET_TAG --force" ;;
    2) refuse "Não consegui ter CERTEZA de que a versão $TARGET_TAG é mais nova que a instalada
     aqui — a cópia do código neste servidor veio abreviada e eu não consegui completá-la
     (o servidor precisa conseguir falar com o GitHub para isso).
     Prefiro não mexer a arriscar te levar para uma versão anterior sem querer.
     Não mexi em nada. Tente de novo em alguns minutos; se insistir, confira a internet do
     servidor. Para instalar assim mesmo, por sua conta:
       bash hostgator-setup-kit/update.sh --to $TARGET_TAG --force" ;;
  esac
fi

# ── O alvo tem que existir NO REPOSITÓRIO OFICIAL, não só nesta cópia ─────────
# Medido na VPS crm.billhigiene.tech em 2026-09-27: o clone tinha 52 tags do
# projeto irmão que NUNCA passaram por aqui (herdadas do bootstrap antigo), o
# agente de cron ofereceu a maior delas, e este script validava o alvo só
# contra o `git tag` LOCAL — fez checkout do código alheio, e só depois o pull
# das imagens falhou, deixando o repositório numa versão que ninguém publicou
# daqui. Agora a autoridade é o `origin` (o remoto de onde este servidor baixa
# o código): tag que não existe lá não entra, nem com --force. Sem `origin`
# (fixture de teste, repo local) não há o que consultar — local é tudo que há.
# Falha de rede também recusa: prefiro não mexer a instalar tag de origem que
# não sei. Recusa = código 3, nada tocado (o agente não tenta desfazer nada).
# `ls-remote --exit-code` devolve 2 quando o padrão não casa com tag nenhuma e
# 128 quando nem conseguiu falar — daí os dois braços do case. Tag com caractere
# curinga é impossível: o git proíbe ?*[ em ref, então o padrão casa ou não
# casa com a tag inteira.
if git remote get-url origin >/dev/null 2>&1; then
  _origem="$(git remote get-url origin)"
  if git ls-remote --exit-code --tags --refs origin "refs/tags/${TARGET_TAG}" >/dev/null 2>&1; then
    :
  else
    _rc=$?
    case "$_rc" in
      2) refuse "A versão $TARGET_TAG não existe no repositório oficial de onde este servidor
     baixa as atualizações ($_origem) — ninguém publicou ela daqui; nesta cópia ela só
     existe como tag escrita à mão ou herdada de outro clone.
     Não mexi em nada: nem no banco, nem no app — está tudo como estava." ;;
      *) refuse "Não consegui confirmar com o repositório oficial ($_origem) se a versão
     $TARGET_TAG foi publicada. Prefiro não mexer a instalar uma tag de origem que não
     sei. Não mexi em nada. Tente de novo em alguns minutos; se insistir, confira a
     internet do servidor." ;;
    esac
  fi
fi

if [ -n "$MESMA_TAG" ] && [ "$VERSAO_ENV" != "$VERSAO_ALVO" ]; then
  c_ylw "O código já está na $TARGET_TAG, mas o .env registra ${VERSAO_ENV:-nenhuma versão} — a atualização anterior parou antes de gravar as imagens."
  c_ylw "Vou retomar daqui, sem --force: regravar as imagens de $TARGET_TAG no .env e subir o parque."
elif [ -n "$MESMA_TAG" ]; then
  c_ylw "O código já está na $TARGET_TAG, mas o app está rodando uma imagem antiga. Vou atualizar a imagem."
else
  c_ylw "Vou atualizar para a versão $TARGET_TAG com segurança."
fi

# ── 2. Backup de segurança ANTES de tocar no banco ───────────────────────────
if [ -z "$SKIP_BACKUP" ]; then
  step "Backup de segurança (antes de mexer no banco)"
  if bash "$(dirname "$0")/backup.sh"; then
    c_grn "✓ backup feito — se algo der errado, dá pra restaurar (restore.sh)."
  else
    c_ylw "⚠ o backup falhou. A atualização NÃO apaga dados (só reorganiza os contatos),"
    c_ylw "  mas o ideal é ter backup. Ctrl+C pra parar e investigar; continuo em 8s…"
    sleep 8
  fi
fi
# Avisa o agente do host (se for ele quem está dirigindo) — é o que faz a tela
# de atualização avançar passo a passo enquanto o app ainda está de pé.
[ -n "${NEXUS_AGENT_REPORT:-}" ] && eval "${NEXUS_AGENT_REPORT_CMD}" backup

# ── 3. Código novo ───────────────────────────────────────────────────────────
step "Baixando o código novo"
if ! git checkout --quiet "$TARGET_TAG" 2>&1; then
  die "Não consegui trocar para a versão $TARGET_TAG (parece haver mudanças locais que divergem).
     Rode 'git status' pra ver, ou peça ajuda. NÃO mexi no banco — está tudo como estava."
fi

# ── 3.1 A etapa de env é da versão ALVO, não da que está rodando ─────────────
# O `update.sh` em execução foi lido do checkout ANTIGO. Se a versão alvo muda
# este arquivo (novo secret, nova garantia), a etapa nova não rodaria — foi o
# caso do ORCAMENTO_CODE_PEPPER na 3.2.9: o script da 3.2.7 não o conhecia e o
# app subiu em 500. Depois do checkout, se o script mudou, re-executamos UMA vez
# com o script da versão alvo. A guarda evita laço; `--skip-backup` evita um
# segundo dump (o backup já foi feito acima).
if [ "${ATUALIZADOR_REEXEC:-0}" != "1" ]; then
  if [ "$(hash_arquivo "$KIT_DIR/update.sh")" != "$HASH_UPDATE_ANTES" ] || \
     [ "$(hash_arquivo "$KIT_DIR/_common.sh")" != "$HASH_COMMON_ANTES" ]; then
    c_ylw "→ a versão $TARGET_TAG traz um atualizador novo; retomando com ele antes de subir o parque"
    export ATUALIZADOR_REEXEC=1
    _args=(--to "$TARGET_TAG" --skip-backup)
    [ -n "$FORCE" ] && _args+=(--force)
    exec bash "$KIT_DIR/update.sh" "${_args[@]}"
  fi
fi

[ -n "${NEXUS_AGENT_REPORT:-}" ] && eval "${NEXUS_AGENT_REPORT_CMD}" codigo

# ── 3.5 Pausa das automações ANTES do DDL ───────────────────────────────────
# `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` toma ACCESS EXCLUSIVE. O worker
# do follow-up (cron do scheduler) escreve nessa tabela sem parar: com o
# baseline inteiro numa transação (`psql -1`), um deadlock aborta TUDO e o
# update para sem trocar a imagem. Medido em produção em 23/11/2026, v1.65.1:
#
#   psql:<stdin>:7402: ERROR: deadlock detected
#   linha 7402: alter table followup_enrollments enable row level security;
#   segunda tentativa, com crm-worker e crm-scheduler PARADOS: EXIT=0
#
# Os dois serviços que escrevem em background saem ANTES do schema e voltam
# DEPOIS — inclusive se o schema falhar, porque die() encerra o script. O trap
# EXIT é a rede de segurança: ele cobre QUALQUER saída entre o stop e o up,
# inclusive o `die` do erro de schema. A religação normal, abaixo, é explícita.
AUTOMACOES_PAUSADAS=0
religar_automacoes() {
  [ "$AUTOMACOES_PAUSADAS" = "1" ] || return 0
  # Zera ANTES da chamada: se ela falhar, o trap EXIT não tenta de novo e não
  # imprime duas mensagens diferentes para o mesmo evento.
  AUTOMACOES_PAUSADAS=0
  if dc up -d worker scheduler >/dev/null 2>&1; then
    c_grn "✓ Automações religadas"
  else
    c_ylw "⚠ Não consegui religar as automações. Suba na mão ANTES de seguir:"
    c_ylw "  docker compose $(dc_files) up -d worker scheduler"
  fi
}

if [ -f supabase/baseline.sql ]; then
  c_ylw "▶ Pausando automações para aplicar o schema"
  if dc stop worker scheduler >/dev/null 2>&1; then
    AUTOMACOES_PAUSADAS=1
    trap religar_automacoes EXIT
  else
    c_ylw "⚠ Não consegui pausar worker/scheduler: o schema pode colidir com escrita em background."
    c_ylw "  Se aparecer 'deadlock detected' abaixo, pare estes dois serviços e rode o update de novo."
  fi
fi

# ── 4. Banco: schema + correções de dados (schema ANTES do app) ──────────────
# O baseline é idempotente e auto-curativo. Re-aplicar numa base que JÁ existe
# gera erros do tipo "já existe" / "multiple primary keys" — isso é ESPERADO e
# inofensivo (são objetos que já estavam lá). Filtramos esse ruído e só
# mostramos problemas de verdade.
# Re-aplicar o baseline é DDL, então vai por `url_do_schema` (_common.sh) e não
# pela string do app: numa instalação em Supabase próprio, com a role menor no
# `.env` como recomendamos, este passo passava a falhar em silêncio a cada
# atualização — e é o update.sh que entrega migration nova ao clone (issue #192).
step "Atualizando o banco de dados"
# `baseline_para_o_banco` monta o comando que roda o `baseline.sql`, e o
# `PSQL_RUNNER` escolhe COMO rodar. Os dois sãoescolhidos aqui porque o passo 4 é o
# ÚNICO do script que fala com o banco de verdade — e ele usava `docker run`
# cru, ignorando o `psql_run` que existe exatamente para isto.
#
# Medido nesta VPS em 09/10/2026, na atualização para a v1.25.23:
#
#   ⚠ Apareceram avisos no banco que NÃO são os esperados:
#     psql: error: could not translate host name "supabase_db_selfhost"
#
# O `docker run --rm` sem `--network` sobe na rede `bridge`, onde o nome do
# CONTAINER do banco não existe. O mesmo erro do `pg_dump` que produzia backup
# de 20 bytes — e aqui a consequência é pior: o schema NÃO É APLICADO e o
# script avisa, para quem não lê aviso.
#
# `psql_run` já resolvia isso (entra no container do banco quando o hostname da
# URL é o nome dele) e está em `_common.sh` desde o conserto do backup. O que
# faltava era ESTE chamador usá-lo.
if [ -f supabase/baseline.sql ]; then
  # Extensões que o schema exige (idempotente; iguais ao install.sh).
  psql_run -c \
    "create extension if not exists vector with schema public; create extension if not exists citext with schema public; create extension if not exists pg_trgm with schema public;" \
    >/dev/null 2>&1 || true

  # `-1` (single transaction) é o conserto do P0 de 22/11: o aborto no 0334 da
  # 1.63.0 deixou a 0335 COMMITADA — o psql seguia statement por statement e o
  # schema ficou à frente do código sem ninguém saber. Com `-1`, QUALQUER erro
  # (inclusive o benigno) faz ROLLBACK de tudo: falha = nada aplicado, e a
  # mensagem continua apontando `psql:<stdin>:<linha>: ERROR: ...`.
  # O arquivo vai por `-f -` (stdin) em vez de bind mount: `psql_run` decide se
  # o comando roda dentro do container do banco ou num container efêmero, e só
  # no segundo caso um bind mount teria sentido. Ler do stdin funciona nos dois
  # — e é o caminho que o próprio `_common.sh` já usa.
  #
  # `lock_timeout` curto + UMA retentativa: medido em 28/11/2026 (v3.0.0), o
  # schema morreu em `deadlock detected` na view `sentinel_contatos_duplicados`
  # porque o APP continuou servindo tráfego durante o DDL — o script pausa
  # worker e scheduler, não o app. Sem `lock_timeout`, uma sessão que segura o
  # lock faz o DDL esperar sem prazo; com ele, a tentativa aborta, o script
  # imprime o objeto do conflito e repete uma vez. Se o conflito persistir, o
  # update para ANTES de trocar imagem — e o operador sabe o que estava travado.
  aplicar_baseline() {
    {
      printf "set lock_timeout = '5s';\n"
      cat "$PROJECT_DIR/supabase/baseline.sql"
    } | psql_run -1 -f - 2>&1 || true
  }
  raw="$(aplicar_baseline)"

  if printf '%s\n' "$raw" | grep -qiE 'deadlock detected|canceling statement due to lock timeout'; then
    c_ylw "⚠ Conflito de lock ao aplicar o schema (o app segue atendendo durante o DDL)."
    # O DETAIL do Postgres nomeia os DOIS lados: é o que diz qual objeto travou.
    printf '%s\n' "$raw" \
      | grep -iE 'DETAIL|deadlock detected|lock timeout|Process [0-9]+ (waits|still waits)|while (locking|updating|deleting|inserting)' \
      | head -6 \
      | sed 's/^/  /' || true
    c_ylw "  Repetindo em 3s (uma tentativa)…"
    sleep 3
    raw="$(aplicar_baseline)"
  fi

  # Erros benignos ao re-aplicar sobre uma base existente:
  benign='already exists|multiple primary keys|multiple default values|is already a member|already a partition'
  unexpected="$(printf '%s\n' "$raw" | grep -iE 'ERROR|FATAL' | grep -viE "$benign" || true)"

  if [ -n "$unexpected" ]; then
    c_ylw "⚠ O banco recusou parte do schema:"
    printf '%s\n' "$unexpected" | head -20
    case "$unexpected" in
      *permission\ denied*|*must\ be\ owner*|*permissão\ negada*)
        c_ylw "  Os erros são de PERMISSÃO: a conexão do .env não é o dono do banco. Num Supabase"
        c_ylw "  próprio, declare SUPABASE_DB_ADMIN_URL no .env — é ela que roda o schema." ;;
    esac
    # ── FALHA ALTO ──────────────────────────────────────────────────────
    # Medido em 18/11/2026, no deploy da 1.57.0: um erro de DDL no meio do
    # baseline (devolução tratada como nota duplicada) foi listado aqui e o
    # script SEGUIU. Resultado: contêineres `healthy` na versão nova, app
    # respondendo 200, e uma tabela (`offline_devices`) que simplesmente não
    # existia — o sintoma apareceria só quando alguém usasse o recurso.
    #
    # Schema incompleto não é aviso: é deploy pela metade. Aqui o script para
    # ANTES de trocar as imagens, então o que está no ar continua sendo a
    # versão anterior — inteira. A saída explícita é NEXUS_SCHEMA_NAO_FATAL=1,
    # para quem já sabe o que está fazendo e prefere subir mesmo assim.
    if [ "${NEXUS_SCHEMA_NAO_FATAL:-0}" = "1" ]; then
      c_ylw "  Seguindo por NEXUS_SCHEMA_NAO_FATAL=1: o schema pode estar INCOMPLETO."
    else
      die "Atualização interrompida: o banco recusou parte do schema (acima). Nada foi apagado e as imagens NÃO foram trocadas — o que está no ar continua na versão anterior. Corrija o erro e rode de novo; se for intencional, use NEXUS_SCHEMA_NAO_FATAL=1."
    fi
  else
    c_grn "✓ banco atualizado (e conversas reorganizadas, se havia bagunça)."
  fi
else
  c_ylw "⚠ supabase/baseline.sql não encontrado — pulei a parte do banco."
fi
# Schema terminou (bem ou mal, o die acima já passou pelo trap). Religar AQUI
# deixa a sequência visível no log mesmo no caminho feliz: parar → aplicar →
# subir. O trap cobre só a saída antecipada.
religar_automacoes
trap - EXIT

[ -n "${NEXUS_AGENT_REPORT:-}" ] && eval "${NEXUS_AGENT_REPORT_CMD}" banco

# ── 4.5 E-mails de acesso, para quem já estava instalado ────────────────────
# Só COM o token no ambiente, e por isso duas coisas:
#
#  - é assim que um clone ANTIGO recebe os e-mails com a marca dele. O
#    `install.sh` dele nunca chamou este passo (ele não existia), e nenhuma
#    atualização toca em config de auth por conta própria;
#  - sem o token, o script imprimiria o passo manual — útil UMA vez, na
#    instalação, e ruído em toda atualização a partir daí. Atualização que
#    resmunga toda vez ensina a ignorar a saída dela.
if [ -n "${SUPABASE_ACCESS_TOKEN:-}" ]; then
  bash "$KIT_DIR/marca-emails.sh" --projeto "$PROJECT_DIR" || true
fi

# ── 5. App novo ──────────────────────────────────────────────────────────────
step "Baixando a versão nova do app e reiniciando"
# Imagem da TAG publicada (não "latest" solto): garante que o código (checkout
# acima) e a imagem do container sejam sempre da mesma versão. Gravada no .env,
# não só exportada: o compose lê a imagem de lá, e um `up -d` rodado à mão
# depois voltaria pro ":latest" do install — desfazendo a atualização.
#
# As TRÊS imagens são gravadas juntas, na mesma versão. O worker e o scheduler
# passaram a ter imagem publicada porque, antes, eram `build:`-only no compose:
# `dc pull` os PULAVA ("Skipped - No image to be pulled") e o `dc up -d` abaixo
# recriava o contêiner sobre a imagem velha, sem `--build`. Resultado: o worker
# — que é o runtime do agente de IA — ficava congelado no código do dia da
# instalação e atravessava todas as atualizações. Esta é a linha que conserta
# isso para o parque já instalado, sem que ninguém precise editar arquivo.
#
# `gravar_imagens` também resolve o pull_policy pela mutabilidade da tag: como
# aqui o alvo é sempre uma tag de versão (imutável), sai `missing`. Isso além de
# tudo desfaz o "missing" que um rollback anterior deixava para trás — antes ele
# ficava no .env para sempre, e o `up -d` manual do dono nunca mais puxava nada.
# Lido ANTES de `gravar_imagens` corrigir — senão a informação some. Este é o
# estado que a execução ANTERIOR deixou, e o dono nunca soube: o `update.sh`
# antigo grava só `APP_IMAGE`, e o worker fica seguindo um canal móvel.
PIN_FALTANDO_ANTES="$(pin_incompleto .env)"

VERSAO_ALVO="${TARGET_TAG#v}"
export APP_IMAGE="${IMG_APP}:${VERSAO_ALVO}"
export WORKER_IMAGE="${IMG_WORKER}:${VERSAO_ALVO}"
export SCHEDULER_IMAGE="${IMG_SCHEDULER}:${VERSAO_ALVO}"
# O sidecar fiscal na MESMA versão: o app monta o payload e o sidecar monta
# o XML, e os dois em versões diferentes é o XML de um leiaute com o
# interpretador de outro.
export FISCAL_IMAGE="${IMG_FISCAL}:${VERSAO_ALVO}"
# O importador do Mercos na MESMA versão dos outros: o worker grava o pedido no
# banco e a imagem nova pode esperar coluna que a antiga não conhece.
export MERCOS_IMAGE="${IMG_MERCOS}:${VERSAO_ALVO}"
# O OCR também: o app fala com ele por HTTP e espera o formato de resposta da
# mesma versão. Sem este export, o serviço cairia no default `:stable` do
# compose enquanto o resto fica pinado.
export OCR_IMAGE="${IMG_OCR}:${VERSAO_ALVO}"
# O solver de rotas também: o app e o solver falam um contrato HTTP nosso, e
# versões diferentes dos dois lados é resposta que a tela não entende.
export ROTA_IMAGE="${IMG_ROTA}:${VERSAO_ALVO}"
# O sidecar de prospecção também, embora desligado por profile: sem este export
# ele cairia no default `:stable` do compose no dia em que a flag fosse ligada.
export MAPS_SCRAPER_IMAGE="${IMG_MAPS_SCRAPER}:${VERSAO_ALVO}"
gravar_imagens .env "$VERSAO_ALVO"

# O segredo do sidecar tem de existir ANTES do `dc pull`, e não só antes do
# `up -d` mais abaixo.
#
# Medido nesta VPS em 09/10/2026, na atualização para a v1.25.23:
#
#   error while interpolating services.fiscal.environment.FISCAL_SIDECAR_SECRET:
#     required variable FISCAL_SIDECAR_SECRET is missing a value
#
# E depois, como efeito colateral que escondia o primeiro erro:
#
#   ⚠ Não consegui puxar a imagem do APP na versão 1.25.23.
#
# A segunda mensagem é o `dc pull` engolindo uma falha de INTERPOLAÇÃO do
# compose e a traduzindo por "a imagem não existe no registro" — que é a causa
# que todo mundo assume quando lê isso. A imagem estava publicada; o que
# faltava era uma variável no `.env`.
#
# O `docker compose` interpola o arquivo inteiro para QUALQUER subcomando, e
# `pull` conta. A ordem que vale é: segredo antes da primeira chamada, não
# antes do `up`.
garantir_segredo_do_sidecar

# O pepper do link curto do orçamento (3.2.8) é exigido no BOOT (`lib/env.ts`,
# 32+ bytes): instalação que atualiza sem ele não sobe. Gerar aqui é o que evita
# pedir edição manual do `.env` a cada bump. Valor válido existente é preservado.
garantir_pepper_do_orcamento

# `dc pull` falha se alguma das imagens ainda não existir no registro — o
# que acontece numa instalação atualizando para a primeira versão publicada
# depois desta mudança, ou se um run de publicação quebrou. Nesse caso o compose
# ainda tem `build:` ao lado do `image:` do worker e do scheduler, então o
# `up -d` os constrói localmente: pior que puxar, melhor que não atualizar.
if ! dc pull; then
  # A mensagem distingue os dois casos porque a consequência é oposta, e uma
  # frase tranquilizadora sobre o caso errado é o pior desfecho possível: o
  # `worker` e o `scheduler` têm `build:` ao lado do `image:` e o `up -d` os
  # constrói; o `app` NÃO tem, então se for a imagem dele que falta, o `up -d`
  # morre logo abaixo — e dizer "sigo assim mesmo" teria sido mentira.
  if dc pull app >/dev/null 2>&1; then
    c_ylw "⚠ Não consegui puxar todas as imagens da versão ${VERSAO_ALVO}."
    c_ylw "  A do app veio; o que faltar é construído aqui (mais lento, mesmo resultado)."
  else
    c_ylw "⚠ Não consegui puxar a imagem do APP na versão ${VERSAO_ALVO}."
    c_ylw "  Causas comuns: a versão ainda está publicando, ou o pacote está privado no GHCR."
    c_ylw "  Vou tentar subir mesmo assim — se falhar, rode de novo em alguns minutos."
  fi
fi
# A rede do proxy externo é declarada como EXTERNA no compose: se ela sumiu
# (um `docker network prune`, ou o `down -v` que o próprio kit ensina como
# caminho de recomeço), o `up -d` abaixo morre em "network X declared as
# external, but could not be found" — e este script roda sozinho pelo agent.sh,
# então ninguém está lendo a tela para decifrar isso. Mesma função do install.sh.
garantir_rede_do_proxy
# ANTES do `up -d`: o bind mount já entra no container na subida, e um diretório
# sem dono do app faz o upload de foto falhar com 500 (o app roda como uid 1001,
# o Docker cria o diretório como root). Ver `garantir_dir_de_fotos`.
garantir_dir_de_fotos

# Certificado A1: mesmo motivo da pasta de fotos — o Docker cria o
# diretório como root e o app (uid 1001) precisa escrever nele.
garantir_dir_de_certificados

# `garantir_segredo_do_sidecar` já rodou antes do `dc pull`, que interpola o
# compose tanto quanto este `up -d`. Repetir aqui seria inofensivo — a função
# sai cedo quando o valor existe — e é removido para que haja UM lugar só onde
# a ordem importa.
dc up -d

# O Caddyfile entra no container por bind mount de UM ARQUIVO, e bind mount de
# arquivo fica preso ao inode. O `git pull` não edita o arquivo: escreve outro e
# renomeia, gerando inode novo — o container continua lendo o antigo, para
# sempre. Medido nesta VPS: host inode 3283869, container 3271833, com o
# conteúdo velho lá dentro.
#
# Sem este force-recreate, TODA mudança de proxy enviada numa atualização
# (inclusive correção de segurança na borda) some em silêncio: o update diz
# "concluída" e a configuração antiga segue valendo.
#
# Com proxy externo não há Caddy para recriar — e não basta o profile inativo
# do override: nomear o serviço explicitamente (`up -d ... caddy`) ATIVA o
# profile dele no Compose e sobe o contêiner assim mesmo, indo bater de frente
# com o Traefik nas portas 80/443. O resultado era um "⚠ não consegui recriar o
# proxy" em TODA atualização de quem usa proxy externo: alarme falso, num
# momento em que o dono precisa confiar no que está lendo.
if [ "${REVERSE_PROXY:-caddy}" = "traefik" ]; then
  c_grn "✓ proxy externo (Traefik): o Caddy não é usado aqui — nada a recarregar"
else
  dc up -d --force-recreate --no-deps caddy >/dev/null 2>&1 \
    && c_grn "✓ proxy recarregado com a configuração desta versão" \
    || c_ylw "⚠ não consegui recriar o proxy — rode: docker compose $(dc_files) up -d --force-recreate caddy"
fi

# ── 6. O app voltou no ar? ───────────────────────────────────────────────────
step "Conferindo se o app voltou no ar"
ok=""
wait_app_healthy 20 3 >/dev/null && ok=1
if [ -n "$ok" ]; then
  c_grn "✓ Atualização concluída — app no ar e saudável."
  # Dito no fim, e não no início, porque é aqui que o dono lê. Se a execução
  # anterior deixou o pin pela metade, ele nunca soube — a tela dizia "concluída"
  # e o worker seguia um canal móvel. Agora ele sabe que existiu e que acabou.
  if [ -n "$PIN_FALTANDO_ANTES" ]; then
    c_ylw "  (de quebra: a versão de $PIN_FALTANDO_ANTES estava solta e foi fixada agora)"
  fi
else
  c_ylw "⚠ Atualizei, mas o app não respondeu 'ok'. Veja os logs:"
  c_ylw "  docker compose $(dc_files) logs --tail=50 app"
  # Código de saída != 0: é o que o agent.sh usa pra saber que precisa voltar
  # pra imagem anterior (guardada por ele ANTES do pull). Sem isso, não existe
  # rede de proteção — o app novo, quebrado, ficaria no ar sem ninguém saber.
  exit 1
fi

# ── 7. Espaço em disco: cada release deixa seis imagens novas ────────────────
# Sem esta limpeza o pull da release seguinte morre com "no space left on
# device". Medido em 03/11/2026: 96% do disco e 56 GB em imagens antigas — o
# deploy parou no meio, com o .env em 1.38.4 e o parque em 1.38.3. Só saem as
# imagens que NENHUM contêiner em execução usa; a versão no ar fica (e a
# anterior continua no registro, para `--force` voltar quando alguém pedir).
limpar_imagens_antigas() {
  local usadas id repo
  usadas="$(docker ps -q 2>/dev/null | xargs -r docker inspect -f '{{.Image}}' 2>/dev/null | sort -u)"
  docker images --format '{{.ID}} {{.Repository}}:{{.Tag}}' 2>/dev/null \
    | grep "^.*${IMG_NS}/" \
    | while read -r id repo; do
        printf '%s\n' "$usadas" | grep -qx -- "$id" && continue
        docker rmi "$id" >/dev/null 2>&1 || true
      done || true
  docker builder prune -f >/dev/null 2>&1 || true
}
limpar_imagens_antigas
c_grn "✓ imagens antigas removidas (o disco não enche na próxima atualização)"

# ── 8. Automações (cron do drain de eventos; o da tela já subiu no bloco 0) ──
step "Conferindo as automações"
ensure_encryption_key .env
setup_event_log_drain_cron
