/* eslint-disable @typescript-eslint/no-explicit-any -- sessão/serviço mockados (teste) */
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "0a000000-0000-4000-8000-000000000001";
const USER = "e0000000-0000-4000-8000-0000000000a1";
const CARGA = "11111111-1111-4111-8111-111111111111";
const ORDER = "22222222-2222-4222-8222-222222222222";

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

const PUBLICACAO = {
  status: "montando",
  versao: 0,
  primeira_publicacao: true,
  gate: { liberado: true, pendencias: [] },
  aviso_whatsapp: null,
};

const FECHAMENTO = {
  conferido_em: null,
  conferido_por: null,
  conciliado_em: null,
  conciliado_por: null,
  conferente_caixa: null,
  observacao: null,
  pedidos: [{ order_id: ORDER, numero: "PED-0001", total_cents: 1000, conferido: false }],
  linhas: LINHAS_ZERO,
  totais: null,
  pdfs: {
    romaneio_url: `/api/v1/expedicao-bff/cargas/${CARGA}/romaneio`,
    fechamento_url: `/api/v1/expedicao-bff/cargas/${CARGA}/fechamento/pdf`,
  },
};

const MAPA = {
  bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">© OpenStreetMap contributors</svg>'),
  contentType: "image/svg+xml; charset=utf-8",
  provedor: "osm" as const,
  degradado: true,
  motivoDegradacao: "Chave Google ausente",
  atribuicao: "© OpenStreetMap contributors",
};

const estado = vi.hoisted(() => ({
  auth: {
    ok: true,
    sessao: {
      organizationId: "0a000000-0000-4000-8000-000000000001",
      userId: "e0000000-0000-4000-8000-0000000000a1",
      papel: "manager",
    },
  } as any,
  authCalls: [] as any[],
  chamadas: [] as Array<{ fn: string; input: any }>,
  aviso: async (_input: any): Promise<any> => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    aviso: { primeira_publicacao: true, estado: "na_fila", motivo: null },
  }),
  publicacao: async (_input: any): Promise<any> => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    publicacao: PUBLICACAO,
  }),
  publicar: async (_input: any): Promise<any> => ({
    carga: { id: CARGA, numero: 1, status: "em_rota" },
    publicacao: { ...PUBLICACAO, status: "em_rota", primeira_publicacao: false },
    avisados: 1,
  }),
  enderecos: async (_input: any): Promise<any> => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    enderecos: { total: 0, itens: [] },
  }),
  mapa: async (_input: any): Promise<any> => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    mapa: MAPA,
  }),
  fechamento: async (_input: any): Promise<any> => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    fechamento: FECHAMENTO,
  }),
  gravar: async (_input: any): Promise<any> => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    fechamento: FECHAMENTO,
  }),
  conciliar: async (_input: any): Promise<any> => ({
    carga: { id: CARGA, numero: 1, status: "concluida" },
    conciliacao: {
      ja_conciliada: false,
      baixados: 0,
      em_aberto: 0,
      total_baixado_cents: 0,
      linhas: [],
    },
  }),
  romaneio: async (_input: any): Promise<any> => ({
    nome: "romaneio-carga-1.pdf",
    buffer: Buffer.from("%PDF-1.4 romaneio"),
  }),
  fechamentoPdf: async (_input: any): Promise<any> => ({
    nome: "fechamento-carga-1.pdf",
    buffer: Buffer.from("%PDF-1.4 fechamento"),
  }),
  timeline: async (_input: any): Promise<any> => ({
    cargaId: CARGA,
    eventos: [
      {
        id: "ev-1",
        tipo: "shipment_order.separado",
        rotulo: "Pedido separado",
        em: "2026-12-31T12:00:00.000Z",
        ator: null,
        resumo_antes: "A separar",
        resumo_depois: "Separado",
        motivo: null,
        detalhe_url: null,
      },
    ],
  }),
  pedido: async (_input: any): Promise<any> => ({
    numero: "PED-0001",
    itens: [{ descricao: "Item", quantidade: 1, total_cents: 1000 }],
    total_cents: 1000,
    moeda: "BRL",
    condicao_pagamento: "À vista",
    situacao_fiscal: "Nota autorizada",
    documento_fiscal_url: `/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`,
    pedido_url: `/app/pedidos/${ORDER}`,
    reconferir: null,
  }),
  nota: async (_input: any): Promise<any> => ({
    serie: "1",
    numero: 10,
    xml: "<NFe/>",
  }),
}));

