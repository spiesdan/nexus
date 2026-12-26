import { describe, expect, it } from "vitest";

import { houveEfeito, podarHistorico, type PodaDb, type ResultadoDaRetencao } from "@/app/api/v1/cron/data-retention/route";
import {
  RETENCAO_EXPEDICAO_SSO_DIAS_PADRAO,
  RETENCAO_EXPEDICAO_SSO_DIAS_PISO,
} from "@/lib/retencao/politica";

function banco(chamadas: Array<{ nome: string; dias: number; limite: number }>): PodaDb {
  return {
    async rpc(nome, args) {
      chamadas.push({ nome, dias: args.p_retencao_dias, limite: args.p_limite });
      return { data: 0, error: null };
    },
    async apagarLotes() {
      return { apagadas: 0, error: null };
    },
    async expirarAprovacoesVencidas() {
      return { expiradas: 0, error: null };
    },
    async expurgarArquivosExpedicao() {
      return { removidos: 0, error: null };
    },
  };
}

/** F-5/L5: expurgo das tabelas SSO no cron data-retention (prazo com piso e aviso). */
describe("retenção L5 do SSO da Expedição no data-retention", () => {
  it("chama fn_expedicao_sso_expurgar com o prazo padrão (7 dias) quando env vazio", async () => {
    const chamadas: Array<{ nome: string; dias: number; limite: number }> = [];
    const r = await podarHistorico(banco(chamadas), {});
    const sso = chamadas.find((c) => c.nome === "fn_expedicao_sso_expurgar");
    expect(sso).toEqual({
      nome: "fn_expedicao_sso_expurgar",
      dias: RETENCAO_EXPEDICAO_SSO_DIAS_PADRAO,
      limite: 1000,
    });
    expect(r.retencao_expedicao_sso_dias).toBe(RETENCAO_EXPEDICAO_SSO_DIAS_PADRAO);
    expect(r.avisos).toEqual([]);
  });

  it("respeita o prazo configurado e eleva ao piso com aviso", async () => {
    const c1: Array<{ nome: string; dias: number; limite: number }> = [];
    const r1 = await podarHistorico(banco(c1), { EXPEDICAO_SSO_RETENTION_DAYS: "3" });
    expect(c1.find((c) => c.nome === "fn_expedicao_sso_expurgar")?.dias).toBe(3);
    expect(r1.retencao_expedicao_sso_dias).toBe(3);

    const c2: Array<{ nome: string; dias: number; limite: number }> = [];
    const r2 = await podarHistorico(banco(c2), { EXPEDICAO_SSO_RETENTION_DAYS: "1" });
    expect(c2.find((c) => c.nome === "fn_expedicao_sso_expurgar")?.dias).toBe(
      RETENCAO_EXPEDICAO_SSO_DIAS_PISO,
    );
    expect(r2.avisos).toEqual([]);

    const c3: Array<{ nome: string; dias: number; limite: number }> = [];
    const r3 = await podarHistorico(banco(c3), { EXPEDICAO_SSO_RETENTION_DAYS: "lixo" });
    expect(c3.find((c) => c.nome === "fn_expedicao_sso_expurgar")?.dias).toBe(
      RETENCAO_EXPEDICAO_SSO_DIAS_PADRAO,
    );
    expect(r3.avisos.join(" ")).toContain("EXPEDICAO_SSO_RETENTION_DAYS");
  });

  it("rodada que só expurgou SSO entra em houveEfeito", () => {
    const base: ResultadoDaRetencao = {
      jobs_apagados: 0,
      auditoria_apagada: 0,
      lotes_fila: 0,
      lotes_auditoria: 0,
      fila_tem_resto: false,
      auditoria_tem_resto: false,
      nonces_apagados: 0,
      metricas_apagadas: 0,
      expedicao_sso_apagados: 1,
      lotes_expedicao_sso: 1,
      expedicao_sso_tem_resto: false,
      retencao_expedicao_sso_dias: 7,
      expedicao_bff_tokens_apagados: 0,
      lotes_expedicao_bff_tokens: 1,
      expedicao_bff_tokens_tem_resto: false,
      retencao_expedicao_bff_tokens_dias: 7,
      expedicao_bff_arquivos_removidos: 0,
      lotes_expedicao_bff_arquivos: 1,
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
    };
    expect(houveEfeito(base)).toBe(true);
    expect(houveEfeito({ ...base, expedicao_sso_apagados: 0 })).toBe(false);
  });
});
