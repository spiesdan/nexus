/**
 * GET/POST /api/v1/cron/data-retention — issue #261.
 *
 * As duas tabelas que crescem sozinhas numa instalação parada — `job_queue` e
 * `api_audit_log` — não tinham poda nenhuma. Medido no HEAD anterior:
 *
 *     $ grep -rn "from job_queue" lib workers app supabase scripts | grep -i delete
 *     (zero linhas)
 *
 * E a retenção de 5 anos do audit existia só no `COMMENT ON TABLE` e em seis
 * documentos. O plano free do Supabase limita **500 MB de banco**: estas duas
 * estouram antes de qualquer tabela de negócio, e o bloat ainda cobra CPU (715
 * buffers varridos no `count(*)` do claim com zero linhas vivas, issue #260).
 *
 * O que ele faz, e o que deliberadamente NÃO faz:
 *
 *   - chama `fn_podar_fila_de_jobs` e `fn_expurgar_auditoria_vencida` EM LOTES.
 *     Um DELETE grande num banco de cliente trava a tabela e o tempo do lock
 *     cresce com o backlog; lotes de `TAMANHO_DO_LOTE` fecham a transação a cada
 *     rodada e o backlog drena ao longo de vários dias, sem janela de manutenção;
 *   - **não decide o que é podável.** As duas regras (quais status são terminais,
 *     o que ainda tem dono, o piso da retenção) moram DENTRO das funções do
 *     banco, porque lá elas valem para qualquer chamador — inclusive um `psql`
 *     na mão. Este arquivo é só o relógio e o laço;
 *   - **não faz VACUUM.** Espaço liberado por DELETE volta a ser reutilizável
 *     pelo autovacuum, mas só um `VACUUM FULL` (que trava a tabela) o devolve ao
 *     sistema de arquivos. Rodar isso sozinho num banco de cliente, de
 *     madrugada, sem ninguém olhando, é pior que a cota apertada. O runbook
 *     `docs/runbooks/custo-e-cota-do-supabase.md` traz o comando para quem
 *     decidir pagar o lock;
 *   - **não audita rodada vazia.** Varredura que não apagou nada não é mutação
 *     (mesmo critério do snooze-watcher, do followup-flow-worker e do
 *     recover-stuck-messages). Um cron diário que auditasse sempre seria mais
 *     uma fonte do problema que ele existe para resolver. A ÚNICA exceção é a
 *     rodada que FALHOU: sem ela, uma poda que parou de funcionar num clone
 *     ficaria idêntica, na trilha, a uma poda sem nada a fazer.
 *
 * O laço de retorno desta peça é a própria trilha. `retention.sweep_run` aparece
 * no painel de auditoria (o código vem de `AUDIT_ACTIONS`, então entra no filtro
 * sozinho), e o runbook `docs/runbooks/custo-e-cota-do-supabase.md` §4.1 ensina
 * o comando que separa "não havia nada vencido" de "o cron não está rodando" —
 * as duas leituras possíveis da ausência de linhas, que sem isso se confundem.
 *
 * Auth: mesmo contrato dos demais crons (Bearer INTERNAL_CRON_SECRET|
 * INTERNAL_SECRET, fail-closed).
 *
 * NOTA DE DEPLOY: não há `vercel.json` neste repo (self-host). O agendamento
 * vive no serviço `scheduler` (docker/scheduler/entrypoint.sh), diário.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  RETENCAO_APROVACOES_IA_DIAS_PADRAO,
  RETENCAO_APROVACOES_IA_DIAS_PISO,
  RETENCAO_AUDITORIA_DIAS_PADRAO,
  RETENCAO_AUDITORIA_DIAS_PISO,
  RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO,
  RETENCAO_ESPELHO_AGENDA_DIAS_PISO,
  RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PADRAO,
  RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PISO,
  RETENCAO_EXPEDICAO_SSO_DIAS_PADRAO,
  RETENCAO_EXPEDICAO_SSO_DIAS_PISO,
  RETENCAO_FILA_DIAS_PADRAO,
  RETENCAO_FILA_DIAS_PISO,
  RETENCAO_TELEMETRIA_IA_DIAS_PADRAO,
  RETENCAO_TELEMETRIA_IA_DIAS_PISO,
  interpretarRetencao,
} from "@/lib/retencao/politica";
import { expurgarLoteArquivosExpedicao } from "@/lib/expedicao-bff/expurgo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Linhas por transação. Pequeno o bastante para o lock não ser sentido por quem
 * está usando o sistema, grande o bastante para drenar um backlog de anos em
 * poucos dias de rodadas.
 */
