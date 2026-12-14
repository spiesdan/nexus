import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { carregarContextoSped } from "./sped-payload";

/**
 * M3 — a alíquota do Simples é a linha do MÊS da nota, não a última que existe.
 *
 * O teste chama `carregarContextoSped` de verdade com um admin falso que
 * registra a cadeia. A mutação para `.lte("competencia", mês).order(...)`
 * (herdar o mês anterior) aparece nas chamadas e reprova.
 */

type Linha = Record<string, unknown> | null;

function adminFalso(linhas: {
  fiscal_settings: Linha;
  organizations: Linha;
  fiscal_rtc_aliquotas_sn: Linha;
}): { admin: SupabaseClient; chamadas: string[] } {
  const chamadas: string[] = [];
  const cadeia = (tabela: string) => {
    const no = {
      select: () => no,
      eq: (coluna: string, valor: unknown) => {
        chamadas.push(`eq:${tabela}:${coluna}:${String(valor)}`);
        return no;
      },
      lte: (coluna: string, valor: unknown) => {
        chamadas.push(`lte:${tabela}:${coluna}:${String(valor)}`);
        return no;
      },
      order: (coluna: string) => {
        chamadas.push(`order:${tabela}:${coluna}`);
        return no;
      },
      limit: () => no,
      maybeSingle: async () => ({
        data: linhas[tabela as keyof typeof linhas],
        error: null,
      }),
    };
    return no;
  };
  return {
    admin: { from: (tabela: string) => cadeia(tabela) } as unknown as SupabaseClient,
    chamadas,
  };
}

const CONFIG = {
  serie: "1",
  natureza_operacao: "VENDA",
  cfop_padrao: "5102",
  emitente_documento: "11222333000181",
  ie: "123456789",
  crt: "1",
  logradouro: "Rua A",
  numero_end: "1",
  bairro: "Centro",
  municipio: "Sao Paulo",
  codigo_municipio: "3550308",
  uf: "SP",
  cep: "01310100",
  ambiente: "homologacao",
  provedor: "stub",
  certificado_path: null,
  certificado_senha_encrypted: null,
  rtc_modo: "simples",
  rtc_cativsn: "01",
  rtc_cst: "000",
  rtc_cclass_trib: "000001",
  rtc_p_ibs_uf: null,
  rtc_p_ibs_mun: null,
  rtc_p_cbs: null,
};

const ORG = { legal_name: "Empresa Teste", display_name: null, timezone: "America/Sao_Paulo" };

describe("alíquota do Simples na competência da nota", () => {
  it("consulta .eq com o mês exato e não herda o mês anterior", async () => {
    const { admin, chamadas } = adminFalso({
      fiscal_settings: CONFIG,
      organizations: ORG,
      fiscal_rtc_aliquotas_sn: {
        competencia: "2027-01-01",
        p_ibs_sn: 0.0161,
        p_cbs_sn: 1.4487,
      },
    });

    const ctx = await carregarContextoSped("org-1", {
      instante: new Date("2027-01-01T03:30:00Z"),
      admin,
    });

    expect(ctx).not.toBeNull();
    // A data veio do dia já resolvido (UF SP), não de uma segunda leitura.
    expect(chamadas).toContain("eq:fiscal_rtc_aliquotas_sn:competencia:2027-01-01");
    expect(chamadas.some((c) => c.startsWith("lte:"))).toBe(false);
    expect(chamadas.some((c) => c.startsWith("order:"))).toBe(false);
    expect(ctx?.emitente.rtc).toMatchObject({
      modo: "simples",
      competenciaAliquota: "2027-01-01",
      pIbsSn: 0.0161,
      pCbsSn: 1.4487,
    });
  });

  it("sem a linha do mês, o RTC do Simples fica nulo (não repete o anterior)", async () => {
    const { admin, chamadas } = adminFalso({
      fiscal_settings: CONFIG,
      organizations: ORG,
      fiscal_rtc_aliquotas_sn: null,
    });

    const ctx = await carregarContextoSped("org-1", {
      dataCompetencia: "2027-02-01",
      admin,
    });

    expect(chamadas).toContain("eq:fiscal_rtc_aliquotas_sn:competencia:2027-02-01");
    expect(ctx?.emitente.rtc).toBeNull();
  });

  it("a competência do mês segue a UF: AM em 03:30Z é dezembro", async () => {
    const { admin, chamadas } = adminFalso({
      fiscal_settings: { ...CONFIG, uf: "AM" },
      organizations: ORG,
      fiscal_rtc_aliquotas_sn: null,
    });

    await carregarContextoSped("org-1", {
      instante: new Date("2027-01-01T03:30:00Z"),
      admin,
    });

    expect(chamadas).toContain("eq:fiscal_rtc_aliquotas_sn:competencia:2026-12-01");
  });
});
