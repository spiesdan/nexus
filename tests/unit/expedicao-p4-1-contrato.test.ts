import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  ACAO_P4_1,
  CACHE_CONTROL_P4_1,
  CHAVE_GOOGLE_SERVIDOR_ENV,
  CONFIG_GOOGLE_P4_1,
  CONTRATO_P4_1_VERSAO,
  ERRO_POR_STATUS_P4_1,
  LIMITE_SELECAO_PEDIDOS,
  LINHAS_DO_CAIXA_P4_1,
  PAPEL_MINIMO_POR_ACAO,
  avisoWhatsappSchema,
  complementosP4_1Schema,
  conciliacaoP4_1Schema,
  enderecoP4_1Schema,
  enderecosCargaP4_1Schema,
  erroP4_1Schema,
  eventoP4_1Schema,
  fechamentoP4_1Schema,
  gatePublicacaoP4_1Schema,
  linhasDoCaixaSchema,
  papelPermitido,
  paradaEnderecoP4_1Schema,
  pedidoComercialFiscalSchema,
  publicacaoCargaP4_1Schema,
  regraGatePublicacaoSchema,
  selecaoPedidosSchema,
} from "@/lib/expedicao-bff/contrato-p4-1";

const MAPA_GOOGLE_OK = {
  provedor: "google" as const,
  degradado: false,
  motivo_degradacao: null,
  atribuicao: "Google Maps",
  mapa_url: "/api/v1/expedicao-bff/cargas/carga-1/mapa",
};

const ENDERECO_OK = {
  endereco: "Rua Sintética, 100",
  latitude: -27.1,
  longitude: -48.9,
  fonte: "google_maps" as const,
  precisao: "porta" as const,
  mapa: MAPA_GOOGLE_OK,
  entrada_confirmada_em: "2026-12-31T12:00:00.000Z",
  entrada_confirmada_por: "Motorista Sintético",
  recuperacao: { fonte: "CNEFE", confianca: 0.92 },
};

const PEDIDO_COMERCIAL_OK = {
  numero: "PED-0001",
  itens: [{ descricao: "Item sintético", quantidade: 2, total_cents: 5000 }],
  total_cents: 5000,
  moeda: "BRL" as const,
  condicao_pagamento: "À vista",
  situacao_fiscal: "Emitida",
  documento_fiscal_url: "/api/v1/expedicao-bff/pedidos/1/documento",
  pedido_url: "/app/pedidos/1",
  reconferir: { motivo: "Pedido alterado no Mercos" },
};

const LINHAS_ZERO = {
  dinheiro_em_especie_contado_cents: 0,
  comprovantes_de_pix_cents: 0,
  canhotos_de_cartao_cents: 0,
  cheques_recebidos_cents: 0,
  boletos_entregues_assinados_cents: 0,
  vale_ao_motorista_cents: 0,
  combustivel_pedagio_cents: 0,
  outras_despesas_autorizadas_viagem_cents: 0,
};

const FECHAMENTO_OK = {
  conferido_em: null,
  conferido_por: null,
  conciliado_em: null,
  conciliado_por: null,
  conferente_caixa: null,
  observacao: null,
  pedidos: [{ order_id: "pedido-1", numero: "PED-0001", total_cents: 5000, conferido: false }],
  linhas: LINHAS_ZERO,
  totais: { total_liquido_entregue_ao_caixa_cents: 5000, diferenca_cents: 0, situacao: "bateu" as const },
  pdfs: { romaneio_url: null, fechamento_url: null },
};

describe("P4.1 F0 — cabeçalho do contrato versionado", () => {
  it("versão, no-store, limite 200 e chave Google server-side são constantes explícitas", () => {
    expect(CONTRATO_P4_1_VERSAO).toBe("p4.1.2");
    expect(CACHE_CONTROL_P4_1).toBe("no-store");
    expect(LIMITE_SELECAO_PEDIDOS).toBe(200);
    expect(CHAVE_GOOGLE_SERVIDOR_ENV).toBe("EXPEDICAO_GOOGLE_MAPS_SERVER_KEY");
  });

  it("o doc versionado referencia a mesma versão e a chave server-side", () => {
    const doc = readFileSync(
      path.join(process.cwd(), "docs/expedicao/contrato-bff-p4-1.md"),
      "utf8",
    );
    expect(doc).toContain(CONTRATO_P4_1_VERSAO);
    expect(doc).toContain(CHAVE_GOOGLE_SERVIDOR_ENV);
    expect(doc).toContain("no-store");
  });
});