export const TAMANHO_DO_LOTE = 1000;

/**
 * Teto de lotes POR TABELA e por invocação. Sem ele, a primeira rodada numa
 * instalação antiga tentaria apagar tudo de uma vez e seguraria a conexão do
 * cron (timeout de 120 s no crontab) até o `curl` desistir — deixando a
 * transação do último lote para o servidor abortar sozinho.
 */
export const MAX_LOTES = 20;

export interface ResultadoDaRetencao {
  jobs_apagados: number;
  auditoria_apagada: number;
  lotes_fila: number;
  lotes_auditoria: number;
  /** O último lote veio cheio e o teto foi atingido: sobrou trabalho para amanhã. */
  fila_tem_resto: boolean;
  auditoria_tem_resto: boolean;
  /** Os nonces de OAuth do Google já queimados (migration 0190). */
  nonces_apagados: number;
  /** Amostras de API além dos 7 dias do SLO (migration 0330). */
  metricas_apagadas: number;
  /** O espelho da agenda conectada — cache com prazo (migration 0187). */
  espelho_apagado: number;
  lotes_espelho: number;
  espelho_tem_resto: boolean;
  /**
   * P-1 (Plano 04): derivados de IA e logs com prazo — poda admin client em
   * lotes por idade (decisão documentada em docs/architecture/retencao-pii-ia.md:
   * varredura global por idade, sem seletor de tenant, mesmo modelo da captação).
   */
  knowledge_searches_apagadas: number;
  lotes_knowledge_searches: number;
  knowledge_searches_tem_resto: boolean;
  flywheel_apagados: number;
  lotes_flywheel: number;
  flywheel_tem_resto: boolean;
  /** idempotency_keys expiradas (TTL 24h do helper) — poda por expires_at. */
  idempotency_keys_apagadas: number;
  lotes_idempotency_keys: number;
  idempotency_keys_tem_resto: boolean;
  /** Expurgo L5 do SSO da Expedição (0399): jti/sessões com expira_em vencido. */
  expedicao_sso_apagados: number;
  lotes_expedicao_sso: number;
  expedicao_sso_tem_resto: boolean;
  retencao_expedicao_sso_dias: number;
  /** Expurgo L5 dos tokens curtos Fleetbase do BFF (0400/A-03b). */
  expedicao_bff_tokens_apagados: number;
  lotes_expedicao_bff_tokens: number;
  expedicao_bff_tokens_tem_resto: boolean;
  retencao_expedicao_bff_tokens_dias: number;
  /** Expurgo L5 dos arquivos/provas do BFF (0400/C-04): objeto+metadado. */
  expedicao_bff_arquivos_removidos: number;
  lotes_expedicao_bff_arquivos: number;
  expedicao_bff_arquivos_tem_resto: boolean;
  /** agent_step_approvals: pendentes expirados (24h) e linhas resumidas (30d). */
  aprovacoes_expiradas: number;
  aprovacoes_apagadas: number;
  lotes_aprovacoes: number;
  aprovacoes_tem_resto: boolean;
  retencao_fila_dias: number;
  retencao_auditoria_dias: number;
  retencao_espelho_dias: number;
  retencao_telemetria_ia_dias: number;
  retencao_aprovacoes_ia_dias: number;
  /** Avisos de configuração — nunca ausentes em silêncio quando existem. */
  avisos: string[];
}