vi.mock("@/lib/expedicao-bff/console-auth", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    autenticarConsole: async (req: any, opts: any) => {
      estado.authCalls.push({ method: req.method, opts });
      return estado.auth;
    },
  };
});

vi.mock("@/lib/expedicao-bff/p4-1-f2-carga", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    carregarAvisoWhatsappP4: async (input: any) => {
      estado.chamadas.push({ fn: "aviso", input });
      return estado.aviso(input);
    },
    carregarPublicacaoCargaP4: async (input: any) => {
      estado.chamadas.push({ fn: "publicacao", input });
      return estado.publicacao(input);
    },
    publicarCargaP4: async (input: any) => {
      estado.chamadas.push({ fn: "publicar", input });
      return estado.publicar(input);
    },
    carregarEnderecosCargaP4: async (input: any) => {
      estado.chamadas.push({ fn: "enderecos", input });
      return estado.enderecos(input);
    },
    servirMapaCargaP4: async (input: any) => {
      estado.chamadas.push({ fn: "mapa", input });
      return estado.mapa(input);
    },
    carregarFechamentoCargaP4: async (input: any) => {
      estado.chamadas.push({ fn: "fechamento", input });
      return estado.fechamento(input);
    },
    gravarFechamentoCargaP4: async (input: any) => {
      estado.chamadas.push({ fn: "gravar", input });
      return estado.gravar(input);
    },
    conciliarCargaP4: async (input: any) => {
      estado.chamadas.push({ fn: "conciliar", input });
      return estado.conciliar(input);
    },
    gerarRomaneioPdfP4: async (input: any) => {
      estado.chamadas.push({ fn: "romaneio", input });
      return estado.romaneio(input);
    },
    gerarFechamentoPdfP4: async (input: any) => {
      estado.chamadas.push({ fn: "fechamentoPdf", input });
      return estado.fechamentoPdf(input);
    },
    carregarTimelineCargaP4: async (input: any) => {
      estado.chamadas.push({ fn: "timeline", input });
      return estado.timeline(input);
    },
  };
});

vi.mock("@/lib/expedicao-bff/p4-1-f2-pedido", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    carregarPedidoComercialFiscalP4: async (input: any) => {
      estado.chamadas.push({ fn: "pedido", input });
      return estado.pedido(input);
    },
    buscarNotaParaDocumentoFiscalP4: async (input: any) => {
      estado.chamadas.push({ fn: "nota", input });
      return estado.nota(input);
    },
    buscarLogoDocumentoFiscalP4: async () => null,
  };
});

function req(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
}

const KEY = { "idempotency-key": "idem-p4-1-f2-0001" };