describe("P4.1 F0 — papéis por ação (R-18)", () => {
  it("viewer lê; agent opera; manager grava fechamento, concilia e gera PDF", () => {
    expect(papelPermitido("viewer", "ler")).toBe(true);
    expect(papelPermitido("viewer", "separar")).toBe(false);
    expect(papelPermitido("viewer", "conciliar")).toBe(false);
    expect(papelPermitido("agent", "separar")).toBe(true);
    expect(papelPermitido("agent", "publicar")).toBe(true);
    expect(papelPermitido("agent", "gravar_fechamento")).toBe(false);
    expect(papelPermitido("agent", "conciliar")).toBe(false);
    expect(papelPermitido("manager", "conciliar")).toBe(true);
    expect(papelPermitido("manager", "gerar_pdf")).toBe(true);
    expect(Object.keys(PAPEL_MINIMO_POR_ACAO).sort()).toEqual([...ACAO_P4_1].sort());
  });
});

describe("P4.1 F0 — erros canônicos 403/404/409/422", () => {
  it("mapeia status para código canônico e valida o envelope", () => {
    expect(ERRO_POR_STATUS_P4_1).toEqual({
      403: "forbidden_role",
      404: "not_found",
      409: "state_conflict",
      422: "validation_failed",
    });
    expect(erroP4_1Schema.parse({ status: 404, code: "not_found", message: "Não encontrado." })).toBeTruthy();
    expect(errorParse({ status: 500, code: "not_found", message: "x" })).toBe(false);
    expect(errorParse({ status: 403, code: "validation_failed", message: "x" })).toBe(false);
    expect(errorParse({ status: 422, code: "gate_publicacao", message: "x" })).toBe(true);
    expect(errorParse({ status: 409, code: "not_found", message: "x" })).toBe(false);
  });
});

function errorParse(v: unknown): boolean {
  return erroP4_1Schema.safeParse(v).success;
}

describe("P4.1 F0 — AD-P4.1-02 seleção/limite 200", () => {
  it("aceita até 200 e recusa 201; limite é literal 200", () => {
    expect(selecaoPedidosSchema.parse({ selecionados: 0, limite: 200 })).toBeTruthy();
    expect(selecaoPedidosSchema.parse({ selecionados: 200, limite: 200 })).toBeTruthy();
    expect(selecaoPedidosSchema.safeParse({ selecionados: 201, limite: 200 }).success).toBe(false);
    expect(selecaoPedidosSchema.safeParse({ selecionados: 1, limite: 100 }).success).toBe(false);
  });
});

describe("P4.1 F0 — AD-P4.1-03 separação e gate sem Google check", () => {
  it("gate publica só com regras permitidas — sem checagem Google", () => {
    expect(regraGatePublicacaoSchema.options).toEqual([
      "equipe",
      "separacao",
      "versao",
      "selecao_limite",
    ]);
    expect(
      regraGatePublicacaoSchema.safeParse("checagem_google").success,
    ).toBe(false);
    const gate = gatePublicacaoP4_1Schema.parse({
      liberado: false,
      pendencias: [
        {
          regra: "separacao",
          recurso: "pedido-1",
          motivo: "Pedido ainda não separado.",
          como_resolver: "Separar na seção Separação.",
        },
      ],
    });
    expect(gate.pendencias[0]?.regra).toBe("separacao");
  });
});

describe("P4.1 F0 — AD-P4.1-04 aviso WhatsApp", () => {
  it("estado vem do servidor e motivo só aparece quando falhou", () => {
    expect(
      avisoWhatsappSchema.parse({ primeira_publicacao: true, estado: "na_fila", motivo: null }),
    ).toBeTruthy();
    expect(
      avisoWhatsappSchema.parse({
        primeira_publicacao: true,
        estado: "falhou",
        motivo: "Número inválido",
      }),
    ).toBeTruthy();
    expect(
      avisoWhatsappSchema.safeParse({ primeira_publicacao: true, estado: "enviado_ok", motivo: null })
        .success,
    ).toBe(false);
  });
});

