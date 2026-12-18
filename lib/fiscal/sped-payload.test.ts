import { describe, expect, it } from "vitest";

import type { RtcDaEmissao } from "./rtc";
import { montarPayloadSped, type EmitenteSped, type ItemSped } from "./sped-payload";

/**
 * O PAYLOAD DA GUARDA DE 2027 E DO GRUPO DO RTC.
 *
 * A competência vai explícita (S0), o grupo de teste de 2026 não atravessa a
 * virada nem quando o RTC está "ligado" (S2), e a classificação do item vence
 * o padrão da empresa: 200035 nos 7 NCMs do Anexo VIII, 000001 no resto.
 */
const ORGANIZACAO = "22222222-2222-4222-8222-222222222222";

const EMITENTE: EmitenteSped = {
  serie: "1",
  natureza_operacao: "VENDA",
  cfop_padrao: "5102",
  emitente_documento: "11222333000181",
  razao_social: "Empresa Teste",
  ie: "123456789",
  crt: "1",
  logradouro: "Rua A",
  numero_end: "1",
  bairro: "Centro",
  municipio: "São Paulo",
  codigo_municipio: "3550308",
  uf: "SP",
  cep: "01310100",
  ambiente: "homologacao",
  certificado_path: "cert.pfx",
  timezone: "America/Sao_Paulo",
};

const PEDIDO = {
  numero: 1,
  nome: "Cliente Teste",
  documento: "12345678901",
  ie: null,
  indicador_ie: "9",
  frete_cents: 0,
};

const ITENS: ItemSped[] = [
  {
    codigo: "P1",
    descricao: "Produto",
    ncm: "12345678",
    cfop: "5102",
    unidade: "UN",
    quantidade: 1,
    preco_cents: 1000,
    desconto_pct: 0,
  },
];

/** O grupo de teste de 2026: cClassTrib 000001, IBS 0,10% e CBS 0,90%. */
const RTC_DE_TESTE: RtcDaEmissao = {
  modo: "simples",
  cativsn: "01",
  cst: "000",
  cclassTrib: "000001",
  pIbsSn: 0.1,
  pCbsSn: 0.9,
  competenciaAliquota: "2027-01-01",
};

/** Configuração real: alíquota efetiva do DAS × partilha (Anexo I, faixa 1). */
const RTC_REAL: RtcDaEmissao = {
  modo: "simples",
  cativsn: "01",
  cst: "000",
  cclassTrib: "000001",
  pIbsSn: 0.0161,
  pCbsSn: 1.4487,
  competenciaAliquota: "2027-01-01",
};

type PayloadConfig = Record<string, unknown> & {
  ibscbs_incluir?: boolean;
  rtc_configurado?: boolean;
  rtc?: { incluir: boolean; modo?: string } | null;
  ibscbs_aviso?: string | null;
};

function montar(
  dataCompetencia: string,
  rtc: RtcDaEmissao | null = null,
): PayloadConfig {
  const r = montarPayloadSped(
    { ...EMITENTE, rtc },
    "senha",
    ORGANIZACAO,
    PEDIDO,
    ITENS,
    null,
    { dataCompetencia },
  );
  expect(r.ok).toBe(true);
  if (!r.ok) throw new Error(r.falta);
  return r.payload.config as PayloadConfig;
}