async function importar(sub: string) {
  return import(`@/app/api/v1/expedicao-bff/${sub}/route`);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.clearAllMocks();
  estado.chamadas.length = 0;
  estado.authCalls.length = 0;
  estado.auth = {
    ok: true,
    sessao: { organizationId: ORG, userId: USER, papel: "manager" },
  };
  estado.aviso = async () => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    aviso: { primeira_publicacao: true, estado: "na_fila", motivo: null },
  });
  estado.publicacao = async () => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    publicacao: PUBLICACAO,
  });
  estado.publicar = async () => ({
    carga: { id: CARGA, numero: 1, status: "em_rota" },
    publicacao: { ...PUBLICACAO, status: "em_rota", primeira_publicacao: false },
    avisados: 1,
  });
  estado.enderecos = async () => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    enderecos: { total: 0, itens: [] },
  });
  estado.mapa = async () => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    mapa: MAPA,
  });
  estado.fechamento = async () => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    fechamento: FECHAMENTO,
  });
  estado.gravar = async () => ({
    carga: { id: CARGA, numero: 1, status: "montando" },
    fechamento: FECHAMENTO,
  });
  estado.conciliar = async () => ({
    carga: { id: CARGA, numero: 1, status: "concluida" },
    conciliacao: {
      ja_conciliada: false,
      baixados: 0,
      em_aberto: 0,
      total_baixado_cents: 0,
      linhas: [],
    },
  });
  estado.romaneio = async () => ({
    nome: "romaneio-carga-1.pdf",
    buffer: Buffer.from("%PDF-1.4 romaneio"),
  });
  estado.fechamentoPdf = async () => ({
    nome: "fechamento-carga-1.pdf",
    buffer: Buffer.from("%PDF-1.4 fechamento"),
  });
  estado.timeline = async () => ({
    cargaId: CARGA,
    eventos: [
      {
        id: "ev-1",
        tipo: "shipment_order.separado",
        rotulo: "Pedido separado",
        em: "2026-12-31T12:00:00.000Z",
        ator: null,
        resumo_antes: "A separar",
        resumo_depois: "Separado",
        motivo: null,
        detalhe_url: null,
      },
    ],
  });
  estado.pedido = async () => ({
    numero: "PED-0001",
    itens: [{ descricao: "Item", quantidade: 1, total_cents: 1000 }],
    total_cents: 1000,
    moeda: "BRL",
    condicao_pagamento: "À vista",
    situacao_fiscal: "Nota autorizada",
    documento_fiscal_url: `/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`,
    pedido_url: `/app/pedidos/${ORDER}`,
    reconferir: null,
  });
  estado.nota = async () => ({ serie: "1", numero: 10, xml: "<NFe/>" });
});

const ENV_SIDECAR = {
  url: process.env.FISCAL_SIDECAR_URL,
  secret: process.env.FISCAL_SIDECAR_SECRET,
};
afterAll(() => {
  if (ENV_SIDECAR.url === undefined) delete process.env.FISCAL_SIDECAR_URL;
  else process.env.FISCAL_SIDECAR_URL = ENV_SIDECAR.url;
  if (ENV_SIDECAR.secret === undefined) delete process.env.FISCAL_SIDECAR_SECRET;
  else process.env.FISCAL_SIDECAR_SECRET = ENV_SIDECAR.secret;
});

function erro404() {
  return import("@/lib/expedicao-bff/p4-1-cargas").then(({ CargaNaoEncontradaP4Error }) => {
    throw new CargaNaoEncontradaP4Error();
  });
}

