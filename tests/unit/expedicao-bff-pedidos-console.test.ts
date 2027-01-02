/* eslint-disable @typescript-eslint/no-explicit-any -- fake do PostgREST e sessão mockada (teste) */
import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Fase 1 leitura — `GET /api/v1/expedicao-bff/commercial-orders` e `/[id]`.
 *
 * Mede o contrato do CTO (02/01/2027): sessão de console com
 * `expedicao:read`, tenant só da sessão, query estrita (allowlist, 422
 * `validacao`), filtros/baldes de contato, período no fuso da organização
 * (`organizations.timezone`, default America/Sao_Paulo) devolvido em
 * `data.fuso_horario`, ordem `numero` desc, total real com teto de 200 linhas, nome do contato
 * (fantasia → display_name → name) com fallback no snapshot, vendedores por
 * nome, detalhe com itens/contato mínimo/totais derivados no servidor, 404
 * uniforme, 500 genérico sem detalhe e resposta sem segredo/PII extra.
 */

const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000002";
const COMPANY_A = "a0000000-0000-4000-8000-000000000001";
const USER_A = "e0000000-0000-4000-8000-0000000000a1";
const VENDEDOR_A = "e0000000-0000-4000-8000-0000000000b2";
const VIEWER = "e0000000-0000-4000-8000-0000000000c3";
const REVOGADO = "e0000000-0000-4000-8000-0000000000d4";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ESCOPOS = {
  viewer: ["expedicao:read"],
  agent: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
  manager: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
} as const;

const SESSAO = {
  id: "sessao-1",
  organizationId: ORG_A,
  userId: USER_A,
  papel: "viewer" as const,
  companyUuid: COMPANY_A,
  scope: [...ESCOPOS.viewer],
  expiraEm: "2099-01-01T00:00:00.000Z",
  jti: "jti-1",
  efemera: true,
};