describe("payload da guarda IBSCBS", () => {
  it("2026 inclui o grupo e manda rtc_configurado=false", () => {
    expect(montar("2026-06-01")).toMatchObject({
      data_competencia: "2026-06-01",
      ibscbs_incluir: true,
      rtc_configurado: false,
      ibscbs_aviso: null,
    });
  });

  it("a competência vai explícita no payload: o sidecar não decide pelo relógio UTC", () => {
    // 23h30 de 31/12 em Brasília = 02h30 de 01/01 em UTC. O payload tem de
    // carregar 2026-12-31, senão a nota cai na virada um dia antes.
    const config = montar("2026-12-31");
    expect(config.data_competencia).toBe("2026-12-31");
    expect(config.ibscbs_incluir).toBe(true);
  });

  it("2027 sem RTC envia incluir=false, aviso e a chave rtc_configurado", () => {
    const config = montar("2027-01-01");
    expect(config).toMatchObject({
      ibscbs_incluir: false,
      rtc_configurado: false,
      rtc: { incluir: false },
    });
    expect(String(config.ibscbs_aviso)).toContain("sem o grupo IBSCBS");
  });

  it("2027 com RTC real inclui o grupo e leva o bloco para o sidecar", () => {
    expect(montar("2027-01-01", RTC_REAL)).toMatchObject({
      ibscbs_incluir: true,
      rtc_configurado: true,
      ibscbs_aviso: null,
      rtc: { incluir: true, modo: "simples", cst: "000", cclass_trib: "000001" },
    });
  });

  // ─── TESTE NEGATIVO DO ACEITE ─────────────────────────────────────────────
  it("2027 com o grupo de teste de 2026 é recusado, mesmo 'configurado'", () => {
    const config = montar("2027-01-01", RTC_DE_TESTE);
    expect(config).toMatchObject({
      ibscbs_incluir: false,
      rtc_configurado: false,
      rtc: { incluir: false },
    });
    expect(String(config.ibscbs_aviso)).toContain("sem o grupo IBSCBS");

    // Em 2026 o mesmo bloco é a transição correta.
    expect(montar("2026-12-31", RTC_DE_TESTE)).toMatchObject({
      ibscbs_incluir: true,
      rtc_configurado: true,
    });
  });
});

