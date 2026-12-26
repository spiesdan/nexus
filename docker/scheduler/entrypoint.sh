#!/bin/sh
# Entrypoint do nexus-scheduler: escreve o crontab e entrega o PID 1 ao crond.
#
# Por que gerar em runtime em vez de assar o arquivo na imagem: o INTERNAL_SECRET
# só existe no .env do cliente, e o busybox crond não expande variáveis dentro da
# linha do cron. Então a expansão acontece aqui, uma vez, no start.
#
# O que MUDOU em relação ao `command:` inline do compose: não há mais
# `apk add --no-cache curl tzdata` a cada start. curl e tzdata vêm na imagem. O
# cron do cliente deixa de depender de a VPS ter internet e de o mirror do Alpine
# estar de pé no momento de um restart — que é justamente o momento em que a
# máquina está se recuperando de alguma coisa.
set -eu

if [ -z "${INTERNAL_SECRET:-}" ]; then
  echo "scheduler: INTERNAL_SECRET vazio — os crons responderiam 401 em silêncio." >&2
  echo "scheduler: confira a chave no .env e suba de novo." >&2
  exit 1
fi

# Constante, não configuração: `app` é o nome do serviço na rede interna do
# compose, e o scheduler não fala com mais nada. A primeira versão disto lia um
# `SCHEDULER_APP_ORIGIN` que o compose nunca repassava e nenhum template
# documentava — controle decorativo, que é pior que controle nenhum: quem o
# encontrasse no código o definiria no `.env` e não veria efeito.
APP_ORIGIN="http://app:3000"

# O crond executa cada linha por `/bin/sh -c`, então o segredo é REAVALIADO pelo
# shell na hora de disparar. Interpolá-lo cru dentro de aspas duplas fazia com
# que um `$` no valor virasse expansão de variável (o header sairia truncado, e
# todo cron responderia 401 em silêncio) e uma crase virasse substituição de
# comando — execução arbitrária a cada minuto. Medido com um segredo hostil: a
# versão com aspas duplas entregava `segrafaelmelgacoredo/Users/rafaelmelgaco…`,
# com o `whoami` EXECUTADO. Aqui o valor vai entre aspas SIMPLES, com as aspas
# simples internas escapadas — dentro delas o sh não interpreta nada.
SEGREDO_SEGURO="$(printf '%s' "$INTERNAL_SECRET" | sed "s/'/'\\\\''/g")"