describe("P4.1 F0 — AD-P4.1-05 endereço/mapa e Google server-side", () => {
  it("aceita endereço com fonte/precisão e mapa Google same-origin", () => {
    expect(enderecoP4_1Schema.parse(ENDERECO_OK)).toBeTruthy();
  });

  it("mapa_url é same-origin (/...), nunca //host ou URL absoluta", () => {
    const base = { ...ENDERECO_OK };
    expect(
      enderecoP4_1Schema.safeParse({ ...base, mapa: { ...MAPA_GOOGLE_OK, mapa_url: "//evil.example/x" } })
        .success,
    ).toBe(false);
    expect(
      enderecoP4_1Schema.safeParse({
        ...base,
        mapa: { ...MAPA_GOOGLE_OK, mapa_url: "https://evil.example/x" },
      }).success,
    ).toBe(false);
    // O1: barra invertida / controle é normalizada pelo browser e vira host externo.
    for (const ruim of ["/\\evil.example/x", "/ok\\evil", "/ok\nx", "/ok\u0000x"]) {
      expect(
        enderecoP4_1Schema.safeParse({
          ...base,
          mapa: { ...MAPA_GOOGLE_OK, mapa_url: ruim },
        }).success,
        `mapa_url deveria recusar ${JSON.stringify(ruim)}`,
      ).toBe(false);
    }
  });

  it("fallback OSM/OpenFreeMap sem chave é degradado visível (nunca tela branca)", () => {
    for (const [provedor, fonte] of [
      ["osm", "openstreetmap"],
      ["openfreemap", "openfreemap"],
    ] as const) {
      const parsed = enderecoP4_1Schema.parse({
        ...ENDERECO_OK,
        fonte,
        precisao: "pino_aproximado",
        mapa: {
          provedor,
          degradado: true,
          motivo_degradacao: "Chave Google ausente",
          atribuicao: "© OpenStreetMap contributors",
          mapa_url: null,
        },
      });
      expect(parsed.mapa.provedor).toBe(provedor);
      expect(parsed.mapa.degradado).toBe(true);
      expect(parsed.mapa.atribuicao.length).toBeGreaterThan(0);
    }
    expect(CONFIG_GOOGLE_P4_1.fallbackSemChave).toEqual(["osm", "openfreemap"]);
  });

  it("configuração Google não carrega chave no cliente nem oferece Opção B", () => {
    expect(CONFIG_GOOGLE_P4_1.chaveEnv).toBe("EXPEDICAO_GOOGLE_MAPS_SERVER_KEY");
    expect(CONFIG_GOOGLE_P4_1.chaveNoCliente).toBe(false);
    expect(CONFIG_GOOGLE_P4_1.semGateDePublicacao).toBe(true);
    expect(CONFIG_GOOGLE_P4_1.opcoesDeMapa).toEqual(["A", "C"]);
    const serializado = JSON.stringify(CONFIG_GOOGLE_P4_1);
    expect(serializado).not.toMatch(/AIza[0-9A-Za-z_-]{10,}/);
  });
});

describe("P4.1 F0 — AD-P4.1-06 pedido comercial/fiscal", () => {
  it("documento/pedido só por caminho same-origin e itens somente leitura", () => {
    expect(pedidoComercialFiscalSchema.parse(PEDIDO_COMERCIAL_OK)).toBeTruthy();
    expect(
      pedidoComercialFiscalSchema.safeParse({
        ...PEDIDO_COMERCIAL_OK,
        documento_fiscal_url: "https://storage.example/doc.pdf",
      }).success,
    ).toBe(false);
    expect(
      pedidoComercialFiscalSchema.safeParse({ ...PEDIDO_COMERCIAL_OK, pedido_url: "//evil.example/1" })
        .success,
    ).toBe(false);
    for (const ruim of ["/\\evil.example/1", "/ok\\evil", "/ok\u0001x"]) {
      expect(
        pedidoComercialFiscalSchema.safeParse({ ...PEDIDO_COMERCIAL_OK, documento_fiscal_url: ruim })
          .success,
        `documento_fiscal_url deveria recusar ${JSON.stringify(ruim)}`,
      ).toBe(false);
      expect(
        pedidoComercialFiscalSchema.safeParse({ ...PEDIDO_COMERCIAL_OK, pedido_url: ruim }).success,
        `pedido_url deveria recusar ${JSON.stringify(ruim)}`,
      ).toBe(false);
    }
    expect(
      pedidoComercialFiscalSchema.safeParse({ ...PEDIDO_COMERCIAL_OK, moeda: "USD" }).success,
    ).toBe(false);
  });
});

describe("P4.1 F0 — AD-P4.1-07 fechamento/conciliação/romaneio", () => {
  it("8 linhas do caixa em centavos; totais e diferença vêm do servidor", () => {
    expect(LINHAS_DO_CAIXA_P4_1).toHaveLength(8);
    expect(Object.keys(linhasDoCaixaSchema.shape).sort()).toEqual(
      [...LINHAS_DO_CAIXA_P4_1].map((k) => `${k}_cents`).sort(),
    );
    expect(fechamentoP4_1Schema.parse(FECHAMENTO_OK)).toBeTruthy();
    const comSobra = fechamentoP4_1Schema.parse({
      ...FECHAMENTO_OK,
      totais: {
        total_liquido_entregue_ao_caixa_cents: 5200,
        diferenca_cents: 200,
        situacao: "sobra",
      },
    });
    expect(comSobra.totais?.situacao).toBe("sobra");
    expect(
      fechamentoP4_1Schema.safeParse({
        ...FECHAMENTO_OK,
        pdfs: { romaneio_url: "https://evil.example/romaneio.pdf", fechamento_url: null },
      }).success,
    ).toBe(false);
  });
});

