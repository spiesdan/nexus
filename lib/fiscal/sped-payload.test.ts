import { describe, expect, it } from "vitest";

import { montarPayloadSped, type EmitenteSped, type ItemSped } from "./sped-payload";

/**
 * O PAYLOAD DA GUARDA DE 2027 — as duas chaves que o sidecar lê.
 *
 * O defeito que este teste fecha: o PHP exigia `rtc_configurado` e o payload
 * não mandava; de 2027 em diante o sidecar omitiria SEMPRE, mesmo quando o app
 * mandasse incluir. O teste prova a chave nos dois braços (2026 e 2027).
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

function montar(dataCompetencia: string, rtcConfigurado: boolean) {
  const r = montarPayloadSped(EMITENTE, "senha", ORGANIZACAO, PEDIDO, ITENS, null, {
    dataCompetencia,
    rtcConfigurado,
  });
  expect(r.ok).toBe(true);
  if (!r.ok) throw new Error(r.falta);
  return r.payload.config;
}

describe("payload da guarda IBSCBS", () => {
  it("2026 inclui o grupo e manda rtc_configurado=false", () => {
    expect(montar("2026-06-01", false)).toMatchObject({
      data_competencia: "2026-06-01",
      ibscbs_incluir: true,
      rtc_configurado: false,
      ibscbs_aviso: null,
    });
  });

  it("a competência vai explícita no payload: o sidecar não decide pelo relógio UTC", () => {
    // 23h30 de 31/12 em Brasília = 02h30 de 01/01 em UTC. O payload tem de
    // carregar 2026-12-31, senão a nota cai na virada um dia antes.
    const config = montar("2026-12-31", false);
    expect(config.data_competencia).toBe("2026-12-31");
    expect(config.ibscbs_incluir).toBe(true);
  });

  it("2027 sem RTC envia incluir=false, aviso e a chave rtc_configurado", () => {
    const config = montar("2027-01-01", false);
    expect(config).toMatchObject({ ibscbs_incluir: false, rtc_configurado: false });
    expect(String(config.ibscbs_aviso)).toContain("sem o grupo IBSCBS");
  });

  it("2027 com RTC volta a incluir e a chave viaja true", () => {
    expect(montar("2027-01-01", true)).toMatchObject({
      ibscbs_incluir: true,
      rtc_configurado: true,
      ibscbs_aviso: null,
    });
  });
});