export type TabelaPorIdade =
  | "knowledge_searches"
  | "flywheel_judge_verdicts"
  | "flywheel_distiller_proposals"
  | "idempotency_keys"
  | "agent_step_approvals";

export type ColunaPorIdade = "created_at" | "judged_at" | "proposed_at" | "expires_at" | "requested_at";

/** Só a superfície que este cron usa — o teste injeta uma implementação. */
export interface PodaDb {
  rpc(
    nome:
      | "fn_podar_fila_de_jobs"
      | "fn_expurgar_auditoria_vencida"
      | "fn_expurgar_espelho_da_agenda"
      | "fn_expurgar_nonces_de_oauth"
      | "fn_api_metricas_expurgar"
      | "fn_expedicao_sso_expurgar"
      | "fn_expedicao_bff_tokens_expurgar",
    args: { p_retencao_dias: number; p_limite: number },
  ): Promise<{ data: number | null; error: { message: string } | null }>;
  /**
   * Delete em lote por idade (admin client). Sem filtro de organização de
   * propósito: é poda de instalação por idade, não apagador dirigido a tenant;
   * a decisão está em docs/architecture/retencao-pii-ia.md.
   */
  apagarLotes(args: {
    tabela: TabelaPorIdade;
    coluna: ColunaPorIdade;
    corteIso: string;
    limite: number;
  }): Promise<{ apagadas: number; error: { message: string } | null }>;
  /**
   * Expurgo L5 dos arquivos/provas do BFF (0400/C-04): remove objeto do bucket
   * privado + metadado de `expedicao_bff_arquivos` com `expira_em <= agoraIso`.
   */
  expurgarArquivosExpedicao(args: {
    agoraIso: string;
    limite: number;
  }): Promise<{ removidos: number; error: { message: string } | null }>;
  /**
   * agent_step_approvals: marca `pending` com `expires_at < agora` como
   * `expired` (decided_at=agora, args={}) em lote. Nunca executa nada.
   */
  expirarAprovacoesVencidas(args: {
    agoraIso: string;
    limite: number;
  }): Promise<{ expiradas: number; error: { message: string } | null }>;
}

async function drenar(
  db: PodaDb,
  nome:
    | "fn_podar_fila_de_jobs"
    | "fn_expurgar_auditoria_vencida"
    | "fn_expurgar_espelho_da_agenda"
    | "fn_expurgar_nonces_de_oauth"
    | "fn_api_metricas_expurgar"
    | "fn_expedicao_sso_expurgar"
    | "fn_expedicao_bff_tokens_expurgar",
  dias: number,
): Promise<{ apagadas: number; lotes: number; temResto: boolean }> {
  let apagadas = 0;
  let lotes = 0;
  for (let i = 0; i < MAX_LOTES; i += 1) {
    const { data, error } = await db.rpc(nome, {
      p_retencao_dias: dias,
      p_limite: TAMANHO_DO_LOTE,
    });
    if (error) throw new Error(`${nome}: ${error.message}`);
    const n = data ?? 0;
    lotes += 1;
    apagadas += n;
    // Lote incompleto = a ponta velha acabou. Encerra sem gastar mais uma ida
    // ao banco só para ouvir zero.
    if (n < TAMANHO_DO_LOTE) return { apagadas, lotes, temResto: false };
  }
  return { apagadas, lotes, temResto: true };
}

async function drenarIdade(
  db: PodaDb,
  tabela: TabelaPorIdade,
  coluna: ColunaPorIdade,
  corteIso: string,
): Promise<{ apagadas: number; lotes: number; temResto: boolean }> {
  let apagadas = 0;
  let lotes = 0;
  for (let i = 0; i < MAX_LOTES; i += 1) {
    const { apagadas: n, error } = await db.apagarLotes({
      tabela,
      coluna,
      corteIso,
      limite: TAMANHO_DO_LOTE,
    });
    if (error) throw new Error(`apagarLotes(${tabela}): ${error.message}`);
    lotes += 1;
    apagadas += n;
    if (n < TAMANHO_DO_LOTE) return { apagadas, lotes, temResto: false };
  }
  return { apagadas, lotes, temResto: true };
}