# minuto|timeout|caminho — uma linha por cron. O caminho vai COMPLETO de
# propósito: o literal `api/v1/cron/<rota>` é o contrato que
# tests/unit/cron-routes-scheduled.test.ts (e mais dois) leem por grep — esse
# teste compara a lista com o diretório app/api/v1/cron, e rota criada sem
# agendamento reprova o CI.
# A agenda do Google entra com DUAS cadências, e elas são diferentes de propósito.
#
# RENOVAÇÃO a cada 10 min: o access_token do Google expira em cerca de 1h, e a
# rodada só renova quem está a menos de 15 min do vencimento. Dez minutos deixa
# pelo menos uma tentativa de folga dentro da janela — a 15 min, um tick atrasado
# já deixaria o token vencer. É barata: só toca conexão perto de expirar, e
# rodada vazia não audita.
#
# SYNC a cada 15 min, e NÃO na mesma cadência. Os custos são diferentes: renovar
# é uma requisição por conexão que está vencendo; sincronizar é uma por
# calendário, sempre. Colar as duas obrigaria a escolher entre renovar raro
# demais (e a agenda morre) ou sincronizar caro demais (e gasta cota do cliente).
#
# ⚠️ E o comentário fica AQUI, fora da string: dentro de CRONS= ele não seria
# comentário, seria DADO — e crase em prosa dentro de aspas duplas o shell
# EXECUTA. Foi o que quebrou o entrypoint na primeira tentativa desta linha.
#
# ENTRADA de NF-e: o tick roda a cada 5 min, mas quem decide se consulta é
# `fiscal_settings.frequencia_minutos` (default 60) + o backoff de 656 gravado
# em `fiscal_entrada_cursor.proxima_tentativa`. O tick curto existe para a
# frequência configurada ser respeitada de verdade; o cursor impede consulta
# repetida e o bloqueio por consumo indevido.
CRONS="
* * * * *|25|api/v1/cron/agent-dispatcher
* * * * *|25|api/v1/cron/followup-flow-worker
* * * * *|45|api/v1/cron/event-log-drain
# Geocodificação automática (0308/frente): lote pequeno porque cada endereço
# custa a cadeia do Nominatim. O dreno tem orçamento próprio e não divide o
# tick com o event_log genérico.
* * * * *|90|api/v1/cron/geocode
* * * * *|25|api/v1/cron/routing-worker
* * * * *|25|api/v1/cron/recover-stuck-messages
* * * * *|45|api/v1/cron/prospecting-drain
* * * * *|60|api/v1/cron/prospecting-send
* * * * *|55|api/v1/cron/expedition-notices
*/5 * * * *|90|api/v1/cron/prospecting-fit
* * * * *|60|api/v1/cron/automatic-sales
*/2 * * * *|120|api/v1/cron/fiscal-drain
*/5 * * * *|120|api/v1/cron/fiscal-entradas-sync
# RTC/IBS-CBS: rotina mensal da alíquota efetiva do Simples via RFB, no dia 1
# às 08:00 UTC. Sem RFB_RTC_ALIQUOTAS_URL a rota responde configurado:false e
# não grava nada; a contadora cadastra a linha pela tela (manual-first).
0 8 1 * *|120|api/v1/cron/fiscal-rtc-aliquotas
*/5 * * * *|25|api/v1/cron/storage-redaction?limit=50
*/5 * * * *|25|api/v1/cron/snooze-watcher
*/10 * * * *|60|api/v1/cron/meu-dia-alertas
*/5 * * * *|25|api/v1/cron/attendant-heartbeat
*/5 * * * *|60|api/v1/cron/webhook-log-retention
*/5 * * * *|45|api/v1/cron/channel-health
*/10 * * * *|60|api/v1/cron/contact-avatars
*/10 * * * *|60|api/v1/cron/agenda-google-refresh
*/15 * * * *|90|api/v1/cron/agenda-google-sync
# A IDA. Cadência mais curta que a volta de propósito: quem marcou pela tela
# espera ver o compromisso no celular dele em minutos, e a ida é barata (só
# manda o que mudou). A volta é cara — varre calendário inteiro — e por isso
# roda a cada 15.
*/5 * * * *|60|api/v1/cron/agenda-google-push
*/15 * * * *|60|api/v1/cron/risk-watcher
*/30 * * * *|60|api/v1/cron/contact-phones
# Relatório diário do dono: o tick é de 10 min, mas o envio só sai a partir das
# 18:00 no fuso da organização e uma vez por dia (daily_report_sends). O tick
# curto dá retry no mesmo dia quando o canal estava fora.
*/10 * * * *|120|api/v1/cron/relatorio-diario
17 * * * *|60|api/v1/cron/contact-proposals-watcher
# 17:00 em Brasília = 20:00 UTC. O scheduler roda com TZ=UTC de propósito
# (todos os outros crons foram escritos nessa régua); mudar o TZ do contêiner
# deslocaria a agenda inteira. O import do Mercos só enfileira: o worker
# dedicado executa, então o timeout de 600s cobre o tick, não o scrape.
0 20 * * *|600|api/v1/cron/mercos-import
# Reconciliação diária às 21:00 UTC, uma hora depois do tick do Mercos. O
# cron SÓ enfileira: o worker coleta o censo e roda a reconciliação SEM
# aplicar. Importar sozinho é decisão do dono, não do agendamento.
0 21 * * *|120|api/v1/cron/mercos-reconciliacao
0 12 * * *|60|api/v1/cron/lgpd-sla-watcher
30 3 * * *|120|api/v1/cron/kb-conversations-batch
15 4 * * *|60|api/v1/cron/sync-model-catalog
40 4 * * *|120|api/v1/cron/data-retention
40 4 * * *|60|api/v1/cron/motorista-app-retencao
# Sentinel (0313): tick de 15 min, mas cada organização só é varrida quando o
# intervalo DELA vence (default 6h, configurável). O executor limita a 3 orgs
# por tick para caber no timeout; rodada vazia não audita.
*/15 * * * *|120|api/v1/cron/sentinel
# Cobrança SaaS: avisos D-3/D-2/D-1 e reconciliacao local x Stripe. Ambos
# only-read na origem; nenhum suspende sem fatura vencida confirmada.
0 6 * * *|120|api/v1/cron/billing-notices
30 6 * * *|120|api/v1/cron/billing-reconcile
"

# CRONTAB_PATH é ponto de injeção do teste (tests/shell/scheduler-entrypoint.test.sh).
# Sem ele este script só seria exercitável dentro de um contêiner — e o único
# artefato executável novo desta entrega ficaria sem gate nenhum, que foi
# exatamente o achado da revisão adversarial.
DESTINO="${CRONTAB_PATH:-/etc/crontabs/root}"

umask 077
: > "$DESTINO"
echo "$CRONS" | while IFS='|' read -r quando timeout rota; do
  [ -n "$rota" ] || continue
  printf '%s curl -fsS -m%s -H '"'"'Authorization: Bearer %s'"'"' "%s/%s" >/dev/null 2>&1\n' \
    "$quando" "$timeout" "$SEGREDO_SEGURO" "$APP_ORIGIN" "$rota" >> "$DESTINO"
done

exec crond -f -l 2