const estado = vi.hoisted(() => ({
  naoAutenticado: false,
  escopoNegado: false,
  papel: "viewer" as "viewer" | "agent" | "manager",
  authCalls: [] as Array<{ method: string; escopo?: string; permitirQuery: string[] }>,
  nomes: new Map<string, string | null>(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

vi.mock("@/lib/expedicao-bff/console-auth", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  const { fail } = await import("@/lib/api/wrappers");
  const requestTentaTenant = real.requestTentaTenant as (
    req: NextRequest,
    permitir?: readonly string[],
  ) => string | null;
  const NO_STORE = real.NO_STORE as Record<string, string>;
  return {
    ...real,
    autenticarConsole: async (
      req: NextRequest,
      opts: { requestId: string; escopo?: string; permitirQuery?: readonly string[] },
    ) => {
      estado.authCalls.push({
        method: req.method,
        escopo: opts.escopo,
        permitirQuery: [...(opts.permitirQuery ?? [])],
      });
      if (estado.naoAutenticado) {
        return {
          ok: false,
          response: fail("unauthenticated", "Sessão inválida.", 401, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      const tentativa = requestTentaTenant(req, opts.permitirQuery ?? []);
      if (tentativa) {
        return {
          ok: false,
          response: fail("invalid_request", "Requisição inválida.", 400, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      const escopos = ESCOPOS[estado.papel];
      if (opts.escopo && (!escopos.includes(opts.escopo as never) || estado.escopoNegado)) {
        return {
          ok: false,
          response: fail("forbidden_role", "Permissão insuficiente.", 403, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      return {
        ok: true,
        sessao: { ...SESSAO, papel: estado.papel, scope: [...escopos] },
        usuario: { id: USER_A },
        requestId: opts.requestId,
      };
    },
  };
});

vi.mock("@/lib/users/nome-do-atendente", () => ({
  nomesDosAtendentes: async (ids: Array<string | null | undefined>) => {
    const mapa = new Map<string, string | null>();
    for (const id of ids) {
      if (typeof id === "string" && estado.nomes.has(id)) {
        mapa.set(id, estado.nomes.get(id) ?? null);
      }
    }
    return mapa;
  },
}));

import { createAdminClient } from "@/lib/supabase/admin";
import { GET as getLista } from "@/app/api/v1/expedicao-bff/commercial-orders/route";
import { GET as getDetalhe } from "@/app/api/v1/expedicao-bff/commercial-orders/[id]/route";
import { ORIGENS_DO_PEDIDO, STATUS_DO_PEDIDO } from "@/lib/schemas/pedidos";

type Row = Record<string, any>;

class FakeDb {
  tabelas: Record<string, Row[]> = {
    commercial_orders: [],
    contacts: [],
    commercial_order_items: [],
    user_organizations: [],
  };
  falharEm: string | null = null;
  from(tabela: string) {
    return new FakeQuery(this, tabela);
  }
  linhas(tabela: string): Row[] {
    if (!this.tabelas[tabela]) this.tabelas[tabela] = [];
    return this.tabelas[tabela]!;
  }
}

function separarTopLevel(expr: string): string[] {
  const partes: string[] = [];
  let atual = "";
  let nivel = 0;
  for (const ch of expr) {
    if (ch === "(") nivel += 1;
    if (ch === ")") nivel -= 1;
    if (ch === "," && nivel === 0) {
      partes.push(atual);
      atual = "";
    } else {
      atual += ch;
    }
  }
  if (atual) partes.push(atual);
  return partes;
}

function condicaoOr(expr: string): (row: Row) => boolean {
  const termos = separarTopLevel(expr).map((termo) => {
    const isNull = /^([^.]+)\.is\.null$/.exec(termo);
    if (isNull) return (row: Row) => row[isNull[1]!] === null || row[isNull[1]!] === undefined;
    const eqVazio = /^([^.]+)\.eq\.$/.exec(termo);
    if (eqVazio) return (row: Row) => row[eqVazio[1]!] === "";
    const inLista = /^([^.]+)\.in\.\(([^)]*)\)$/.exec(termo);
    if (inLista) {
      const ids = (inLista[2] ?? "").split(",").filter(Boolean);
      return (row: Row) => ids.includes(String(row[inLista[1]!]));
    }
    throw new Error(`or não suportado no teste: ${termo}`);
  });
  return (row) => termos.some((fn) => fn(row));
}

class FakeQuery {
  private cols = "*";
  private opts: Record<string, any> = {};
  private filtros: Array<(row: Row) => boolean> = [];
  private ordens: Array<{ col: string; asc: boolean }> = [];
  private de = 0;
  private ate = Number.MAX_SAFE_INTEGER;
  private limite: number | null = null;
  private modo: "many" | "maybeSingle" = "many";

  constructor(
    private readonly db: FakeDb,
    private readonly tabela: string,
  ) {}

  select(cols = "*", opts: Record<string, any> = {}): this {
    this.cols = cols;
    this.opts = opts;
    return this;
  }
  eq(col: string, val: unknown): this {
    this.filtros.push((row) => row[col] === val);
    return this;
  }
  gte(col: string, val: unknown): this {
    this.filtros.push((row) => String(row[col] ?? "") >= String(val));
    return this;
  }
  lt(col: string, val: unknown): this {
    this.filtros.push((row) => String(row[col] ?? "") < String(val));
    return this;
  }
  neq(col: string, val: unknown): this {
    this.filtros.push((row) => row[col] !== val);
    return this;
  }
  in(col: string, vals: unknown[]): this {
    this.filtros.push((row) => vals.includes(row[col]));
    return this;
  }
  is(col: string, val: unknown): this {
    this.filtros.push((row) =>
      val === null ? row[col] === null || row[col] === undefined : row[col] === val,
    );
    return this;
  }
  or(expr: string): this {
    const fn = condicaoOr(expr);
    this.filtros.push(fn);
    return this;
  }
  order(col: string, opts: { ascending?: boolean } = {}): this {
    this.ordens.push({ col, asc: opts.ascending !== false });
    return this;
  }
  range(de: number, ate: number): this {
    this.de = de;
    this.ate = ate;
    return this;
  }
  limit(n: number): this {
    this.limite = n;
    return this;
  }
  maybeSingle(): this {
    this.modo = "maybeSingle";
    return this;
  }

  private projetar(row: Row): Row {
    if (this.cols === "*" || this.cols.trim() === "") return { ...row };
    const campos = this.cols.split(",").map((c) => c.trim()).filter(Boolean);
    const saida: Row = {};
    for (const campo of campos) {
      if (campo in row) saida[campo] = row[campo];
    }
    return saida;
  }

  private executar() {
    if (this.db.falharEm === this.tabela) {
      return { data: null, error: { message: "falha sintetica" }, count: null };
    }
    let linhas = this.db.linhas(this.tabela).filter((row) => this.filtros.every((fn) => fn(row)));
    const count = this.opts.count === "exact" ? linhas.length : null;
    linhas = linhas.slice();
    for (let i = this.ordens.length - 1; i >= 0; i -= 1) {
      const { col, asc } = this.ordens[i]!;
      linhas.sort((a, b) => {
        const va = a[col];
        const vb = b[col];
        if (va === vb) return 0;
        if (va === null || va === undefined) return asc ? -1 : 1;
        if (vb === null || vb === undefined) return asc ? 1 : -1;
        if (typeof va === "number" && typeof vb === "number") return asc ? va - vb : vb - va;
        return asc
          ? String(va).localeCompare(String(vb))
          : String(vb).localeCompare(String(va));
      });
    }
    if (this.limite !== null) linhas = linhas.slice(0, this.limite);
    if (this.de > this.ate) {
      linhas = [];
    } else {
      linhas = linhas.slice(this.de, this.ate + 1);
    }
    const projetadas = linhas.map((row) => this.projetar(row));
    if (this.modo === "maybeSingle") {
      return { data: projetadas[0] ?? null, error: null, count };
    }
    return { data: projetadas, error: null, count };
  }

  then(resolve: (valor: unknown) => unknown, reject?: (erro: unknown) => unknown) {
    return Promise.resolve()
      .then(() => this.executar())
      .then(resolve, reject);
  }
}

function pedido(over: Row = {}): Row {
  return {
    id: randomUUID(),
    organization_id: ORG_A,
    numero: 1,
    numero_mercos: null,
    contact_id: null,
    cliente_nome: "Snapshot",
    cliente_documento: null,
    created_by: null,
    vendedor_user_id: null,
    vendedor_nome: null,
    status: "aprovado",
    origem: "vendedor",
    moeda: "BRL",
    subtotal_cents: 1000,
    desconto_cents: 0,
    desconto_pct: null,
    frete_cents: 0,
    total_cents: 1000,
    condicao_pagamento: null,
    exige_nf: false,
    forma_pagamento: null,
    price_table_id: null,
    informacoes_fiscais: null,
    observacoes: null,
    obs_interna: null,
    endereco_entrega: null,
    transportadora_nome: null,
    rastreamento: null,
    contato_no_cliente: null,
    modalidade_frete: "retirada",
    previsao_entrega: null,
    parcelas: [],
    created_at: "2026-10-14T12:00:00.000Z",
    updated_at: "2026-10-14T12:00:00.000Z",
    mercos_sincronizado_em: null,
    mercos_ultima_mudanca: null,
    mercos_observacoes: null,
    ...over,
  };
}

function contato(over: Row = {}): Row {
  return {
    id: randomUUID(),
    organization_id: ORG_A,
    name: "Nome",
    display_name: null,
    fantasia: null,
    phone_number: null,
    email: null,
    cnpj: null,
    source_metadata: {},
    logradouro: null,
    numero_end: null,
    complemento: null,
    bairro: null,
    cidade: null,
    uf: null,
    cep: null,
    ...over,
  };
}

function item(over: Row = {}): Row {
  return {
    id: randomUUID(),
    organization_id: ORG_A,
    order_id: "order",
    product_id: null,
    produto_codigo: "P-1",
    produto_nome: "Produto",
    quantidade: 1,
    preco_unit_cents: 1000,
    desconto_pct: 0,
    subtotal_cents: 1000,
    posicao: 1,
    ...over,
  };
}

let db: FakeDb;

beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeDb();
  vi.mocked(createAdminClient).mockReturnValue(db as never);
  estado.naoAutenticado = false;
  estado.escopoNegado = false;
  estado.papel = "viewer";
  estado.authCalls.length = 0;
  estado.nomes.clear();
  estado.nomes.set(VENDEDOR_A, "Vendedora Ana");
  estado.nomes.set(VIEWER, "Somente Leitura");
});

function reqLista(query = ""): NextRequest {
  return new NextRequest(
    `https://console.exemplo.invalid/api/v1/expedicao-bff/commercial-orders${query}`,
    { method: "GET" },
  );
}

function reqDetalhe(id: string, query = "", headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(
    `https://console.exemplo.invalid/api/v1/expedicao-bff/commercial-orders/${id}${query}`,
    { method: "GET", headers },
  );
}

const CTX_DETALHE = (id: string) => ({ params: Promise.resolve({ id }) });

function conferirHeaders(res: Response): void {
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  expect(res.headers.get("pragma")).toBe("no-cache");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-request-id")).toMatch(UUID_RE);
}

describe("GET /commercial-orders (lista)", () => {
  it("lista com envelope, opções, vendedores resolvidos e contato fantasia→snapshot sem vazar extra", async () => {
    const c1 = contato({
      fantasia: "Fantasia Ltda",
      display_name: "Display",
      name: "Razão",
      source_metadata: { segredo_contato: "nao-vazar" },
    });
    const c2 = contato({ name: "Só o Nome" });
    const o1 = pedido({
      numero: 3,
      contact_id: c1.id,
      cliente_nome: "Snapshot antigo 3",
      created_by: VENDEDOR_A,
      token_secreto: "nao-vazar",
    });
    const o2 = pedido({
      numero: 1,
      contact_id: c2.id,
      cliente_nome: "Snapshot antigo 1",
      vendedor_user_id: VENDEDOR_A,
      vendedor_nome: null,
    });
    const o3 = pedido({
      numero: 2,
      contact_id: null,
      cliente_nome: "Cliente do snapshot",
      vendedor_nome: "VENDEDOR JB",
    });
    const oSemContatoVinculado = pedido({
      numero: 4,
      contact_id: "11111111-1111-4111-8111-111111111111",
      cliente_nome: "Snapshot sem cadastro",
    });
    db.tabelas.contacts = [c1, c2];
    db.tabelas.commercial_orders = [o1, o2, o3, oSemContatoVinculado];
    db.tabelas.user_organizations = [
      { organization_id: ORG_A, user_id: VENDEDOR_A, role: "agent", vende: true, revoked_at: null },
      { organization_id: ORG_A, user_id: VIEWER, role: "viewer", vende: true, revoked_at: null },
      { organization_id: ORG_A, user_id: REVOGADO, role: "agent", vende: true, revoked_at: "2026-01-01T00:00:00Z" },
    ];

    const res = await getLista(reqLista());
    expect(res.status).toBe(200);
    conferirHeaders(res);
    const body = await res.json();
    expect(estado.authCalls[0]).toMatchObject({ method: "GET", escopo: "expedicao:read" });
    expect(body.data.total).toBe(4);
    expect(body.data.pagina).toBe(1);
    expect(body.data.por_pagina).toBe(50);
    expect(body.data.limite).toBe(200);
    // Sem linha em `organizations` o fuso cai no padrão do produto.
    expect(body.data.fuso_horario).toBe("America/Sao_Paulo");
    expect(body.data.opcoes).toEqual({
      status: [...STATUS_DO_PEDIDO],
      origens: [...ORIGENS_DO_PEDIDO],
    });
    expect(body.data.vendedores).toEqual([{ id: VENDEDOR_A, nome: "Vendedora Ana" }]);
    expect(body.data.pedidos.map((p: Row) => p.numero)).toEqual([4, 3, 2, 1]);
    expect(body.data.pedidos.map((p: Row) => p.cliente_nome)).toEqual([
      "Snapshot sem cadastro",
      "Fantasia Ltda",
      "Cliente do snapshot",
      "Só o Nome",
    ]);
    expect(body.data.pedidos.find((p: Row) => p.numero === 3).emitente_nome).toBe("Vendedora Ana");
    // vendedor_user_id resolvido por nome (o console lê vendedor_nome); pedido
    // Mercos sem usuário no CRM mantém o nome bruto da coluna.
    expect(body.data.pedidos.find((p: Row) => p.numero === 1).vendedor_nome).toBe(
      "Vendedora Ana",
    );
    expect(body.data.pedidos.find((p: Row) => p.numero === 2).vendedor_nome).toBe(
      "VENDEDOR JB",
    );
    expect(body.meta.gerado_em).toBeTruthy();
    expect(Number.isNaN(Date.parse(body.meta.gerado_em))).toBe(false);
    const cru = JSON.stringify(body);
    expect(cru).not.toContain("nao-vazar");
    expect(cru).not.toContain("segredo_contato");
    expect(cru).not.toContain("token_secreto");
  });

  it("aplica filtros de status/origem/vendedor, cidade/UF pelos contatos e o balde sem_cidade", async () => {
    const cCanoinhas = contato({ cidade: "Canoinhas", uf: "SC" });
    const cMafra = contato({ cidade: "Mafra", uf: "SC" });
    const cSemCidade = contato({ cidade: null, uf: "SC" });
    const cCidadeVazia = contato({ cidade: "", uf: "SC" });
    const cOutraOrg = contato({ organization_id: ORG_B, cidade: null });
    const o1 = pedido({
      numero: 1,
      status: "aprovado",
      origem: "vendedor",
      vendedor_user_id: VENDEDOR_A,
      contact_id: cCanoinhas.id,
    });
    const o2 = pedido({
      numero: 2,
      status: "cancelado",
      origem: "ia",
      contact_id: cMafra.id,
    });
    const o3 = pedido({ numero: 3, status: "aprovado", origem: "whatsapp", contact_id: null });
    const o4 = pedido({ numero: 4, status: "aprovado", origem: "b2b", contact_id: cSemCidade.id });
    const o5 = pedido({ numero: 5, status: "entregue", origem: "vendedor", contact_id: cCidadeVazia.id });
    const fora = pedido({ numero: 99, organization_id: ORG_B, contact_id: cOutraOrg.id });
    db.tabelas.contacts = [cCanoinhas, cMafra, cSemCidade, cCidadeVazia, cOutraOrg];
    db.tabelas.commercial_orders = [o1, o2, o3, o4, o5, fora];

    const res1 = await getLista(
      reqLista(`?status=aprovado&origem=vendedor&vendedor=${VENDEDOR_A}`),
    );
    expect(res1.status).toBe(200);
    expect((await res1.json()).data.pedidos.map((p: Row) => p.id)).toEqual([o1.id]);

    const resVendedor = await getLista(reqLista(`?vendedor=${VENDEDOR_A}`));
    expect(resVendedor.status).toBe(200);
    expect((await resVendedor.json()).data.pedidos.map((p: Row) => p.id)).toEqual([o1.id]);

    const res2 = await getLista(reqLista("?cidade=Canoinhas&uf=SC"));
    expect(res2.status).toBe(200);
    expect((await res2.json()).data.pedidos.map((p: Row) => p.id)).toEqual([o1.id]);

    const res3 = await getLista(reqLista("?cidade=Mafra"));
    expect(res3.status).toBe(200);
    expect((await res3.json()).data.pedidos.map((p: Row) => p.id)).toEqual([o2.id]);

    const resUf = await getLista(reqLista("?uf=SC"));
    expect(resUf.status).toBe(200);
    const dataUf = (await resUf.json()).data;
    expect(dataUf.pedidos.map((p: Row) => p.id).sort()).toEqual(
      [o1.id, o2.id, o4.id, o5.id].sort(),
    );
    expect(dataUf.total).toBe(4);

    const resCidadeUf = await getLista(reqLista("?cidade=Canoinhas&uf=SC"));
    expect(resCidadeUf.status).toBe(200);
    expect((await resCidadeUf.json()).data.pedidos.map((p: Row) => p.id)).toEqual([o1.id]);

    const res4 = await getLista(reqLista("?sem_cidade=1"));
    expect(res4.status).toBe(200);
    const data4 = (await res4.json()).data;
    expect(data4.pedidos.map((p: Row) => p.id).sort()).toEqual([o3.id, o4.id, o5.id].sort());
    expect(data4.total).toBe(3);

    const resVazia = await getLista(reqLista("?cidade=Inexistente"));
    expect(resVazia.status).toBe(200);
    expect((await resVazia.json()).data).toMatchObject({ pedidos: [], total: 0 });
  });

  it("contato vinculado sem nome cai no snapshot e, sem snapshot, vira Sem nome", async () => {
    const cSemNome = contato({ name: null, display_name: null, fantasia: null });
    const cMascara = contato({ name: "****", display_name: null, fantasia: null });
    const oComSnapshot = pedido({
      numero: 2,
      contact_id: cSemNome.id,
      cliente_nome: "Snapshot do pedido",
    });
    const oSemSnapshot = pedido({ numero: 1, contact_id: cMascara.id, cliente_nome: "" });
    db.tabelas.contacts = [cSemNome, cMascara];
    db.tabelas.commercial_orders = [oComSnapshot, oSemSnapshot];

    const res = await getLista(reqLista());
    expect(res.status).toBe(200);
    const data = (await res.json()).data;
    expect(data.pedidos.map((p: Row) => p.cliente_nome)).toEqual([
      "Snapshot do pedido",
      "Sem nome",
    ]);
  });

  it("filtra created_at pela janela do dia em America/Sao_Paulo (não em UTC)", async () => {
    db.tabelas.commercial_orders = [
      pedido({ numero: 1, created_at: "2026-10-14T02:59:59.999Z" }),
      pedido({ numero: 2, created_at: "2026-10-14T03:00:00.000Z" }),
      pedido({ numero: 3, created_at: "2026-10-15T02:59:59.999Z" }),
      pedido({ numero: 4, created_at: "2026-10-15T03:00:00.000Z" }),
      pedido({ numero: 5, created_at: "2026-10-13T12:00:00.000Z" }),
    ];
    const res = await getLista(reqLista("?de=2026-10-14&ate=2026-10-14"));
    expect(res.status).toBe(200);
    const data = (await res.json()).data;
    expect(data.pedidos.map((p: Row) => p.numero)).toEqual([3, 2]);
    expect(data.total).toBe(2);
  });

  it("usa o organizations.timezone da sessão em data.fuso_horario e na janela de de/ate", async () => {
    // Manaus = UTC-4 (sem horário de verão): o dia 2026-10-14 vai de 04:00Z a 04:00Z do dia 15.
    db.tabelas.organizations = [
      { id: ORG_A, timezone: "America/Manaus" },
      { id: ORG_B, timezone: "UTC" },
    ];
    db.tabelas.commercial_orders = [
      pedido({ numero: 1, created_at: "2026-10-14T03:30:00.000Z" }),
      pedido({ numero: 2, created_at: "2026-10-14T04:00:00.000Z" }),
      pedido({ numero: 3, created_at: "2026-10-15T03:59:59.999Z" }),
      pedido({ numero: 4, created_at: "2026-10-15T04:00:00.000Z" }),
    ];
    const res = await getLista(reqLista("?de=2026-10-14&ate=2026-10-14"));
    expect(res.status).toBe(200);
    conferirHeaders(res);
    const data = (await res.json()).data;
    expect(data.fuso_horario).toBe("America/Manaus");
    expect(data.pedidos.map((p: Row) => p.numero)).toEqual([3, 2]);
    expect(data.total).toBe(2);
  });

  it("fuso ausente, vazio ou inválido em organizations.timezone cai em America/Sao_Paulo (e não lança)", async () => {
    const casos: Array<{ timezone: unknown; rotulo: string }> = [
      { timezone: null, rotulo: "null" },
      { timezone: "", rotulo: "vazio" },
      { timezone: "   ", rotulo: "espacos" },
      { timezone: "America/Asunción", rotulo: "acento" },
      { timezone: "Asuncion", rotulo: "sem_area" },
      { timezone: 123, rotulo: "nao_string" },
    ];
    for (const caso of casos) {
      db = new FakeDb();
      vi.mocked(createAdminClient).mockReturnValue(db as never);
      db.tabelas.organizations = [{ id: ORG_A, timezone: caso.timezone }];
      db.tabelas.commercial_orders = [
        pedido({ numero: 1, created_at: "2026-10-14T02:59:59.999Z" }),
        pedido({ numero: 2, created_at: "2026-10-14T03:00:00.000Z" }),
        pedido({ numero: 3, created_at: "2026-10-15T02:59:59.999Z" }),
        pedido({ numero: 4, created_at: "2026-10-15T03:00:00.000Z" }),
      ];
      const res = await getLista(reqLista("?de=2026-10-14&ate=2026-10-14"));
      expect(res.status, caso.rotulo).toBe(200);
      const data = (await res.json()).data;
      expect(data.fuso_horario, caso.rotulo).toBe("America/Sao_Paulo");
      // Janela de São Paulo (UTC-3): 03:00Z do dia 14 até 03:00Z do dia 15.
      expect(data.pedidos.map((p: Row) => p.numero), caso.rotulo).toEqual([3, 2]);
    }
  });

  it("falha ao ler organizations.timezone não derruba a lista: degrada para America/Sao_Paulo", async () => {
    db.falharEm = "organizations";
    db.tabelas.commercial_orders = [pedido({ numero: 7, created_at: "2026-10-14T12:00:00.000Z" })];
    const res = await getLista(reqLista("?de=2026-10-14&ate=2026-10-14"));
    expect(res.status).toBe(200);
    const data = (await res.json()).data;
    expect(data.fuso_horario).toBe("America/Sao_Paulo");
    expect(data.pedidos.map((p: Row) => p.numero)).toEqual([7]);
  });

  it("respeita o teto total de 200 linhas anunciando o total real com count exact", async () => {
    db.tabelas.commercial_orders = [
      ...Array.from({ length: 205 }, (_, i) => pedido({ numero: i + 1 })),
      pedido({ numero: 999, organization_id: ORG_B }),
    ];
    const p1 = await (await getLista(reqLista("?por_pagina=100&pagina=1"))).json();
    expect(p1.data.pedidos).toHaveLength(100);
    expect(p1.data.pedidos[0].numero).toBe(205);
    expect(p1.data.pedidos[99].numero).toBe(106);
    expect(p1.data.total).toBe(205);
    expect(p1.data.pagina).toBe(1);
    expect(p1.data.por_pagina).toBe(100);

    const p2 = await (await getLista(reqLista("?por_pagina=100&pagina=2"))).json();
    expect(p2.data.pedidos).toHaveLength(100);
    expect(p2.data.pedidos[0].numero).toBe(105);
    expect(p2.data.pedidos[99].numero).toBe(6);
    expect(p2.data.total).toBe(205);

    const p3 = await (await getLista(reqLista("?por_pagina=100&pagina=3"))).json();
    expect(p3.data.pedidos).toEqual([]);
    expect(p3.data.total).toBe(205);
    expect(p3.data.pagina).toBe(3);

    const pFora = await (await getLista(reqLista("?por_pagina=50&pagina=99"))).json();
    expect(pFora.data.pedidos).toEqual([]);
    expect(pFora.data.total).toBe(205);
  });

  it("recusa query inválida, tenant em query e tenant em header sem tocar o banco", async () => {
    db.tabelas.commercial_orders = [pedido({ numero: 1 })];
    const invalidas = [
      "?status=invalido",
      "?origem=desconhecida",
      "?vendedor=nao-e-uuid",
      "?cidade=",
      "?uf=sc",
      "?uf=SC&sem_cidade=1",
      "?cidade=Canoinhas&sem_cidade=1",
      "?sem_cidade=0",
      "?de=2026-02-31",
      "?ate=2026-13-01",
      "?pagina=0",
      "?pagina=-1",
      "?pagina=1.5",
      "?por_pagina=0",
      "?por_pagina=101",
      "?foo=SEGREDO_NA_QUERY",
      `?organization_id=${ORG_A}`,
      "?status=aprovado&status=aprovado",
      "?Status=aprovado",
    ];
    for (const query of invalidas) {
      const res = await getLista(reqLista(query));
      expect(res.status, query).toBe(422);
      conferirHeaders(res);
      const corpo = await res.json();
      expect(corpo.error.code, query).toBe("validacao");
      expect(JSON.stringify(corpo), query).not.toContain("SEGREDO_NA_QUERY");
    }

    const header = await getLista(
      new NextRequest("https://console.exemplo.invalid/api/v1/expedicao-bff/commercial-orders", {
        method: "GET",
        headers: { "x-organization-id": ORG_A },
      }),
    );
    expect(header.status).toBe(400);
    conferirHeaders(header);
    expect((await header.json()).error.code).toBe("invalid_request");
  });

  it("401 sem sessão e 403 sem escopo, com headers no-store/private em todos", async () => {
    estado.naoAutenticado = true;
    const semSessao = await getLista(reqLista());
    expect(semSessao.status).toBe(401);
    conferirHeaders(semSessao);
    expect((await semSessao.json()).error.code).toBe("unauthenticated");

    estado.naoAutenticado = false;
    estado.escopoNegado = true;
    const semEscopo = await getLista(reqLista());
    expect(semEscopo.status).toBe(403);
    conferirHeaders(semEscopo);
    expect((await semEscopo.json()).error.code).toBe("forbidden_role");
  });

  it("falha de banco vira 500 genérico sem detalhe nem stack", async () => {
    db.falharEm = "commercial_orders";
    const res = await getLista(reqLista());
    expect(res.status).toBe(500);
    conferirHeaders(res);
    const corpo = await res.json();
    expect(corpo).toEqual({
      error: { code: "internal_error", message: "Não foi possível carregar os pedidos." },
    });
  });
});

describe("GET /commercial-orders/[id] (detalhe)", () => {
  it("devolve pedido com nome do contato, itens ordenados, contato mínimo e totais derivados", async () => {
    const c = contato({
      fantasia: "Fantasia Ltda",
      display_name: "Display",
      name: "Razão",
      cnpj: "12345678000199",
      phone_number: "+5547999990000",
      email: "cliente@exemplo.invalid",
      logradouro: "Rua X",
      numero_end: "123",
      complemento: null,
      bairro: "Centro",
      cidade: "Canoinhas",
      uf: "SC",
      cep: "89460-000",
      source_metadata: { segredo_contato: "nao-vazar", mercos: { cidade: "Outra" } },
    });
    const id = randomUUID();
    const ordem = pedido({
      id,
      numero: 42,
      contact_id: c.id,
      cliente_nome: "Snapshot antigo",
      created_by: VENDEDOR_A,
      vendedor_user_id: VENDEDOR_A,
      vendedor_nome: null,
      subtotal_cents: 3500,
      desconto_cents: 100,
      desconto_pct: 5,
      frete_cents: 200,
      total_cents: 3600,
      token_secreto: "nao-vazar",
    });
    const i1 = item({
      order_id: id,
      produto_nome: "Item A",
      quantidade: 2,
      preco_unit_cents: 1000,
      subtotal_cents: 2000,
      posicao: 1,
    });
    const i2 = item({
      order_id: id,
      produto_nome: "Item B",
      quantidade: 3,
      preco_unit_cents: 500,
      subtotal_cents: 1500,
      posicao: 2,
    });
    db.tabelas.contacts = [c];
    db.tabelas.commercial_orders = [ordem];
    db.tabelas.commercial_order_items = [i2, i1];

    const res = await getDetalhe(reqDetalhe(id), CTX_DETALHE(id));
    expect(res.status).toBe(200);
    conferirHeaders(res);
    expect(estado.authCalls[0]).toMatchObject({ method: "GET", escopo: "expedicao:read" });
    const body = await res.json();
    expect(body.data.pedido.id).toBe(id);
    expect(body.data.pedido.numero).toBe(42);
    expect(body.data.pedido.cliente_nome).toBe("Fantasia Ltda");
    expect(body.data.pedido.emitente_nome).toBe("Vendedora Ana");
    expect(body.data.pedido.vendedor_nome).toBe("Vendedora Ana");
    expect(body.data.itens.map((i: Row) => i.produto_nome)).toEqual(["Item A", "Item B"]);
    expect(body.data.itens.map((i: Row) => i.id)).toEqual([i1.id, i2.id]);
    expect(body.data.contato).toEqual({
      id: c.id,
      nome: "Fantasia Ltda",
      documento: "12345678000199",
      fone: "+5547999990000",
      email: "cliente@exemplo.invalid",
      cidade: "Canoinhas",
      uf: "SC",
      endereco: "Rua X, 123 — Centro, Canoinhas/SC, 89460-000",
    });
    expect(body.data.totais).toEqual({
      itens: 2,
      subtotal_cents: 3500,
      desconto_cents: 100,
      frete_cents: 200,
      total_cents: 3600,
    });
    const cru = JSON.stringify(body);
    expect(cru).not.toContain("nao-vazar");
    expect(cru).not.toContain("segredo_contato");
    expect(cru).not.toContain("token_secreto");
  });

  it("subtotal_cents dos totais é o campo gravado do pedido (legado), não a soma recalculada", async () => {
    const id = randomUUID();
    db.tabelas.commercial_orders = [
      pedido({
        id,
        numero: 8,
        subtotal_cents: 9999,
        desconto_cents: 0,
        frete_cents: 0,
        total_cents: 9999,
      }),
    ];
    db.tabelas.commercial_order_items = [
      item({ order_id: id, quantidade: 1, preco_unit_cents: 1000, subtotal_cents: 1000 }),
    ];
    const res = await getDetalhe(reqDetalhe(id), CTX_DETALHE(id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.totais).toEqual({
      itens: 1,
      subtotal_cents: 9999,
      desconto_cents: 0,
      frete_cents: 0,
      total_cents: 9999,
    });
  });

  it("contato vinculado sem nome cai no snapshot do pedido também no detalhe", async () => {
    const id = randomUUID();
    const cSemNome = contato({ name: null, display_name: null, fantasia: null });
    db.tabelas.contacts = [cSemNome];
    db.tabelas.commercial_orders = [
      pedido({ id, numero: 9, contact_id: cSemNome.id, cliente_nome: "Snapshot detalhe" }),
    ];
    const res = await getDetalhe(reqDetalhe(id), CTX_DETALHE(id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.pedido.cliente_nome).toBe("Snapshot detalhe");
    expect(body.data.contato.nome).toBe("Snapshot detalhe");
  });

  it("sem contato vinculado mantém snapshot e contato null", async () => {
    const id = randomUUID();
    db.tabelas.commercial_orders = [
      pedido({
        id,
        numero: 7,
        contact_id: null,
        cliente_nome: "Cliente avulso",
        subtotal_cents: 0,
        total_cents: 0,
      }),
    ];
    const res = await getDetalhe(reqDetalhe(id), CTX_DETALHE(id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.pedido.cliente_nome).toBe("Cliente avulso");
    expect(body.data.contato).toBeNull();
    expect(body.data.itens).toEqual([]);
    expect(body.data.totais).toEqual({
      itens: 0,
      subtotal_cents: 0,
      desconto_cents: 0,
      frete_cents: 0,
      total_cents: 0,
    });
  });

  it("id inválido, inexistente ou de outra org devolvem o MESMO 404 uniforme", async () => {
    const idOutraOrg = randomUUID();
    const idInexistente = randomUUID();
    db.tabelas.commercial_orders = [
      pedido({ id: idOutraOrg, organization_id: ORG_B, numero: 1 }),
    ];
    const respostas = await Promise.all([
      getDetalhe(reqDetalhe("nao-e-uuid"), CTX_DETALHE("nao-e-uuid")),
      getDetalhe(reqDetalhe(idInexistente), CTX_DETALHE(idInexistente)),
      getDetalhe(reqDetalhe(idOutraOrg), CTX_DETALHE(idOutraOrg)),
    ]);
    const corpos: unknown[] = [];
    for (const res of respostas) {
      expect(res.status).toBe(404);
      conferirHeaders(res);
      corpos.push(await res.json());
    }
    expect(corpos[0]).toEqual(corpos[1]);
    expect(corpos[1]).toEqual(corpos[2]);
    expect(corpos[0]).toEqual({
      error: { code: "not_found", message: "Pedido não encontrado." },
    });
  });

  it("recusa qualquer query no detalhe com 422 validacao (e tenant no header com 400)", async () => {
    const id = randomUUID();
    db.tabelas.commercial_orders = [pedido({ id })];

    estado.naoAutenticado = true;
    const semSessao = await getDetalhe(reqDetalhe(id), CTX_DETALHE(id));
    expect(semSessao.status).toBe(401);
    conferirHeaders(semSessao);

    estado.naoAutenticado = false;
    estado.escopoNegado = true;
    const semEscopo = await getDetalhe(reqDetalhe(id), CTX_DETALHE(id));
    expect(semEscopo.status).toBe(403);
    conferirHeaders(semEscopo);

    estado.escopoNegado = false;
    const comTenant = await getDetalhe(reqDetalhe(id, "", { "x-tenant": ORG_A }), CTX_DETALHE(id));
    expect(comTenant.status).toBe(400);
    conferirHeaders(comTenant);

    for (const query of [
      "?foo=bar",
      "?tenant=acme",
      `?organization_id=${ORG_A}`,
      "?Status=aprovado",
    ]) {
      const res = await getDetalhe(reqDetalhe(id, query), CTX_DETALHE(id));
      expect(res.status, query).toBe(422);
      conferirHeaders(res);
      expect((await res.json()).error.code, query).toBe("validacao");
    }
  });

  it("falha de banco vira 500 genérico sem detalhe", async () => {
    const id = randomUUID();
    db.falharEm = "commercial_orders";
    const res = await getDetalhe(reqDetalhe(id), CTX_DETALHE(id));
    expect(res.status).toBe(500);
    conferirHeaders(res);
    expect(await res.json()).toEqual({
      error: { code: "internal_error", message: "Não foi possível carregar os pedidos." },
    });
  });
});