describe("classificação do item no payload", () => {
  function itensDoPayload(rtc: RtcDaEmissao, ncm: string) {
    const r = montarPayloadSped(
      { ...EMITENTE, rtc },
      "senha",
      ORGANIZACAO,
      PEDIDO,
      [{ ...ITENS[0]!, ncm }],
      null,
      { dataCompetencia: "2027-01-01" },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(r.falta);
    return r.payload.itens as {
      cst_ibscbs: string;
      cclass_trib: string;
      p_red_ibs: number | null;
      p_red_cbs: number | null;
    }[];
  }
  it("NCM da lista vira 200035; no Simples puro vai SEM redução (mesmo par cheio do 000001)", () => {
    expect(itensDoPayload(RTC_REAL, "3401.11.90")[0]).toMatchObject({
      cst_ibscbs: "200",
      cclass_trib: "200035",
      p_red_ibs: null,
      p_red_cbs: null,
    });
  });

  it("no regime regular o 200035 leva redução de 60%", () => {
    const regular: RtcDaEmissao = {
      modo: "regular",
      cativsn: "01",
      cst: "200",
      cclassTrib: "200035",
      pIbsUf: 0.1,
      pIbsMun: 0,
      pCbs: 8.7,
    };
    expect(itensDoPayload(regular, "3401.11.90")[0]).toMatchObject({
      cst_ibscbs: "200",
      cclass_trib: "200035",
      p_red_ibs: 60,
      p_red_cbs: 60,
    });
  });

  it("Simples puro: item 200035 e item 000001 recebem o MESMO par e p_red nulo", () => {
    const r = montarPayloadSped(
      { ...EMITENTE, rtc: { ...RTC_REAL, pIbsSn: 0.0161, pCbsSn: 1.4487 } },
      "senha",
      ORGANIZACAO,
      PEDIDO,
      [
        { ...ITENS[0]!, codigo: "P1", ncm: "34011190", p_red_ibs: 60, p_red_cbs: 60 },
        { ...ITENS[0]!, codigo: "P2", ncm: "12345678" },
      ],
      null,
      { dataCompetencia: "2027-01-01" },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(r.falta);
    const config = r.payload.config as { rtc: Record<string, unknown> };
    expect(config.rtc).toMatchObject({ modo: "simples", p_ibs_sn: 0.0161, p_cbs_sn: 1.4487 });
    expect(config.rtc).not.toHaveProperty("p_red_ibs");
    const itens = r.payload.itens as {
      cst_ibscbs: string;
      cclass_trib: string;
      p_red_ibs: number | null;
      p_red_cbs: number | null;
      cativsn: string | null;
    }[];
    expect(itens[0]).toMatchObject({
      cst_ibscbs: "200",
      cclass_trib: "200035",
      p_red_ibs: null,
      p_red_cbs: null,
      cativsn: "01",
    });
    expect(itens[1]).toMatchObject({
      cst_ibscbs: "000",
      cclass_trib: "000001",
      p_red_ibs: null,
      p_red_cbs: null,
      cativsn: "01",
    });
  });

  it("NCM parecido (3401.11.10) cai em 000001, sem redução", () => {
    expect(itensDoPayload(RTC_REAL, "3401.11.10")[0]).toMatchObject({
      cst_ibscbs: "000",
      cclass_trib: "000001",
      p_red_ibs: null,
    });
  });
});

/**
 * O cAtivSN É DO ITEM, NÃO SÓ DA EMPRESA.
 *
 * O leiaute põe o código dentro de cada item, então mercadoria (01) e não
 * tributável (90) convivem na mesma nota. O cadastro do produto vence; a
 * configuração é o padrão de quem não tem código próprio. 05–14 são de
 * serviço e não podem sair numa NF-e de mercadoria.
 */
describe("cAtivSN por item no payload", () => {
  function payloadCom(cativsnDoItem: string | null | undefined, rtc = RTC_REAL) {
    const item = { ...ITENS[0]!, cativsn: cativsnDoItem };
    const r = montarPayloadSped(
      { ...EMITENTE, rtc },
      "senha",
      ORGANIZACAO,
      PEDIDO,
      [item],
      null,
      { dataCompetencia: "2027-01-01" },
    );
    if (!r.ok) return { ok: false as const, falta: r.falta };
    const itens = r.payload.itens as { cativsn: string | null }[];
    return { ok: true as const, cativsn: itens[0]!.cativsn, itemEnviado: itens[0] };
  }

  it("o código do item vence o da organização", () => {
    expect(payloadCom("02")).toMatchObject({ ok: true, cativsn: "02" });
  });

  it("item sem código herda o da organização", () => {
    expect(payloadCom(null)).toMatchObject({ ok: true, cativsn: "01" });
    expect(payloadCom(undefined)).toMatchObject({ ok: true, cativsn: "01" });
  });

  it("recusa 05–14 no item, nomeando o item e dizendo que é de serviço", () => {
    for (const codigo of ["05", "06", "07", "08", "09", "10", "11", "12", "13", "14"]) {
      const r = payloadCom(codigo);
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.falta).toContain('Item "Produto"');
      expect(r.falta).toContain(`cAtivSN ${codigo}`);
      expect(r.falta).toContain("não se aplica a NF-e de mercadoria");
    }
  });

  it("aceita os códigos de mercadoria no item (01–04)", () => {
    for (const codigo of ["01", "02", "03", "04"]) {
      expect(payloadCom(codigo)).toMatchObject({ ok: true, cativsn: codigo });
    }
  });

  it("recusa cAtivSN 90 com cClassTrib 000001 na emissão (fail-closed, nada transmitido)", () => {
    const r = payloadCom("90");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.falta).toContain('Item "Produto"');
    expect(r.falta).toMatch(/cAtivSN 90/);
    expect(r.falta).toMatch(/000001/);
  });

  it("recusa cAtivSN 90 herdado da configuração com cClassTrib 000001", () => {
    const r = montarPayloadSped(
      { ...EMITENTE, rtc: { ...RTC_REAL, cativsn: "90" } },
      "senha",
      ORGANIZACAO,
      PEDIDO,
      ITENS,
      null,
      { dataCompetencia: "2027-01-01" },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.falta).toContain('Item "Produto"');
    expect(r.falta).toMatch(/cAtivSN 90/);
  });
});