async function drenarArquivosExpedicao(
  db: PodaDb,
  agoraIso: string,
): Promise<{ removidos: number; lotes: number; temResto: boolean }> {
  let removidos = 0;
  let lotes = 0;
  for (let i = 0; i < MAX_LOTES; i += 1) {
    const { removidos: n, error } = await db.expurgarArquivosExpedicao({
      agoraIso,
      limite: TAMANHO_DO_LOTE,
    });
    if (error) throw new Error(`expurgarArquivosExpedicao: ${error.message}`);
    lotes += 1;
    removidos += n;
    if (n < TAMANHO_DO_LOTE) return { removidos, lotes, temResto: false };
  }
  return { removidos, lotes, temResto: true };
}

async function expirarAprovacoesPendentes(db: PodaDb, agoraIso: string): Promise<number> {
  let expiradas = 0;
  for (let i = 0; i < MAX_LOTES; i += 1) {
    const r = await db.expirarAprovacoesVencidas({ agoraIso, limite: TAMANHO_DO_LOTE });
    if (r.error) throw new Error(`expirarAprovacoesVencidas: ${r.error.message}`);
    expiradas += r.expiradas;
    if (r.expiradas < TAMANHO_DO_LOTE) break;
  }
  return expiradas;
}

/**
 * Separado do handler HTTP para o teste exercitar a REGRA (o laço de lotes, o
 * teto, o corte no lote incompleto) sem montar request/auth — mesmo desenho de
 * `recoverStuckMessages`.
 */
