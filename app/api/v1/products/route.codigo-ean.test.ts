/**
 * Produtos — código automático `P-000001`, EAN opcional e código imutável.
 *
 * Dublê PostgREST mínimo: guarda payloads de insert/update, responde RPC do
 * contador, aplica `.eq()` nas leituras exatas e devolve erro 23505 com o nome
 * do índice, que é como a rota distingue conflito de código de conflito de EAN.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { PATCH } from "./[id]/route";
import { GET, POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const EAN = "7891234567895";
const EAN_8 = "96385074";

interface Erro {
  code: string;
  message: string;
}

interface Linha {
  id: string;
  organization_id: string;
  codigo: string;
  ean?: string | null;
  nome: string;
  marca?: string | null;
  categoria?: string | null;
  ativo?: boolean;
}

function supabaseFake(estado: {
  linhas?: Linha[];
  atual?: Record<string, unknown> | null;
  rpcRespostas?: Array<{ data: unknown; error: unknown }>;
  errosInsert?: Array<Erro | null>;
  errosUpdate?: Array<Erro | null>;
}) {
  const linhas = estado.linhas ?? [];
  const inseridos: Record<string, unknown>[] = [];
  const atualizados: Record<string, unknown>[] = [];
  const rpcs: Array<{ nome: string; args: unknown }> = [];
  const leiturasExatas: Record<string, unknown>[] = [];

  const rpcRespostas = [...(estado.rpcRespostas ?? [])];
  const errosInsert = [...(estado.errosInsert ?? [])];
  const errosUpdate = [...(estado.errosUpdate ?? [])];

  function cadeia() {
    let op: "select" | "insert" | "update" = "select";
    let payload: Record<string, unknown> | null = null;
    let limites: number | null = null;
    const filtros: Record<string, unknown> = {};
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.or = () => q;
    q.order = () => q;
    q.eq = (col: string, valor: unknown) => {
      filtros[col] = valor;
      return q;
    };
    q.limit = (n: number) => {
      limites = n;
      const filtradas = linhas.filter((l) =>
        Object.entries(filtros).every(
          ([col, valor]) => (l as unknown as Record<string, unknown>)[col] === valor,
        ),
      );
      return Promise.resolve({ data: filtradas.slice(0, limites), error: null });
    };
    q.insert = (p: Record<string, unknown>) => {
      op = "insert";
      payload = p;
      inseridos.push(p);
      return q;
    };
    q.update = (p: Record<string, unknown>) => {
      op = "update";
      payload = p;
      atualizados.push(p);
      return q;
    };
    q.maybeSingle = () => {
      if (op === "update") {
        const erro = errosUpdate.length > 0 ? errosUpdate.shift()! : null;
        if (erro) return Promise.resolve({ data: null, error: erro });
        return Promise.resolve({
          data: { ...(estado.atual ?? {}), ...(payload ?? {}) },
          error: null,
        });
      }
      leiturasExatas.push({ ...filtros });
      const achado = linhas.find((l) =>
        Object.entries(filtros).every(
          ([col, valor]) => (l as unknown as Record<string, unknown>)[col] === valor,
        ),
      );
      if (achado) return Promise.resolve({ data: achado, error: null });
      if (estado.atual && filtros.id === estado.atual.id) {
        return Promise.resolve({ data: estado.atual, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    };
    q.single = () => {
      if (op === "insert") {
        const erro = errosInsert.length > 0 ? errosInsert.shift()! : null;
        if (erro) return Promise.resolve({ data: null, error: erro });
        return Promise.resolve({
          data: { id: "prod-criado", ...(payload ?? {}) },
          error: null,
        });
      }
      return Promise.resolve({ data: estado.atual ?? null, error: null });
    };
    return q;
  }

  const fake = {
    from: () => cadeia(),
    rpc: (nome: string, args: unknown) => {
      rpcs.push({ nome, args });
      const resposta = rpcRespostas.shift() ?? { data: "P-000001", error: null };
      return Promise.resolve(resposta);
    },
  };

  return { fake, inseridos, atualizados, rpcs, leiturasExatas };
}

function jsonReq(caminho: string, metodo: string, body: unknown): NextRequest {
  return new NextRequest(`http://x${caminho}`, {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function ctx(id = "prod-1") {
  return { params: Promise.resolve({ id }) } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, is_platform_admin: false },
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
  vi.mocked(audit).mockResolvedValue(undefined as never);
});

describe("POST /api/v1/products — código automático e EAN", () => {
  it("sem codigo chama fn_proximo_codigo_produto da org e grava P-000001", async () => {
    const db = supabaseFake({});
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(jsonReq("/api/v1/products", "POST", { nome: "Produto", preco_cents: 1000 }));
    expect(res.status).toBe(201);
    expect(db.rpcs).toEqual([
      { nome: "fn_proximo_codigo_produto", args: { p_org: ORG } },
    ]);
    expect(db.inseridos[0]).toMatchObject({
      organization_id: ORG,
      codigo: "P-000001",
      origem: "manual",
      nome: "Produto",
    });
    expect(audit).toHaveBeenCalled();
  });

  it("codigo informado continua funcionando e NÃO chama o gerador", async () => {
    const db = supabaseFake({});
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(
      jsonReq("/api/v1/products", "POST", {
        codigo: "  SKU-1 ",
        nome: "Produto",
        preco_cents: 1000,
      }),
    );
    expect(res.status).toBe(201);
    expect(db.rpcs).toHaveLength(0);
    expect(db.inseridos[0]?.codigo).toBe("SKU-1");
  });

  it("codigo vazio também gera automático (tela nova pode mandar string vazia)", async () => {
    const db = supabaseFake({ rpcRespostas: [{ data: "P-000007", error: null }] });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(
      jsonReq("/api/v1/products", "POST", { codigo: "", nome: "Produto", preco_cents: 1000 }),
    );
    expect(res.status).toBe(201);
    expect(db.inseridos[0]?.codigo).toBe("P-000007");
  });

  it("EAN válido é normalizado para dígitos no insert", async () => {
    const db = supabaseFake({});
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(
      jsonReq("/api/v1/products", "POST", {
        nome: "Produto",
        preco_cents: 1000,
        ean: "789.1234.56789-5",
      }),
    );
    expect(res.status).toBe(201);
    expect(db.inseridos[0]?.ean).toBe(EAN);
  });

  it("EAN inválido devolve 422 nomeando o campo e não insere", async () => {
    const db = supabaseFake({});
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(
      jsonReq("/api/v1/products", "POST", {
        nome: "Produto",
        preco_cents: 1000,
        ean: "7891234567890",
      }),
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details: { ean?: string[] } } };
    expect(body.error.details.ean?.[0]).toMatch(/EAN\/GTIN inválido/);
    expect(db.inseridos).toHaveLength(0);
  });

  it("EAN duplicado na mesma org devolve 409 com a mensagem do EAN", async () => {
    const db = supabaseFake({
      errosInsert: [
        {
          code: "23505",
          message: 'duplicate key value violates unique constraint "catalog_products_org_ean_key"',
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(
      jsonReq("/api/v1/products", "POST", { nome: "Produto", preco_cents: 1000, ean: EAN }),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      error: { code: string; message: string; details?: { ean?: string[] } };
    };
    expect(body.error.code).toBe("conflict");
    expect(body.error.message).toContain("EAN");
    expect(body.error.details?.ean?.[0]).toContain("EAN");
  });

  it("código explícito duplicado continua 409 de código", async () => {
    const db = supabaseFake({
      errosInsert: [
        {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "catalog_products_org_codigo_key"',
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(
      jsonReq("/api/v1/products", "POST", {
        codigo: "SKU-1",
        nome: "Produto",
        preco_cents: 1000,
      }),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain(
      "código",
    );
  });

  it("corrida no código automático: 23505 de código tenta o próximo número e insere", async () => {
    const db = supabaseFake({
      rpcRespostas: [
        { data: "P-000001", error: null },
        { data: "P-000002", error: null },
      ],
      errosInsert: [
        {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "catalog_products_org_codigo_key"',
        },
        null,
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(
      jsonReq("/api/v1/products", "POST", { nome: "Produto", preco_cents: 1000 }),
    );
    expect(res.status).toBe(201);
    expect(db.rpcs).toHaveLength(2);
    expect(db.inseridos.map((p) => p.codigo)).toEqual(["P-000001", "P-000002"]);
  });

  it("erro no RPC do contador devolve 500 sem inserir", async () => {
    const db = supabaseFake({
      rpcRespostas: [{ data: null, error: { message: "sem permissão" } }],
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await POST(
      jsonReq("/api/v1/products", "POST", { nome: "Produto", preco_cents: 1000 }),
    );
    expect(res.status).toBe(500);
    expect(db.inseridos).toHaveLength(0);
  });
});

describe("PATCH /api/v1/products/:id — código imutável e EAN", () => {
  it("recusa alterar codigo com 422 nomeando o campo, sem update", async () => {
    const db = supabaseFake({
      atual: { id: "prod-1", organization_id: ORG, cst_ibscbs: null, cclass_trib: null },
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await PATCH(
      jsonReq("/api/v1/products/prod-1", "PATCH", { codigo: "OUTRO" }),
      ctx(),
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details: { codigo?: string[] } } };
    expect(body.error.details.codigo?.[0]).toMatch(/não pode ser alterado/);
    expect(db.atualizados).toHaveLength(0);
  });

  it("PATCH de EAN normaliza para dígitos e grava", async () => {
    const db = supabaseFake({
      atual: { id: "prod-1", organization_id: ORG, cst_ibscbs: null, cclass_trib: null },
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await PATCH(
      jsonReq("/api/v1/products/prod-1", "PATCH", { ean: "963 850 74" }),
      ctx(),
    );
    expect(res.status).toBe(200);
    expect(db.atualizados[0]).toMatchObject({ ean: EAN_8 });
  });

  it("PATCH com ean vazio limpa para null", async () => {
    const db = supabaseFake({
      atual: { id: "prod-1", organization_id: ORG, cst_ibscbs: null, cclass_trib: null },
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await PATCH(
      jsonReq("/api/v1/products/prod-1", "PATCH", { ean: "" }),
      ctx(),
    );
    expect(res.status).toBe(200);
    expect(db.atualizados[0]).toMatchObject({ ean: null });
  });

  it("PATCH de EAN inválido devolve 422 sem update", async () => {
    const db = supabaseFake({
      atual: { id: "prod-1", organization_id: ORG, cst_ibscbs: null, cclass_trib: null },
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await PATCH(
      jsonReq("/api/v1/products/prod-1", "PATCH", { ean: "123456789" }),
      ctx(),
    );
    expect(res.status).toBe(422);
    expect(db.atualizados).toHaveLength(0);
  });

  it("PATCH de EAN duplicado devolve 409 com a mensagem do EAN", async () => {
    const db = supabaseFake({
      atual: { id: "prod-1", organization_id: ORG, cst_ibscbs: null, cclass_trib: null },
      errosUpdate: [
        {
          code: "23505",
          message: 'duplicate key value violates unique constraint "catalog_products_org_ean_key"',
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await PATCH(
      jsonReq("/api/v1/products/prod-1", "PATCH", { ean: EAN }),
      ctx(),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      error: { code: string; message: string; details?: { ean?: string[] } };
    };
    expect(body.error.code).toBe("conflict");
    expect(body.error.message).toContain("EAN");
    expect(body.error.details?.ean?.[0]).toContain("EAN");
  });
});

describe("GET /api/v1/products?busca= — casamento exato por codigo OU ean", () => {
  it("acha pelo campo ean e devolve o produto no topo", async () => {
    const produtoEan: Linha = {
      id: "p-ean",
      organization_id: ORG,
      codigo: "SKU-9",
      ean: EAN,
      nome: "Zzz produto com EAN",
      marca: null,
      categoria: null,
      ativo: true,
    };
    const db = supabaseFake({
      linhas: [
        { id: "p-outro", organization_id: ORG, codigo: "X-1", nome: "AAA outro", ativo: true },
        produtoEan,
      ],
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await GET(new NextRequest(`http://x/api/v1/products?busca=${EAN}&limite=2`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Linha[] };
    expect(body.data[0]?.id).toBe("p-ean");
    expect(body.data.filter((p) => p.id === "p-ean")).toHaveLength(1);
    expect(db.leiturasExatas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ organization_id: ORG, codigo: EAN }),
        expect.objectContaining({ organization_id: ORG, ean: EAN }),
      ]),
    );
  });

  it("código legado que guarda EAN em codigo continua sendo encontrado", async () => {
    const legado: Linha = {
      id: "p-legado",
      organization_id: ORG,
      codigo: EAN,
      nome: "Zzz legado",
      ativo: true,
    };
    const db = supabaseFake({
      linhas: [legado, { id: "p-outro", organization_id: ORG, codigo: "X", nome: "AAA", ativo: true }],
    });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);

    const res = await GET(new NextRequest(`http://x/api/v1/products?busca=${EAN}&limite=1`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Linha[] };
    expect(body.data[0]?.id).toBe("p-legado");
    expect(db.leiturasExatas.some((f) => f.codigo === EAN && f.organization_id === ORG)).toBe(true);
  });

  it("busca que não é EAN válido não consulta ean", async () => {
    const db = supabaseFake({ linhas: [] });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);
    const res = await GET(new NextRequest("http://x/api/v1/products?busca=SKU-1"));
    expect(res.status).toBe(200);
    expect(db.leiturasExatas.every((f) => !("ean" in f))).toBe(true);
  });

  it("sem busca não faz leitura exata extra", async () => {
    const db = supabaseFake({ linhas: [] });
    vi.mocked(createClient).mockResolvedValue(db.fake as never);
    const res = await GET(new NextRequest("http://x/api/v1/products"));
    expect(res.status).toBe(200);
    expect(db.leiturasExatas).toHaveLength(0);
  });
});
