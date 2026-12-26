/**
 * P-1 (T4-11) — retenção de PII/telemetria de IA e fila de aprovação:
 *  - constantes/pisos novos (180d telemetria, 30d aprovações), prazos legais
 *    existentes intactos;
 *  - cutoffs e lotes corretos no cron (`knowledge_searches`,
 *    `flywheel_judge_verdicts`, `flywheel_distiller_proposals`,
 *    `idempotency_keys`, `agent_step_approvals`);
 *  - pendente vencido expira (args {}), linha resumida >30d é podada;
 *  - `houveEfeito` considera todas as podas novas;
 *  - `api_audit_log` NÃO é tocado por esta via (mantém RPC de 5 anos/piso 90);
 *  - política documentada cobre todos os artefatos da spec §9.1.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  MAX_LOTES,
  TAMANHO_DO_LOTE,
  houveEfeito,
  podarHistorico,
  type PodaDb,
  type ResultadoDaRetencao,
  type TabelaPorIdade,
} from "@/app/api/v1/cron/data-retention/route";
import {
  PRAZO_APROVACAO_PENDENTE_HORAS,
  RETENCAO_APROVACOES_IA_DIAS_PADRAO,
  RETENCAO_APROVACOES_IA_DIAS_PISO,
  RETENCAO_AUDITORIA_DIAS_PADRAO,
  RETENCAO_AUDITORIA_DIAS_PISO,
  RETENCAO_CAPTACAO_DIAS_PADRAO,
  RETENCAO_CAPTACAO_DIAS_PISO,
  RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO,
  RETENCAO_ESPELHO_AGENDA_DIAS_PISO,
  RETENCAO_FILA_DIAS_PADRAO,
  RETENCAO_FILA_DIAS_PISO,
  RETENCAO_TELEMETRIA_IA_DIAS_PADRAO,
  RETENCAO_TELEMETRIA_IA_DIAS_PISO,
  interpretarRetencao,
} from "@/lib/retencao/politica";

interface ChamadaIdade {
  tabela: TabelaPorIdade;
  coluna: string;
  corteIso: string;
  limite: number;
}

function dbFake(opts: {
  respostas?: Partial<Record<TabelaPorIdade, number[]>>;
  expiradas?: number[];
  erroEm?: TabelaPorIdade | "expirar";
} = {}) {
  const idade: ChamadaIdade[] = [];
  const expirar: Array<{ agoraIso: string; limite: number }> = [];
  const filas = Object.fromEntries(
    Object.entries(opts.respostas ?? {}).map(([k, v]) => [k, [...(v as number[])]]),
  ) as Record<string, number[]>;
  const exp = [...(opts.expiradas ?? [])];
  const db: PodaDb = {
    async rpc() {
      return { data: 0, error: null };
    },
    async apagarLotes(args) {
      idade.push({ tabela: args.tabela, coluna: args.coluna, corteIso: args.corteIso, limite: args.limite });
      if (opts.erroEm === args.tabela) return { apagadas: 0, error: { message: "db down" } };
      const f = filas[args.tabela] ?? [];
      return { apagadas: f.shift() ?? 0, error: null };
    },
    async expirarAprovacoesVencidas(args) {
      expirar.push(args);
      if (opts.erroEm === "expirar") return { expiradas: 0, error: { message: "db down" } };
      return { expiradas: exp.shift() ?? 0, error: null };
    },
    async expurgarArquivosExpedicao() {
      return { removidos: 0, error: null };
    },
  };
  return { db, idade, expirar };
}

function diasAtras(iso: string): number {
  return Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

describe("P-1 — política de retenção de derivados de IA", () => {
  it("prazos novos: telemetria 180d (piso 30) e aprovações 30d (piso 30); pendente 24h", () => {
    expect(RETENCAO_TELEMETRIA_IA_DIAS_PADRAO).toBe(180);
    expect(RETENCAO_TELEMETRIA_IA_DIAS_PISO).toBe(30);
    expect(RETENCAO_APROVACOES_IA_DIAS_PADRAO).toBe(30);
    expect(RETENCAO_APROVACOES_IA_DIAS_PISO).toBe(30);
    expect(PRAZO_APROVACAO_PENDENTE_HORAS).toBe(24);
  });

  it("prazos legais existentes permanecem intactos", () => {
    expect(RETENCAO_FILA_DIAS_PADRAO).toBe(90);
    expect(RETENCAO_FILA_DIAS_PISO).toBe(7);
    expect(RETENCAO_AUDITORIA_DIAS_PADRAO).toBe(1825);
    expect(RETENCAO_AUDITORIA_DIAS_PISO).toBe(90);
    expect(RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO).toBe(90);
    expect(RETENCAO_ESPELHO_AGENDA_DIAS_PISO).toBe(7);
    expect(RETENCAO_CAPTACAO_DIAS_PADRAO).toBe(365);
    expect(RETENCAO_CAPTACAO_DIAS_PISO).toBe(30);
  });

  it("interpretarRetencao: default seguro, piso elevado com aviso e inválido não derruba", () => {
    expect(
      interpretarRetencao(undefined, { chave: "AI_TELEMETRY_RETENTION_DAYS", padrao: 180, piso: 30 }),
    ).toEqual({ dias: 180, aviso: null });
    const abaixo = interpretarRetencao("1", { chave: "AI_TELEMETRY_RETENTION_DAYS", padrao: 180, piso: 30 });
    expect(abaixo.dias).toBe(30);
    expect(abaixo.aviso).toContain("piso");
    const invalido = interpretarRetencao("lixo", {
      chave: "AGENT_APPROVALS_RETENTION_DAYS",
      padrao: 30,
      piso: 30,
    });
    expect(invalido.dias).toBe(30);
    expect(invalido.aviso).toContain("AGENT_APPROVALS_RETENTION_DAYS");
  });
});

describe("P-1 — podarHistorico aplica os prazos novos em lotes", () => {
  it("usa os cutoffs padrão: 180d para telemetria, agora para expires_at, 30d para aprovações", async () => {
    const { db, idade, expirar } = dbFake();
    const r = await podarHistorico(db, {});
    expect(r.retencao_telemetria_ia_dias).toBe(180);
    expect(r.retencao_aprovacoes_ia_dias).toBe(30);
    expect(r.avisos).toEqual([]);

    const porTabela = new Map(idade.map((c) => [c.tabela, c]));
    expect(idade.map((c) => c.tabela)).toEqual([
      "knowledge_searches",
      "flywheel_judge_verdicts",
      "flywheel_distiller_proposals",
      "idempotency_keys",
      "agent_step_approvals",
    ]);
    expect(idade.map((c) => c.tabela)).not.toContain("api_audit_log");
    expect(porTabela.get("knowledge_searches")).toMatchObject({ coluna: "created_at", limite: TAMANHO_DO_LOTE });
    expect(porTabela.get("flywheel_judge_verdicts")).toMatchObject({ coluna: "judged_at" });
    expect(porTabela.get("flywheel_distiller_proposals")).toMatchObject({ coluna: "proposed_at" });
    expect(porTabela.get("idempotency_keys")).toMatchObject({ coluna: "expires_at" });
    expect(porTabela.get("agent_step_approvals")).toMatchObject({ coluna: "requested_at" });
    expect(diasAtras(porTabela.get("knowledge_searches")!.corteIso)).toBe(180);
    expect(diasAtras(porTabela.get("flywheel_judge_verdicts")!.corteIso)).toBe(180);
    expect(diasAtras(porTabela.get("flywheel_distiller_proposals")!.corteIso)).toBe(180);
    expect(diasAtras(porTabela.get("agent_step_approvals")!.corteIso)).toBe(30);
    expect(diasAtras(porTabela.get("idempotency_keys")!.corteIso)).toBeLessThanOrEqual(1);
    expect(expirar).toHaveLength(1);
    expect(expirar[0]!.limite).toBe(TAMANHO_DO_LOTE);
    expect(r).toMatchObject({
      knowledge_searches_apagadas: 0,
      flywheel_apagados: 0,
      idempotency_keys_apagadas: 0,
      aprovacoes_expiradas: 0,
      aprovacoes_apagadas: 0,
    });
  });

  it("eleva knobs abaixo do piso com aviso e usa o piso nos cutoffs", async () => {
    const { db, idade } = dbFake();
    const r = await podarHistorico(db, {
      AI_TELEMETRY_RETENTION_DAYS: "1",
      AGENT_APPROVALS_RETENTION_DAYS: "5",
    });
    expect(r.retencao_telemetria_ia_dias).toBe(30);
    expect(r.retencao_aprovacoes_ia_dias).toBe(30);
    expect(r.avisos).toHaveLength(2);
    const ks = idade.find((c) => c.tabela === "knowledge_searches")!;
    expect(diasAtras(ks.corteIso)).toBe(30);
  });

  it("soma contagens e respeita o teto de lotes com tem_resto", async () => {
    const cheios = Array.from({ length: MAX_LOTES + 2 }, () => TAMANHO_DO_LOTE);
    const { db } = dbFake({
      respostas: {
        knowledge_searches: [TAMANHO_DO_LOTE, 5],
        flywheel_judge_verdicts: cheios,
        flywheel_distiller_proposals: [7],
        idempotency_keys: [3],
        agent_step_approvals: [9],
      },
      expiradas: [TAMANHO_DO_LOTE, 2],
    });
    const r = await podarHistorico(db, {});
    expect(r.knowledge_searches_apagadas).toBe(TAMANHO_DO_LOTE + 5);
    expect(r.lotes_knowledge_searches).toBe(2);
    expect(r.knowledge_searches_tem_resto).toBe(false);
    expect(r.flywheel_apagados).toBe(MAX_LOTES * TAMANHO_DO_LOTE + 7);
    expect(r.lotes_flywheel).toBe(MAX_LOTES + 1);
    expect(r.flywheel_tem_resto).toBe(true);
    expect(r.idempotency_keys_apagadas).toBe(3);
    expect(r.aprovacoes_expiradas).toBe(TAMANHO_DO_LOTE + 2);
    expect(r.aprovacoes_apagadas).toBe(9);
    expect(houveEfeito(r)).toBe(true);
  });

  it("erro do banco em qualquer poda nova sobe (cron audita falha e responde 500)", async () => {
    await expect(podarHistorico(dbFake({ erroEm: "knowledge_searches" }).db, {})).rejects.toThrow(
      /knowledge_searches/,
    );
    await expect(podarHistorico(dbFake({ erroEm: "expirar" }).db, {})).rejects.toThrow(/Expiracao|Vencidas|expir/i);
  });
});

describe("P-1 — houveEfeito e documentação da política", () => {
  const base = (): ResultadoDaRetencao => ({
    jobs_apagados: 0,
    auditoria_apagada: 0,
    lotes_fila: 0,
    lotes_auditoria: 0,
    fila_tem_resto: false,
    auditoria_tem_resto: false,
    nonces_apagados: 0,
    metricas_apagadas: 0,
    expedicao_sso_apagados: 0,
    lotes_expedicao_sso: 0,
    expedicao_sso_tem_resto: false,
    retencao_expedicao_sso_dias: 7,
    expedicao_bff_tokens_apagados: 0,
    lotes_expedicao_bff_tokens: 0,
    expedicao_bff_tokens_tem_resto: false,
    retencao_expedicao_bff_tokens_dias: 7,
    expedicao_bff_arquivos_removidos: 0,
    lotes_expedicao_bff_arquivos: 0,
    expedicao_bff_arquivos_tem_resto: false,
    espelho_apagado: 0,
    lotes_espelho: 0,
    espelho_tem_resto: false,
    knowledge_searches_apagadas: 0,
    lotes_knowledge_searches: 0,
    knowledge_searches_tem_resto: false,
    flywheel_apagados: 0,
    lotes_flywheel: 0,
    flywheel_tem_resto: false,
    idempotency_keys_apagadas: 0,
    lotes_idempotency_keys: 0,
    idempotency_keys_tem_resto: false,
    aprovacoes_expiradas: 0,
    aprovacoes_apagadas: 0,
    lotes_aprovacoes: 0,
    aprovacoes_tem_resto: false,
    retencao_fila_dias: 90,
    retencao_auditoria_dias: 1825,
    retencao_espelho_dias: 90,
    retencao_telemetria_ia_dias: 180,
    retencao_aprovacoes_ia_dias: 30,
    avisos: [],
  });

  it("toda poda nova entra em houveEfeito", () => {
    expect(houveEfeito(base())).toBe(false);
    expect(houveEfeito({ ...base(), knowledge_searches_apagadas: 1 })).toBe(true);
    expect(houveEfeito({ ...base(), flywheel_apagados: 1 })).toBe(true);
    expect(houveEfeito({ ...base(), idempotency_keys_apagadas: 1 })).toBe(true);
    expect(houveEfeito({ ...base(), aprovacoes_expiradas: 1 })).toBe(true);
    expect(houveEfeito({ ...base(), aprovacoes_apagadas: 1 })).toBe(true);
    expect(houveEfeito({ ...base(), expedicao_sso_apagados: 1 })).toBe(true);
  });

  it("documento da política cobre todos os artefatos da spec §9.1 e prazos", () => {
    const doc = readFileSync(join(process.cwd(), "docs/architecture/retencao-pii-ia.md"), "utf8");
    for (const termo of [
      "messages.media_derived_text",
      "lead_checkpoints",
      "lead_notes",
      "contact_field_proposals",
      "flywheel_distiller_proposals",
      "flywheel_judge_verdicts",
      "knowledge_searches",
      "idempotency_keys",
      "agent_step_approvals",
      "api_audit_log",
      "180",
      "30",
      "24",
      "1825",
      "admin client",
      "P-4",
    ]) {
      expect(doc, termo).toContain(termo);
    }
  });
});