export async function podarHistorico(
  db: PodaDb,
  ambiente: {
    JOB_QUEUE_RETENTION_DAYS?: string;
    AUDIT_LOG_RETENTION_DAYS?: string;
    CALENDAR_MIRROR_RETENTION_DAYS?: string;
    AI_TELEMETRY_RETENTION_DAYS?: string;
    AGENT_APPROVALS_RETENTION_DAYS?: string;
    EXPEDICAO_SSO_RETENTION_DAYS?: string;
    EXPEDICAO_BFF_TOKENS_RETENTION_DAYS?: string;
  },
): Promise<ResultadoDaRetencao> {
  const fila = interpretarRetencao(ambiente.JOB_QUEUE_RETENTION_DAYS, {
    chave: "JOB_QUEUE_RETENTION_DAYS",
    padrao: RETENCAO_FILA_DIAS_PADRAO,
    piso: RETENCAO_FILA_DIAS_PISO,
  });
  const auditoria = interpretarRetencao(ambiente.AUDIT_LOG_RETENTION_DAYS, {
    chave: "AUDIT_LOG_RETENTION_DAYS",
    padrao: RETENCAO_AUDITORIA_DIAS_PADRAO,
    piso: RETENCAO_AUDITORIA_DIAS_PISO,
  });

  const espelho = interpretarRetencao(ambiente.CALENDAR_MIRROR_RETENTION_DAYS, {
    chave: "CALENDAR_MIRROR_RETENTION_DAYS",
    padrao: RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO,
    piso: RETENCAO_ESPELHO_AGENDA_DIAS_PISO,
  });
  const telemetria = interpretarRetencao(ambiente.AI_TELEMETRY_RETENTION_DAYS, {
    chave: "AI_TELEMETRY_RETENTION_DAYS",
    padrao: RETENCAO_TELEMETRIA_IA_DIAS_PADRAO,
    piso: RETENCAO_TELEMETRIA_IA_DIAS_PISO,
  });
  const aprovacoes = interpretarRetencao(ambiente.AGENT_APPROVALS_RETENTION_DAYS, {
    chave: "AGENT_APPROVALS_RETENTION_DAYS",
    padrao: RETENCAO_APROVACOES_IA_DIAS_PADRAO,
    piso: RETENCAO_APROVACOES_IA_DIAS_PISO,
  });
  const sso = interpretarRetencao(ambiente.EXPEDICAO_SSO_RETENTION_DAYS, {
    chave: "EXPEDICAO_SSO_RETENTION_DAYS",
    padrao: RETENCAO_EXPEDICAO_SSO_DIAS_PADRAO,
    piso: RETENCAO_EXPEDICAO_SSO_DIAS_PISO,
  });
  const bffTokens = interpretarRetencao(ambiente.EXPEDICAO_BFF_TOKENS_RETENTION_DAYS, {
    chave: "EXPEDICAO_BFF_TOKENS_RETENTION_DAYS",
    padrao: RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PADRAO,
    piso: RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PISO,
  });

  const jobs = await drenar(db, "fn_podar_fila_de_jobs", fila.dias);
  const linhas = await drenar(db, "fn_expurgar_auditoria_vencida", auditoria.dias);
  const eventos = await drenar(db, "fn_expurgar_espelho_da_agenda", espelho.dias);
  // Quarta poda: os nonces de OAuth já queimados. O `state` vale dez minutos,
  // então um dia é folga de duas ordens de grandeza — e sem esta linha a tabela
  // cresceria para sempre, uma linha por conexão tentada, num produto que se
  // instala e ninguém monitora.
  const nonces = await drenar(db, "fn_expurgar_nonces_de_oauth", 1);
  // Série de API: o SLO olha 7 dias; a poda mantém exatamente a janela e nada
  // além dela. Piso de 7 está no corpo da função.
  const metricas = await drenar(db, "fn_api_metricas_expurgar", 7);
  // L5 do SSO da Expedição (0399): jti/sessões vencidos além do prazo, em lotes.
  const ssoExpedicao = await drenar(db, "fn_expedicao_sso_expurgar", sso.dias);
  // L5 dos tokens curtos Fleetbase do BFF (0400/A-03b).
  const bffTokensExpurgados = await drenar(
    db,
    "fn_expedicao_bff_tokens_expurgar",
    bffTokens.dias,
  );

  // P-1 (Plano 04): derivados de IA/logs com prazo. Admin client em lotes por
  // idade; a varredura é global por idade (não escolhe tenant) e a decisão
  // está em docs/architecture/retencao-pii-ia.md. `api_audit_log` NÃO é tocado
  // aqui (permanece a poda de 5 anos/piso 90 via RPC acima).
  const agora = new Date();
  const agoraIso = agora.toISOString();
  const corteTelemetria = new Date(
    agora.getTime() - telemetria.dias * 86_400_000,
  ).toISOString();
  const corteAprovacoes = new Date(
    agora.getTime() - aprovacoes.dias * 86_400_000,
  ).toISOString();

  const ks = await drenarIdade(db, "knowledge_searches", "created_at", corteTelemetria);
  const fv = await drenarIdade(db, "flywheel_judge_verdicts", "judged_at", corteTelemetria);
  const fp = await drenarIdade(db, "flywheel_distiller_proposals", "proposed_at", corteTelemetria);
  const ikeys = await drenarIdade(db, "idempotency_keys", "expires_at", agoraIso);
  const aprovExpiradas = await expirarAprovacoesPendentes(db, agoraIso);
  const aprovApagadas = await drenarIdade(
    db,
    "agent_step_approvals",
    "requested_at",
    corteAprovacoes,
  );
  // L5 dos arquivos/provas do BFF (0400/C-04): objeto do bucket privado + metadado.
  const bffArquivosExpurgados = await drenarArquivosExpedicao(db, agoraIso);

  return {
    jobs_apagados: jobs.apagadas,
    auditoria_apagada: linhas.apagadas,
    espelho_apagado: eventos.apagadas,
    nonces_apagados: nonces.apagadas,
    metricas_apagadas: metricas.apagadas,
    expedicao_sso_apagados: ssoExpedicao.apagadas,
    lotes_expedicao_sso: ssoExpedicao.lotes,
    expedicao_sso_tem_resto: ssoExpedicao.temResto,
    retencao_expedicao_sso_dias: sso.dias,
    expedicao_bff_tokens_apagados: bffTokensExpurgados.apagadas,
    lotes_expedicao_bff_tokens: bffTokensExpurgados.lotes,
    expedicao_bff_tokens_tem_resto: bffTokensExpurgados.temResto,
    retencao_expedicao_bff_tokens_dias: bffTokens.dias,
    expedicao_bff_arquivos_removidos: bffArquivosExpurgados.removidos,
    lotes_expedicao_bff_arquivos: bffArquivosExpurgados.lotes,
    expedicao_bff_arquivos_tem_resto: bffArquivosExpurgados.temResto,
    knowledge_searches_apagadas: ks.apagadas,
    lotes_knowledge_searches: ks.lotes,
    knowledge_searches_tem_resto: ks.temResto,
    flywheel_apagados: fv.apagadas + fp.apagadas,
    lotes_flywheel: fv.lotes + fp.lotes,
    flywheel_tem_resto: fv.temResto || fp.temResto,
    idempotency_keys_apagadas: ikeys.apagadas,
    lotes_idempotency_keys: ikeys.lotes,
    idempotency_keys_tem_resto: ikeys.temResto,
    aprovacoes_expiradas: aprovExpiradas,
    aprovacoes_apagadas: aprovApagadas.apagadas,
    lotes_aprovacoes: aprovApagadas.lotes,
    aprovacoes_tem_resto: aprovApagadas.temResto,
    lotes_fila: jobs.lotes,
    lotes_auditoria: linhas.lotes,
    lotes_espelho: eventos.lotes,
    fila_tem_resto: jobs.temResto,
    auditoria_tem_resto: linhas.temResto,
    espelho_tem_resto: eventos.temResto,
    retencao_fila_dias: fila.dias,
    retencao_auditoria_dias: auditoria.dias,
    retencao_espelho_dias: espelho.dias,
    retencao_telemetria_ia_dias: telemetria.dias,
    retencao_aprovacoes_ia_dias: aprovacoes.dias,
    avisos: [
      fila.aviso,
      auditoria.aviso,
      espelho.aviso,
      telemetria.aviso,
      aprovacoes.aviso,
      sso.aviso,
      bffTokens.aviso,
    ].filter((a): a is string => a !== null),
  };
}

