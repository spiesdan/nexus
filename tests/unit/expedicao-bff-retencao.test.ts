import { describe, expect, it } from "vitest";

import {
  MAX_LOTES,
  type PodaDb,
  TAMANHO_DO_LOTE,
  houveEfeito,
  podarHistorico,
  type ResultadoDaRetencao,
} from "@/app/api/v1/cron/data-retention/route";
import {
  RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PADRAO,
  RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PISO,
} from "@/lib/retencao/politica";

function banco(opts: {
  chamadas?: Array<{ nome: string; dias: number; limite: number }>;
  arquivos?: number[];
} = {}) {
  const arquivos = [...(opts.arquivos ?? [])];
  const expurgos: Array<{ agoraIso: string; limite: number }> = [];
  const db: PodaDb = {
    async rpc(nome, args) {
      opts.chamadas?.push({ nome, dias: args.p_retencao_dias, limite: args.p_limite });
      return { data: 0, error: null };
    },
    async apagarLotes() {
      return { apagadas: 0, error: null };
    },
    async expirarAprovacoesVencidas() {
      return { expiradas: 0, error: null };
    },
    async expurgarArquivosExpedicao(args) {
      expurgos.push(args);
      return { removidos: arquivos.shift() ?? 0, error: null };
    },
  };
  return { db, expurgos };
}

describe("retenção L5 do BFF da Expedição no data-retention (F-5)", () => {
  it("chama fn_expedicao_bff_tokens_expurgar (padrão 7d) e expurga arquivos vencidos em lotes", async () => {
    const chamadas: Array<{ nome: string; dias: number; limite: number }> = [];
    const { db, expurgos } = banco({
      chamadas,
      arquivos: [TAMANHO_DO_LOTE, 3],
    });
    const r = await podarHistorico(db, {});
    expect(chamadas.find((c) => c.nome === "fn_expedicao_bff_tokens_expurgar")).toEqual({
      nome: "fn_expedicao_bff_tokens_expurgar",
      dias: RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PADRAO,
      limite: TAMANHO_DO_LOTE,
    });
    expect(r.retencao_expedicao_bff_tokens_dias).toBe(
      RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PADRAO,
    );
    expect(expurgos).toHaveLength(2);
    expect(expurgos[0]).toEqual({ agoraIso: expect.any(String), limite: TAMANHO_DO_LOTE });
    expect(r.expedicao_bff_arquivos_removidos).toBe(TAMANHO_DO_LOTE + 3);
    expect(r.lotes_expedicao_bff_arquivos).toBe(2);
    expect(r.expedicao_bff_arquivos_tem_resto).toBe(false);
    expect(r.avisos).toEqual([]);
  });

  it("respeita o prazo configurado de tokens e eleva ao piso com aviso", async () => {
    const c1: Array<{ nome: string; dias: number; limite: number }> = [];
    await podarHistorico(banco({ chamadas: c1 }).db, {
      EXPEDICAO_BFF_TOKENS_RETENTION_DAYS: "3",
    });
    expect(c1.find((c) => c.nome === "fn_expedicao_bff_tokens_expurgar")?.dias).toBe(3);

    const c2: Array<{ nome: string; dias: number; limite: number }> = [];
    const r2 = await podarHistorico(banco({ chamadas: c2 }).db, {
      EXPEDICAO_BFF_TOKENS_RETENTION_DAYS: "0",
    });
    expect(c2.find((c) => c.nome === "fn_expedicao_bff_tokens_expurgar")?.dias).toBe(
      RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PADRAO,
    );
    expect(r2.avisos.join(" ")).toContain("EXPEDICAO_BFF_TOKENS_RETENTION_DAYS");

    // "1" é válido (piso 1) sem aviso.
    const c3: Array<{ nome: string; dias: number; limite: number }> = [];
    const r3 = await podarHistorico(banco({ chamadas: c3 }).db, {
      EXPEDICAO_BFF_TOKENS_RETENTION_DAYS: "1",
    });
    expect(c3.find((c) => c.nome === "fn_expedicao_bff_tokens_expurgar")?.dias).toBe(
      RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PISO,
    );
    expect(r3.avisos).toEqual([]);
  });

  it("declara resto quando o teto de lotes é atingido e erro do storage sobe", async () => {
    const { db } = banco({
      arquivos: Array.from({ length: MAX_LOTES + 2 }, () => TAMANHO_DO_LOTE),
    });
    const r = await podarHistorico(db, {});
    expect(r.expedicao_bff_arquivos_tem_resto).toBe(true);
    expect(r.lotes_expedicao_bff_arquivos).toBe(MAX_LOTES);

    const dbRuim: PodaDb = {
      ...banco().db,
      async expurgarArquivosExpedicao() {
        return { removidos: 0, error: { message: "storage fora do ar" } };
      },
    };
    await expect(podarHistorico(dbRuim, {})).rejects.toThrow(/storage fora do ar/);
  });

  it("tokens e arquivos do BFF entram em houveEfeito", () => {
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
    expect(houveEfeito(base())).toBe(false);
    expect(houveEfeito({ ...base(), expedicao_bff_tokens_apagados: 1 })).toBe(true);
    expect(houveEfeito({ ...base(), expedicao_bff_arquivos_removidos: 1 })).toBe(true);
  });
});