describe("P4.1 F2 — rotas de leitura da carga", () => {
  it("GET aviso-whatsapp: viewer lê, no-store, tenant da sessão e 404 uniforme", async () => {
    estado.auth.sessao.papel = "viewer";
    const { GET } = await importar("cargas/[id]/aviso-whatsapp");
    const res = await GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/aviso-whatsapp`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      data: { primeira_publicacao: true, estado: "na_fila", motivo: null },
    });
    expect(estado.chamadas.find((c) => c.fn === "aviso")?.input).toMatchObject({
      organizationId: ORG,
      cargaId: CARGA,
    });
    expect(estado.authCalls[0]?.opts).toMatchObject({ escopo: "expedicao:read" });

    estado.aviso = erro404;
    const res404 = await GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/aviso-whatsapp`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(res404.status).toBe(404);
    expect(res404.headers.get("cache-control")).toBe("no-store");
    expect(await res404.json()).toEqual({
      error: { code: "not_found", message: "Recurso não encontrado." },
    });
  });

  it("SEG-02: excesso de GET enderecos/mapa na mesma sessão/org → 429 rate_limited no-store", async () => {
    estado.auth.sessao.organizationId = "0c000000-0000-4000-8000-0000000000f1";
    estado.auth.sessao.userId = "e0000000-0000-4000-8000-0000000000f1";
    const { GET } = await importar("cargas/[id]/enderecos");
    let ultima: Response | null = null;
    for (let i = 0; i < 31; i += 1) {
      ultima = await GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/enderecos`), {
        params: Promise.resolve({ id: CARGA }),
      });
    }
    expect(ultima?.status).toBe(429);
    expect(ultima?.headers.get("cache-control")).toBe("no-store");
    expect(ultima?.headers.get("retry-after")).toBe("60");
    expect((await ultima?.json()).error.code).toBe("rate_limited");

    estado.auth.sessao.organizationId = "0c000000-0000-4000-8000-0000000000f2";
    estado.auth.sessao.userId = "e0000000-0000-4000-8000-0000000000f2";
    const { GET: GETMapa } = await importar("cargas/[id]/mapa");
    let ultimoMapa: Response | null = null;
    for (let i = 0; i < 31; i += 1) {
      ultimoMapa = await GETMapa(req(`/api/v1/expedicao-bff/cargas/${CARGA}/mapa`), {
        params: Promise.resolve({ id: CARGA }),
      });
    }
    expect(ultimoMapa?.status).toBe(429);
    expect(ultimoMapa?.headers.get("cache-control")).toBe("no-store");
    expect((await ultimoMapa?.json()).error.code).toBe("rate_limited");
  });

  it("GET publicacao e enderecos devolvem envelope do servidor", async () => {
    const pub = await importar("cargas/[id]/publicacao");
    const resPub = await pub.GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/publicacao`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(resPub.status).toBe(200);
    expect(resPub.headers.get("cache-control")).toBe("no-store");
    expect(await resPub.json()).toEqual({ data: PUBLICACAO });

    const end = await importar("cargas/[id]/enderecos");
    const resEnd = await end.GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/enderecos`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(resEnd.status).toBe(200);
    expect(await resEnd.json()).toEqual({ data: { total: 0, itens: [] } });
  });

  it("GET mapa devolve imagem same-origin no-store com provedor/degradado nos headers", async () => {
    const { GET } = await importar("cargas/[id]/mapa");
    const res = await GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/mapa`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-mapa-provedor")).toBe("osm");
    expect(res.headers.get("x-mapa-degradado")).toBe("1");
    expect(res.headers.get("content-type")).toContain("image/svg+xml");
    expect(await res.text()).toContain("OpenStreetMap contributors");

    estado.mapa = erro404;
    const res404 = await GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/mapa`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(res404.status).toBe(404);
    expect((await res404.json()).error.code).toBe("not_found");
  });

  it("GET timeline: viewer lê eventos rotulados e erro vira 503", async () => {
    estado.auth.sessao.papel = "viewer";
    const { GET } = await importar("cargas/[id]/timeline");
    const res = await GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/timeline`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).data[0]).toMatchObject({ rotulo: "Pedido separado" });

    estado.timeline = async () => {
      throw new Error("db down");
    };
    const res503 = await GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/timeline`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(res503.status).toBe(503);
    expect((await res503.json()).error.code).toBe("unavailable");
  });
});

describe("P4.1 F2 — publicação da carga (gate sem Google)", () => {
  it("POST publicar: agent publica, relê do servidor e devolve meta de avisados", async () => {
    estado.auth.sessao.papel = "agent";
    const { POST } = await importar("cargas/[id]/publicar");
    const res = await POST(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/publicar`, {
        method: "POST",
        headers: KEY,
        body: { versao: 0 },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      data: { ...PUBLICACAO, status: "em_rota", primeira_publicacao: false },
      meta: { avisados: 1 },
    });
    expect(estado.chamadas.find((c) => c.fn === "publicar")?.input).toMatchObject({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      versao: 0,
    });
    expect(estado.authCalls[0]?.opts).toMatchObject({ escopo: "expedicao:write" });
  });

  it("POST publicar: sem Idempotency-Key, corpo extra ou viewer → recusa sem efeito", async () => {
    const { POST } = await importar("cargas/[id]/publicar");
    for (const [headers, body] of [
      [{}, { versao: 0 }],
      [KEY, { versao: 0, organization_id: ORG }],
      [KEY, { versao: -1 }],
    ] as Array<[Record<string, string>, unknown]>) {
      const res = await POST(
        req(`/api/v1/expedicao-bff/cargas/${CARGA}/publicar`, {
          method: "POST",
          headers,
          body,
        }),
        { params: Promise.resolve({ id: CARGA }) },
      );
      expect(res.status).toBe(422);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    estado.auth.sessao.papel = "viewer";
    const res403 = await POST(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/publicar`, {
        method: "POST",
        headers: KEY,
        body: { versao: 0 },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(res403.status).toBe(403);
    expect((await res403.json()).error.code).toBe("forbidden_role");
    expect(estado.chamadas.some((c) => c.fn === "publicar")).toBe(false);
  });

  it("POST publicar: gate 422 com pendências, CAS 409 e 404 uniforme", async () => {
    const { GatePublicacaoP4Error } = await import("@/lib/expedicao-bff/p4-1-erros");
    const { CargaEstadoConflitoP4Error } = await import("@/lib/expedicao-bff/p4-1-cargas");
    estado.publicar = async () => {
      throw new GatePublicacaoP4Error([
        {
          regra: "separacao",
          recurso: ORDER,
          motivo: "Pedido PED-0001 ainda não foi separado.",
          como_resolver: "Separe o pedido na seção Separação antes de publicar a rota.",
        },
      ]);
    };
    const { POST } = await importar("cargas/[id]/publicar");
    const res422 = await POST(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/publicar`, {
        method: "POST",
        headers: KEY,
        body: { versao: 0 },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(res422.status).toBe(422);
    const corpo422 = await res422.json();
    expect(corpo422.error.code).toBe("gate_publicacao");
    expect(corpo422.error.details.pendencias[0].regra).toBe("separacao");

    estado.publicar = async () => {
      throw new CargaEstadoConflitoP4Error("em_rota");
    };
    const res409 = await POST(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/publicar`, {
        method: "POST",
        headers: KEY,
        body: { versao: 0 },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(res409.status).toBe(409);
    expect((await res409.json()).error.code).toBe("state_conflict");

    estado.publicar = erro404;
    const res404 = await POST(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/publicar`, {
        method: "POST",
        headers: KEY,
        body: { versao: 0 },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(res404.status).toBe(404);
  });
});

describe("P4.1 F2 — fechamento, conciliação e PDFs", () => {
  it("GET fechamento: viewer lê; PUT fechamento: manager grava com linhas/conferidos", async () => {
    estado.auth.sessao.papel = "viewer";
    const { GET, PUT } = await importar("cargas/[id]/fechamento");
    const resGet = await GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/fechamento`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(resGet.status).toBe(200);
    expect(await resGet.json()).toEqual({ data: FECHAMENTO });

    const resPutViewer = await PUT(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/fechamento`, {
        method: "PUT",
        headers: KEY,
        body: { linhas: LINHAS_ZERO, conferidos: [ORDER] },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(resPutViewer.status).toBe(403);
    expect((await resPutViewer.json()).error.code).toBe("forbidden_role");

    estado.auth.sessao.papel = "manager";
    const resPut = await PUT(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/fechamento`, {
        method: "PUT",
        headers: KEY,
        body: {
          linhas: { ...LINHAS_ZERO, dinheiro_em_especie_contado_cents: 1000 },
          conferidos: [ORDER],
          conferente_nome: "Caixa Sintético",
          observacao: "Conferido",
        },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(resPut.status).toBe(200);
    expect(resPut.headers.get("cache-control")).toBe("no-store");
    const input = estado.chamadas.find((c) => c.fn === "gravar")?.input;
    expect(input).toMatchObject({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      conferidos: [ORDER],
      conferenteNome: "Caixa Sintético",
    });
    expect(input.linhas.dinheiro_em_especie_contado_cents).toBe(1000);
  });

  it("PUT fechamento: 422 sem key/campo extra/linha faltando e 409 de estado", async () => {
    const { CargaEstadoConflitoP4Error } = await import("@/lib/expedicao-bff/p4-1-cargas");
    const { PUT } = await importar("cargas/[id]/fechamento");
    for (const [headers, body] of [
      [{}, { linhas: LINHAS_ZERO, conferidos: [ORDER] }],
      [KEY, { linhas: LINHAS_ZERO, conferidos: [ORDER], organization_id: ORG }],
      [KEY, { linhas: { dinheiro_em_especie_contado_cents: 0 }, conferidos: [ORDER] }],
      [KEY, { linhas: { ...LINHAS_ZERO, dinheiro_em_especie_contado_cents: -1 }, conferidos: [] }],
    ] as Array<[Record<string, string>, unknown]>) {
      const res = await PUT(
        req(`/api/v1/expedicao-bff/cargas/${CARGA}/fechamento`, {
          method: "PUT",
          headers,
          body,
        }),
        { params: Promise.resolve({ id: CARGA }) },
      );
      expect(res.status).toBe(422);
    }
    expect(estado.chamadas.some((c) => c.fn === "gravar")).toBe(false);

    estado.gravar = async () => {
      throw new CargaEstadoConflitoP4Error("cancelada");
    };
    const res409 = await PUT(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/fechamento`, {
        method: "PUT",
        headers: KEY,
        body: { linhas: LINHAS_ZERO, conferidos: [ORDER] },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(res409.status).toBe(409);
    expect((await res409.json()).error.code).toBe("state_conflict");
  });

  it("POST conciliar: manager concilia; agent/viewer 403; corpo estrito; 409", async () => {
    const { POST } = await importar("cargas/[id]/conciliar");
    estado.auth.sessao.papel = "agent";
    const resAgent = await POST(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/conciliar`, {
        method: "POST",
        headers: KEY,
        body: { confirmacoes: [] },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(resAgent.status).toBe(403);
    expect(estado.chamadas.some((c) => c.fn === "conciliar")).toBe(false);

    estado.auth.sessao.papel = "manager";
    const resOk = await POST(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/conciliar`, {
        method: "POST",
        headers: KEY,
        body: {
          confirmacoes: [
            { order_id: ORDER, pago: true, valor_recebido_cents: 1000 },
          ],
        },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(resOk.status).toBe(200);
    expect(resOk.headers.get("cache-control")).toBe("no-store");
    expect(estado.chamadas.find((c) => c.fn === "conciliar")?.input).toMatchObject({
      organizationId: ORG,
      cargaId: CARGA,
      confirmacoes: [{ order_id: ORDER, pago: true, valor_recebido_cents: 1000 }],
    });

    for (const body of [
      { confirmacoes: [{ order_id: ORDER, pago: true, extra: 1 }] },
      { confirmacoes: [], organization_id: ORG },
    ]) {
      const res = await POST(
        req(`/api/v1/expedicao-bff/cargas/${CARGA}/conciliar`, {
          method: "POST",
          headers: KEY,
          body,
        }),
        { params: Promise.resolve({ id: CARGA }) },
      );
      expect(res.status).toBe(422);
    }
    const { CargaEstadoConflitoP4Error } = await import("@/lib/expedicao-bff/p4-1-cargas");
    estado.conciliar = async () => {
      throw new CargaEstadoConflitoP4Error("em_rota");
    };
    const res409 = await POST(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/conciliar`, {
        method: "POST",
        headers: KEY,
        body: { confirmacoes: [] },
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );
    expect(res409.status).toBe(409);
  });

  it("PDFs (romaneio e fechamento) são manager+, inline, no-store e 404 uniforme", async () => {
    estado.auth.sessao.papel = "agent";
    for (const [sub, fn] of [
      ["cargas/[id]/romaneio", "romaneio"],
      ["cargas/[id]/fechamento/pdf", "fechamentoPdf"],
    ] as const) {
      const mod = await importar(sub);
      const res403 = await mod.GET(
        req(`/api/v1/expedicao-bff/${sub.replace("[id]", CARGA)}`),
        { params: Promise.resolve({ id: CARGA }) },
      );
      expect(res403.status).toBe(403);
      expect(estado.chamadas.some((c) => c.fn === fn)).toBe(false);
    }

    estado.auth.sessao.papel = "manager";
    for (const [sub, fn, nome] of [
      ["cargas/[id]/romaneio", "romaneio", "romaneio-carga-1.pdf"],
      ["cargas/[id]/fechamento/pdf", "fechamentoPdf", "fechamento-carga-1.pdf"],
    ] as const) {
      const mod = await importar(sub);
      const res = await mod.GET(
        req(`/api/v1/expedicao-bff/${sub.replace("[id]", CARGA)}`),
        { params: Promise.resolve({ id: CARGA }) },
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/pdf");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("content-disposition")).toBe(`inline; filename="${nome}"`);
      expect(estado.chamadas.find((c) => c.fn === fn)?.input).toMatchObject({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
      });
      expect(Buffer.from(await res.arrayBuffer()).toString("utf8")).toContain("%PDF-");
    }

    estado.romaneio = erro404;
    const modRom = await importar("cargas/[id]/romaneio");
    const res404 = await modRom.GET(req(`/api/v1/expedicao-bff/cargas/${CARGA}/romaneio`), {
      params: Promise.resolve({ id: CARGA }),
    });
    expect(res404.status).toBe(404);
    expect((await res404.json()).error.code).toBe("not_found");
  });
});

describe("P4.1 F2 — pedido comercial/fiscal e documento fiscal", () => {
  it("GET comercial-fiscal: viewer lê, no-store, tenant da sessão e 404 uniforme", async () => {
    estado.auth.sessao.papel = "viewer";
    const { GET } = await importar("orders/[id]/comercial-fiscal");
    const res = await GET(req(`/api/v1/expedicao-bff/orders/${ORDER}/comercial-fiscal`), {
      params: Promise.resolve({ id: ORDER }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const corpo = await res.json();
    expect(corpo.data.numero).toBe("PED-0001");
    expect(corpo.data.moeda).toBe("BRL");
    expect(estado.chamadas.find((c) => c.fn === "pedido")?.input).toMatchObject({
      organizationId: ORG,
      orderId: ORDER,
    });

    const { PedidoNaoEncontradoP4Error } = await import("@/lib/expedicao-bff/p4-1-erros");
    estado.pedido = async () => {
      throw new PedidoNaoEncontradoP4Error();
    };
    const res404 = await GET(req(`/api/v1/expedicao-bff/orders/${ORDER}/comercial-fiscal`), {
      params: Promise.resolve({ id: ORDER }),
    });
    expect(res404.status).toBe(404);
    expect(await res404.json()).toEqual({
      error: { code: "not_found", message: "Recurso não encontrado." },
    });
  });

  it("GET documento-fiscal: 404 uniforme, 422 sem XML/sem sidecar (nunca vaza segredo)", async () => {
    const originalUrl = process.env.FISCAL_SIDECAR_URL;
    const originalSecret = process.env.FISCAL_SIDECAR_SECRET;
    delete process.env.FISCAL_SIDECAR_URL;
    delete process.env.FISCAL_SIDECAR_SECRET;
    try {
      const { GET } = await importar("orders/[id]/documento-fiscal");
      const res = await GET(req(`/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`), {
        params: Promise.resolve({ id: ORDER }),
      });
      expect(res.status).toBe(422);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const corpo = await res.json();
      expect(corpo.error.code).toBe("validation_failed");

      const { PedidoNaoEncontradoP4Error, ValidacaoP4Error } = await import(
        "@/lib/expedicao-bff/p4-1-erros"
      );
      estado.nota = async () => {
        throw new PedidoNaoEncontradoP4Error();
      };
      const res404 = await GET(req(`/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`), {
        params: Promise.resolve({ id: ORDER }),
      });
      expect(res404.status).toBe(404);
      expect(await res404.json()).toEqual({
        error: { code: "not_found", message: "Recurso não encontrado." },
      });

      estado.nota = async () => {
        throw new ValidacaoP4Error("Nota ainda sem XML autorizado.");
      };
      const resSemXml = await GET(req(`/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`), {
        params: Promise.resolve({ id: ORDER }),
      });
      expect(resSemXml.status).toBe(422);
      expect((await resSemXml.json()).error.code).toBe("validation_failed");
    } finally {
      if (originalUrl !== undefined) process.env.FISCAL_SIDECAR_URL = originalUrl;
      if (originalSecret !== undefined) process.env.FISCAL_SIDECAR_SECRET = originalSecret;
    }
  });

  it("GET documento-fiscal: DANFE feliz pelo sidecar com no-store, sem vazar segredo; 422/503 tratados", async () => {
    const originalUrl = process.env.FISCAL_SIDECAR_URL;
    const originalSecret = process.env.FISCAL_SIDECAR_SECRET;
    const segredo = "segredo-sintetico-danfe-123";
    process.env.FISCAL_SIDECAR_URL = "https://sidecar.example.invalid";
    process.env.FISCAL_SIDECAR_SECRET = segredo;
    try {
      const { GET } = await importar("orders/[id]/documento-fiscal");
      const pdfBase64 = Buffer.from("%PDF-1.4 danfe sintetico").toString("base64");
      const fetchOk = vi.fn(async () =>
        new Response(JSON.stringify({ ok: true, pdf_base64: pdfBase64 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", fetchOk);
      const res = await GET(req(`/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`), {
        params: Promise.resolve({ id: ORDER }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/pdf");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("content-disposition")).toBe(
        'attachment; filename="danfe-1-10.pdf"',
      );
      const corpoPdf = Buffer.from(await res.arrayBuffer()).toString("utf8");
      expect(corpoPdf).toContain("%PDF-1.4 danfe sintetico");
      expect(corpoPdf).not.toContain(segredo);
      expect(JSON.stringify([...res.headers.entries()])).not.toContain(segredo);
      const urlChamada = String((fetchOk.mock.calls[0] as unknown[])[0]);
      expect(urlChamada).toBe("https://sidecar.example.invalid/danfe");
      const init = (fetchOk.mock.calls[0] as unknown[])[1] as RequestInit;
      expect((init.headers as Record<string, string>)["X-Fiscal-Secret"]).toBe(segredo);
      expect(JSON.parse(String(init.body))).toEqual({ xml: "<NFe/>" });

      // Sidecar devolve mensagem contendo o segredo → resposta genérica, sem vazar.
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          new Response(JSON.stringify({ ok: false, mensagem: `falha com ${segredo}` }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
      const res422 = await GET(req(`/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`), {
        params: Promise.resolve({ id: ORDER }),
      });
      expect(res422.status).toBe(422);
      const texto422 = JSON.stringify(await res422.json());
      expect(texto422).toContain("DANFE indisponível.");
      expect(texto422).not.toContain(segredo);

      // Sidecar inalcançável → 503 unavailable.
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error(`connect ECONNREFUSED ${segredo}`);
        }),
      );
      const res503 = await GET(req(`/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`), {
        params: Promise.resolve({ id: ORDER }),
      });
      expect(res503.status).toBe(503);
      const texto503 = JSON.stringify(await res503.json());
      expect(JSON.parse(texto503).error.code).toBe("unavailable");
      expect(texto503).not.toContain(segredo);

      // URL inválida/HTTP em produção é recusada; em teste (NODE_ENV=test) o
      // gate HTTPS vale para produção e a URL má formada continua 422.
      process.env.FISCAL_SIDECAR_URL = "nao-e-url";
      const resUrlInvalida = await GET(
        req(`/api/v1/expedicao-bff/orders/${ORDER}/documento-fiscal`),
        { params: Promise.resolve({ id: ORDER }) },
      );
      expect(resUrlInvalida.status).toBe(422);
    } finally {
      if (originalUrl === undefined) delete process.env.FISCAL_SIDECAR_URL;
      else process.env.FISCAL_SIDECAR_URL = originalUrl;
      if (originalSecret === undefined) delete process.env.FISCAL_SIDECAR_SECRET;
      else process.env.FISCAL_SIDECAR_SECRET = originalSecret;
    }
  });
});