describe("P4.1 F2 (p4.1.2) — envelopes aditivos da carga/pedido", () => {
  it("publicação da carga carrega gate sem regra Google e primeira_publicacao do servidor", () => {
    const pub = publicacaoCargaP4_1Schema.parse({
      status: "montando",
      versao: 0,
      primeira_publicacao: true,
      gate: { liberado: true, pendencias: [] },
      aviso_whatsapp: null,
    });
    expect(pub.primeira_publicacao).toBe(true);
    expect(
      publicacaoCargaP4_1Schema.safeParse({ ...pub, status: "desconhecido" }).success,
    ).toBe(false);
    expect(
      publicacaoCargaP4_1Schema.safeParse({
        ...pub,
        gate: {
          liberado: false,
          pendencias: [
            {
              regra: "checagem_google",
              recurso: "carga",
              motivo: "x",
              como_resolver: "y",
            },
          ],
        },
      }).success,
    ).toBe(false);
  });

  it("parada/endereços e conciliação validam o envelope", () => {
    const parada = paradaEnderecoP4_1Schema.parse({
      destination_id: "dest-1",
      order_ids: ["pedido-1"],
      endereco: ENDERECO_OK,
    });
    const lista = enderecosCargaP4_1Schema.parse({ total: 1, itens: [parada] });
    expect(lista.total).toBe(1);
    expect(
      paradaEnderecoP4_1Schema.safeParse({ ...parada, order_ids: [] }).success,
    ).toBe(false);
    const conc = conciliacaoP4_1Schema.parse({
      ja_conciliada: false,
      baixados: 1,
      em_aberto: 0,
      total_baixado_cents: 5000,
      linhas: [
        {
          order_id: "pedido-1",
          numero: "PED-0001",
          resultado: "baixado",
          valor_cents: 5000,
          motivo: "Recebimento confirmado.",
          saldo_restante_cents: 0,
        },
      ],
    });
    expect(conc.linhas).toHaveLength(1);
    expect(
      conciliacaoP4_1Schema.safeParse({ ...conc, baixados: -1 }).success,
    ).toBe(false);
  });
});

describe("P4.1 F0 — AD-P4.1-08 auditoria/timeline e envelope agregado", () => {
  it("evento tem rótulo humano, ator opcional e detalhe same-origin", () => {
    const ev = eventoP4_1Schema.parse({
      id: "ev-1",
      tipo: "shipment.order.separated",
      rotulo: "Pedido separado",
      em: "2026-12-31T12:05:00.000Z",
      ator: { nome: "Operador Sintético", papel: "agent" },
      resumo_antes: "A separar",
      resumo_depois: "Separado",
      motivo: null,
      detalhe_url: "/api/v1/expedicao-bff/cargas/carga-1/timeline/ev-1",
    });
    expect(ev.rotulo).toBe("Pedido separado");
    expect(
      eventoP4_1Schema.safeParse({ ...ev, detalhe_url: "//evil.example/x" }).success,
    ).toBe(false);
    expect(
      eventoP4_1Schema.safeParse({ ...ev, detalhe_url: "/\\evil.example/x" }).success,
    ).toBe(false);
  });

  it("envelope agregado cobre os 7 complementos e não tem seção Google check", () => {
    const chaves = Object.keys(complementosP4_1Schema.shape);
    expect(chaves).toEqual([
      "selecao",
      "separacao",
      "gate_publicacao",
      "aviso_whatsapp",
      "endereco",
      "pedido_comercial",
      "fechamento",
      "timeline",
    ]);
    expect(chaves.some((c) => /google/i.test(c))).toBe(false);
    const parsed = complementosP4_1Schema.parse({
      selecao: { selecionados: 1, limite: 200 },
      separacao: {
        total: 1,
        conferidos: 1,
        a_separar: 0,
        itens: [
          {
            order_id: "pedido-1",
            numero: "PED-0001",
            status: "separado",
            reconferir: false,
            motivo: null,
            total_cents: 5000,
          },
        ],
      },
      gate_publicacao: { liberado: true, pendencias: [] },
      aviso_whatsapp: null,
      endereco: ENDERECO_OK,
      pedido_comercial: PEDIDO_COMERCIAL_OK,
      fechamento: FECHAMENTO_OK,
      timeline: [],
    });
    expect(parsed.selecao.selecionados).toBe(1);
  });
});