/**
 * A rodada mexeu em alguma coisa? É o que decide se ela ocupa uma linha de
 * auditoria. Exportada para o teste medir as DUAS direções — "não audita quando
 * não fez nada" sozinho é satisfeito por um cron que nunca audita.
 */
export function houveEfeito(resultado: ResultadoDaRetencao): boolean {
  return (
    resultado.jobs_apagados > 0 ||
    resultado.auditoria_apagada > 0 ||
    // A terceira conta: sem ela, uma rodada que só podou o espelho apagaria
    // linhas e não deixaria registro — e o CLAUDE.md manda auditar QUANDO HÁ
    // EFEITO, não parar de auditar.
    resultado.espelho_apagado > 0 ||
    // A quarta, pela MESMA razão, e ela quase entrou sem: acrescentei a poda de
    // nonces ao laço e ao retorno e esqueci desta linha. O comentário acima
    // descrevia exatamente o defeito que eu estava criando um parágrafo abaixo.
    resultado.nonces_apagados > 0 ||
    resultado.metricas_apagadas > 0 ||
    // P-1: cada poda nova com efeito entra aqui — rodada que apagou/expirou
    // algo sem linha em audit seria encolhimento silencioso.
    resultado.knowledge_searches_apagadas > 0 ||
    resultado.flywheel_apagados > 0 ||
    resultado.idempotency_keys_apagadas > 0 ||
    resultado.aprovacoes_expiradas > 0 ||
    resultado.aprovacoes_apagadas > 0 ||
    resultado.expedicao_sso_apagados > 0 ||
    resultado.expedicao_bff_tokens_apagados > 0 ||
    resultado.expedicao_bff_arquivos_removidos > 0
  );
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const auth = req.headers.get("authorization") ?? "";
  const provided = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  if (accepted.length === 0 || !provided || !accepted.includes(provided)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let resultado: ResultadoDaRetencao;
  try {
    const admin = createAdminClient();
    // As duas funções são novas e não estão em `lib/database.types.ts` (gerado a
    // partir de um projeto Supabase vivo) — mesmo tratamento que
    // `recover-stuck-messages` dá a `emit_event`.
    const db: PodaDb = {
      async rpc(nome, args) {
        const { data, error } = await admin.rpc(nome as never, args as never);
        return { data: typeof data === "number" ? data : null, error };
      },
      async apagarLotes({ tabela, corteIso, limite }) {
        switch (tabela) {
          case "knowledge_searches": {
            const { data, error } = await admin
              .from("knowledge_searches")
              .delete()
              .lt("created_at", corteIso)
              .select("id")
              .limit(limite);
            return { apagadas: (data ?? []).length, error };
          }
          case "flywheel_judge_verdicts": {
            const { data, error } = await admin
              .from("flywheel_judge_verdicts")
              .delete()
              .lt("judged_at", corteIso)
              .select("id")
              .limit(limite);
            return { apagadas: (data ?? []).length, error };
          }
          case "flywheel_distiller_proposals": {
            const { data, error } = await admin
              .from("flywheel_distiller_proposals")
              .delete()
              .lt("proposed_at", corteIso)
              .select("id")
              .limit(limite);
            return { apagadas: (data ?? []).length, error };
          }
          case "idempotency_keys": {
            const { data, error } = await admin
              .from("idempotency_keys")
              .delete()
              .lt("expires_at", corteIso)
              .select("id")
              .limit(limite);
            return { apagadas: (data ?? []).length, error };
          }
          case "agent_step_approvals": {
            // Tabela nova (0393) ainda não está em lib/database.types.ts gerado;
            // cliente frouxo só nesta chamada, com filtro de idade explícito.
            const solto = admin as unknown as {
              from(t: string): {
                delete(): {
                  lt(c: string, v: string): {
                    select(c: string): {
                      limit(n: number): PromiseLike<{
                        data: unknown[] | null;
                        error: { message: string } | null;
                      }>;
                    };
                  };
                };
              };
            };
            const { data, error } = await (solto
              .from("agent_step_approvals")
              .delete()
              .lt("requested_at", corteIso)
              .select("id")
              .limit(limite) as unknown as Promise<{
              data: unknown[] | null;
              error: { message: string } | null;
            }>);
            return { apagadas: (data ?? []).length, error };
          }
          default: {
            const _exaustivo: never = tabela;
            return { apagadas: 0, error: { message: `tabela desconhecida: ${String(_exaustivo)}` } };
          }
        }
      },
      async expurgarArquivosExpedicao({ agoraIso, limite }) {
        const solto = admin as unknown as {
          from(t: string): {
            select(c: string): {
              lte(c: string, v: string): {
                order(c: string, opts: { ascending: boolean }): {
                  limit(n: number): PromiseLike<{
                    data: Array<{ id: string; bucket: string; storage_path: string }> | null;
                    error: { message: string } | null;
                  }>;
                };
              };
            };
            delete(): {
              in(c: string, v: string[]): {
                select(c: string): PromiseLike<{
                  data: unknown[] | null;
                  error: { message: string } | null;
                }>;
              };
            };
          };
          storage: {
            from(bucket: string): {
              remove(paths: string[]): PromiseLike<{ error: { message: string } | null }>;
            };
          };
        };
        return expurgarLoteArquivosExpedicao(
          {
            async listarVencidos(agora, lim) {
              const { data, error } = await solto
                .from("expedicao_bff_arquivos")
                .select("id, bucket, storage_path")
                .lte("expira_em", agora)
                .order("expira_em", { ascending: true })
                .limit(lim);
              return { data, error };
            },
            async removerObjetos(bucket, paths) {
              const { error } = await solto.storage.from(bucket).remove(paths);
              return { error };
            },
            async apagarMetadados(ids) {
              const { data, error } = await solto
                .from("expedicao_bff_arquivos")
                .delete()
                .in("id", ids)
                .select("id");
              if (error) return { error };
              if ((data ?? []).length !== ids.length) {
                return { error: { message: "expedicao_bff_arquivos: metadados nao apagados" } };
              }
              return { error: null };
            },
          },
          { agoraIso, limite },
        );
      },
      async expirarAprovacoesVencidas({ agoraIso, limite }) {
        const solto = admin as unknown as {
          from(t: string): {
            select(c: string): {
              eq(c: string, v: unknown): {
                lt(c: string, v: string): {
                  limit(n: number): PromiseLike<{
                    data: Array<{ id: string }> | null;
                    error: { message: string } | null;
                  }>;
                };
              };
            };
            update(v: Record<string, unknown>): {
              in(c: string, v: string[]): {
                eq(c: string, v: unknown): {
                  select(c: string): PromiseLike<{
                    data: unknown[] | null;
                    error: { message: string } | null;
                  }>;
                };
              };
            };
          };
        };
        const { data: vencidas, error } = await (solto
          .from("agent_step_approvals")
          .select("id")
          .eq("status", "pending")
          .lt("expires_at", agoraIso)
          .limit(limite) as unknown as Promise<{
          data: Array<{ id: string }> | null;
          error: { message: string } | null;
        }>);
        if (error) return { expiradas: 0, error };
        const ids = (vencidas ?? []).map((r) => r.id);
        if (ids.length === 0) return { expiradas: 0, error: null };
        const { data: atualizadas, error: upErr } = await (solto
          .from("agent_step_approvals")
          .update({ status: "expired", decided_at: agoraIso, args: {} })
          .in("id", ids)
          .eq("status", "pending")
          .select("id") as unknown as Promise<{
          data: unknown[] | null;
          error: { message: string } | null;
        }>);
        if (upErr) return { expiradas: 0, error: upErr };
        return { expiradas: (atualizadas ?? []).length, error: null };
      },
    };
    resultado = await podarHistorico(db, {
      JOB_QUEUE_RETENTION_DAYS: env.JOB_QUEUE_RETENTION_DAYS,
      AUDIT_LOG_RETENTION_DAYS: env.AUDIT_LOG_RETENTION_DAYS,
      AI_TELEMETRY_RETENTION_DAYS: env.AI_TELEMETRY_RETENTION_DAYS,
      AGENT_APPROVALS_RETENTION_DAYS: env.AGENT_APPROVALS_RETENTION_DAYS,
      EXPEDICAO_SSO_RETENTION_DAYS: env.EXPEDICAO_SSO_RETENTION_DAYS,
      EXPEDICAO_BFF_TOKENS_RETENTION_DAYS: env.EXPEDICAO_BFF_TOKENS_RETENTION_DAYS,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[data-retention] poda falhou", { error: detail, requestId });
    // A falha ENTRA na trilha, e é o único caso em que uma rodada que não apagou
    // nada audita. É o laço de retorno desta peça: sem esta linha, uma poda que
    // parou de funcionar — grants que não vieram no `update.sh` de um clone,
    // função ausente — seria indistinguível de uma poda que não tinha nada a
    // fazer, e o único sinal viveria num `logger.error` dentro do contêiner,
    // atrás de um `curl` que manda tudo para /dev/null. Teto de 1 linha/dia.
    void audit({
      action: "retention.sweep_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { falhou: true, erro: detail.slice(0, 300) },
      requestId,
    });
    return fail("internal_error", "Failed to prune history.", 500, { requestId });
  }

  for (const aviso of resultado.avisos) {
    logger.warn("[data-retention] configuração de retenção ajustada", { aviso, requestId });
  }

  // Ver o cabeçalho: rodada que não apagou nada não é mutação. E rodada que
  // apagou SEMPRE deixa rastro — é isto que impede o expurgo do audit de ser
  // encolhimento silencioso da trilha.
  if (houveEfeito(resultado)) {
    void audit({
      action: "retention.sweep_run",
      organizationId: null,
      bypassedRls: true,
      metadata: resultado as unknown as Record<string, unknown>,
      requestId,
    });
  }

  return ok(resultado, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
