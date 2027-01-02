/* eslint-disable @typescript-eslint/no-explicit-any -- fake do PostgREST e sessão mockada (teste) */
import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Recorte 1 — Cargas F1 (SOMENTE LEITURA) do console:
 *   GET /api/v1/expedicao-bff/cargas
 *   GET /api/v1/expedicao-bff/cargas/[id]
 *   GET /api/v1/expedicao-bff/cargas/[id]/rota
 *
 * O fake do Supabase segue o PostgREST real: rejeita coluna desconhecida
 * (42703, lição do #1454) e rejeita consulta em tabela tenant-aware SEM filtro
 * `organization_id` — prova que o tenant vem só da sessão e não vaza entre
 * organizações. Cobre filtros/ordem/paginação/teto, 422/404 uniforme/500,
 * headers, ausência de PII em log e a leitura de rota reusando o carregador
 * legado (`carregarCargaComParadas`).
 */

const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000002";
const COMPANY_A = "a0000000-0000-4000-8000-000000000001";
const USER_A = "e0000000-0000-4000-8000-0000000000a1";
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
  logsErro: [] as unknown[][],
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

vi.mock("@/lib/logger", () => ({
  logger: {
    error: (...args: unknown[]) => {
      estado.logsErro.push(args);
    },
    warn: () => undefined,
    info: () => undefined,
    debug: () => undefined,
  },
}));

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

import { createAdminClient } from "@/lib/supabase/admin";
import { GET as getLista } from "@/app/api/v1/expedicao-bff/cargas/route";
import { GET as getDetalhe } from "@/app/api/v1/expedicao-bff/cargas/[id]/route";
import { GET as getRota } from "@/app/api/v1/expedicao-bff/cargas/[id]/rota/route";
import {
  CARGAS_CONSOLE_HEADERS,
  TETO_LEITURA_CARGAS_CONSOLE,
} from "@/lib/expedicao-bff/cargas-console";
import { STATUS_DA_CARGA } from "@/lib/schemas/expedicao";

type Row = Record<string, any>;

/** Colunas reais (subset usado pelo BFF/legado); qualquer outra é erro 42703. */
const COLUNAS_POR_TABELA: Record<string, readonly string[] | "*"> = {
  shipments: [
    "id", "organization_id", "numero", "placa", "veiculo_tipo", "motorista_nome", "status",
    "created_at", "updated_at", "created_by", "rota_em", "rota_versao", "rota_geojson",
    "rota_versao_confirmada", "rota_confirmada_em", "saida_prevista", "started_at",
    "started_by", "finished_at", "origem_endereco", "origem_lat", "origem_lng",
    "retornar_origem", "tempo_parada_min", "distancia_m", "duracao_s",
  ],
  shipment_orders: [
    "id", "organization_id", "shipment_id", "order_id", "sequencia", "status",
    "separado_em", "separado_por", "reconferir_em", "reconferir_motivo", "destination_id",
    "veiculo_id", "motorista_id", "sequencia_veiculo", "janela_inicio", "janela_fim",
    "conferido", "entregue_em", "created_at", "updated_at",
  ],
  commercial_orders: [
    "id", "organization_id", "numero", "numero_mercos", "cliente_nome", "contact_id",
    "endereco_entrega", "total_cents", "status",
  ],
  contacts: [
    "id", "organization_id", "fantasia", "display_name", "name", "phone_number",
    "logradouro", "numero_end", "complemento", "bairro", "cidade", "uf", "cep",
    "latitude", "longitude", "geo_status", "geo_fonte",
  ],
  expedicao_correspondencia: [
    "id", "organization_id", "entidade", "nexus_id", "fleetbase_id", "metadata", "created_at",
  ],
  commercial_order_items: [
    "organization_id", "order_id", "posicao", "produto_codigo", "produto_nome", "quantidade",
  ],
  catalog_products: [
    "organization_id", "codigo", "peso_bruto_kg", "altura_cm", "largura_cm", "comprimento_cm",
  ],
  shipment_destinations: [
    "id", "organization_id", "endereco", "numero", "complemento", "bairro", "cidade", "uf",
    "cep", "latitude", "longitude", "geo_status", "geo_fonte", "geo_precisao_m",
    "recuperacao_status", "endereco_original", "endereco_recuperado", "confianca", "metodo",
    "entrada_id", "entrada_confirmada_em",
  ],
  shipment_destination_google_checks: "*",
  endereco_entradas: [
    "id", "organization_id", "referencia", "marcado_em", "confirmacoes", "confirmado_em",
  ],
  organizations: [
    "id", "logradouro", "numero_end", "complemento", "bairro", "cidade", "uf", "cep",
  ],
  shipment_positions: [
    "id", "organization_id", "shipment_id", "latitude", "longitude", "precisao_m", "em",
  ],
  shipment_route_versions: [
    "id", "organization_id", "shipment_id", "versao", "algoritmo", "veiculos", "distancia_m",
    "duracao_s", "tempo_execucao_ms", "criado_em", "criado_por", "ativa",
  ],
};

// Só `organizations` é filtrada por `id`; todas as outras tabelas do BFF são
// tenant-aware e EXIGEM `.eq("organization_id", ...)` (o fake reprova sem).
const TABELAS_SEM_ORG_FILTER = new Set(["organizations"]);

class FakeDb {
  tabelas: Record<string, Row[]> = {};
  falharEm: string | null = null;
  consultas: string[] = [];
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
  private filtros: Array<{ fn: (row: Row) => boolean; tipo: string; col: string }> = [];
  private ordens: Array<{ col: string; asc: boolean }> = [];
  private de = 0;
  private ate = Number.MAX_SAFE_INTEGER;
  private limite: number | null = null;
  private modo: "many" | "maybeSingle" | "single" = "many";
  private erroSelecao: { message: string; code: string } | null = null;

  constructor(
    private readonly db: FakeDb,
    private readonly tabela: string,
  ) {}

  select(cols = "*", opts: Record<string, any> = {}): this {
    this.cols = cols;
    this.opts = opts;
    const esperadas = COLUNAS_POR_TABELA[this.tabela];
    if (esperadas && esperadas !== "*") {
      const pedidas = String(cols)
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      const desconhecida = pedidas.find(
        (c) => c !== "*" && c !== "id" && !esperadas.includes(c),
      );
      if (desconhecida && pedidas.length > 0 && !pedidas.includes("*")) {
        this.erroSelecao = {
          message: `column ${this.tabela}.${desconhecida} does not exist`,
          code: "42703",
        };
      }
    }
    return this;
  }
  eq(col: string, val: unknown): this {
    this.filtros.push({ fn: (row) => row[col] === val, tipo: "eq", col });
    return this;
  }
  gte(col: string, val: unknown): this {
    this.filtros.push({ fn: (row) => String(row[col] ?? "") >= String(val), tipo: "gte", col });
    return this;
  }
  lt(col: string, val: unknown): this {
    this.filtros.push({ fn: (row) => String(row[col] ?? "") < String(val), tipo: "lt", col });
    return this;
  }
  neq(col: string, val: unknown): this {
    this.filtros.push({ fn: (row) => row[col] !== val, tipo: "neq", col });
    return this;
  }
  in(col: string, vals: unknown[]): this {
    this.filtros.push({ fn: (row) => vals.includes(row[col]), tipo: "in", col });
    return this;
  }
  is(col: string, val: unknown): this {
    this.filtros.push({
      fn: (row) =>
        val === null ? row[col] === null || row[col] === undefined : row[col] === val,
      tipo: "is",
      col,
    });
    return this;
  }
  or(expr: string): this {
    this.filtros.push({ fn: condicaoOr(expr), tipo: "or", col: "" });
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
  single(): this {
    this.modo = "single";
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
    this.db.consultas.push(this.tabela);
    if (this.erroSelecao) {
      return { data: null, error: this.erroSelecao, count: null };
    }
    if (this.db.falharEm === this.tabela) {
      return { data: null, error: { message: "falha sintetica", code: "XX000" }, count: null };
    }
    if (
      !TABELAS_SEM_ORG_FILTER.has(this.tabela) &&
      !this.filtros.some((f) => f.tipo === "eq" && f.col === "organization_id")
    ) {
      return {
        data: null,
        error: { message: `sem filtro organization_id em ${this.tabela}`, code: "PGRST301" },
        count: null,
      };
    }
    let linhas = this.db.linhas(this.tabela).filter((row) => this.filtros.every((f) => f.fn(row)));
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
        return asc ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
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
    if (this.modo === "single") {
      if (projetadas.length !== 1) {
        return {
          data: null,
          error: { message: "PGRST116: JSON object requested, multiple (or no) rows returned" },
          count,
        };
      }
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

function carga(over: Row = {}): Row {
  return {
    id: randomUUID(),
    organization_id: ORG_A,
    numero: 1,
    placa: "ABC1D23",
    veiculo_tipo: "VUC",
    motorista_nome: "Motorista Sintético",
    status: "montando",
    created_at: "2027-01-02T12:00:00.000Z",
    updated_at: "2027-01-02T12:00:00.000Z",
    created_by: USER_A,
    rota_em: null,
    rota_versao: 0,
    rota_geojson: null,
    rota_versao_confirmada: null,
    rota_confirmada_em: null,
    saida_prevista: null,
    started_at: null,
    started_by: null,
    finished_at: null,
    origem_endereco: null,
    origem_lat: null,
    origem_lng: null,
    retornar_origem: false,
    tempo_parada_min: 0,
    distancia_m: null,
    duracao_s: null,
    ...over,
  };
}

function pedido(over: Row = {}): Row {
  return {
    id: randomUUID(),
    organization_id: ORG_A,
    numero: 1,
    numero_mercos: null,
    cliente_nome: "Cliente Snapshot",
    contact_id: null,
    endereco_entrega: "Rua Sintética, 10",
    total_cents: 1000,
    status: "expedido",
    ...over,
  };
}

function contato(over: Row = {}): Row {
  return {
    id: randomUUID(),
    organization_id: ORG_A,
    fantasia: null,
    display_name: null,
    name: null,
    phone_number: null,
    logradouro: null,
    numero_end: null,
    complemento: null,
    bairro: null,
    cidade: null,
    uf: null,
    cep: null,
    latitude: null,
    longitude: null,
    geo_status: null,
    geo_fonte: null,
    ...over,
  };
}

function itemCarga(over: Row = {}): Row {
  return {
    id: randomUUID(),
    organization_id: ORG_A,
    shipment_id: "carga",
    order_id: "pedido",
    sequencia: 1,
    status: "na_carga",
    separado_em: null,
    separado_por: null,
    reconferir_em: null,
    reconferir_motivo: null,
    destination_id: null,
    veiculo_id: null,
    motorista_id: null,
    sequencia_veiculo: null,
    janela_inicio: null,
    janela_fim: null,
    conferido: false,
    entregue_em: null,
    created_at: "2027-01-02T12:00:00.000Z",
    updated_at: "2027-01-02T12:00:00.000Z",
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
  estado.logsErro.length = 0;
});

function reqLista(query = "", headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(
    `https://console.exemplo.invalid/api/v1/expedicao-bff/cargas${query}`,
    { method: "GET", headers },
  );
}

function reqDetalhe(
  id: string,
  query = "",
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(
    `https://console.exemplo.invalid/api/v1/expedicao-bff/cargas/${id}${query}`,
    { method: "GET", headers },
  );
}

function reqRota(id: string, query = "", headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(
    `https://console.exemplo.invalid/api/v1/expedicao-bff/cargas/${id}/rota${query}`,
    { method: "GET", headers },
  );
}

const CTX = (id: string) => ({ params: Promise.resolve({ id }) });

function conferirHeaders(res: Response): void {
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  expect(res.headers.get("pragma")).toBe("no-cache");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-request-id")).toMatch(UUID_RE);
}

async function corpo(res: Response): Promise<any> {
  return JSON.parse(await res.text());
}

describe("GET /cargas (lista — Recorte 1 somente leitura)", () => {
  it("200: envelope, opcoes.status, ordem created_at desc/id desc, total exact e só a org da sessão", async () => {
    const c1 = carga({ numero: 1, created_at: "2027-01-01T10:00:00.000Z" });
    const c2 = carga({ numero: 2, created_at: "2027-01-02T10:00:00.000Z" });
    const c3 = carga({
      numero: 3,
      created_at: "2027-01-02T10:00:00.000Z",
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    });
    const deOutraOrg = carga({ organization_id: ORG_B, numero: 99 });
    db.tabelas.shipments = [c1, c2, c3, deOutraOrg];

    const res = await getLista(reqLista());
    expect(res.status).toBe(200);
    conferirHeaders(res);
    const body = await corpo(res);
    expect(body.data.total).toBe(3);
    expect(body.data.pagina).toBe(1);
    expect(body.data.por_pagina).toBe(50);
    expect(body.data.limite).toBe(TETO_LEITURA_CARGAS_CONSOLE);
    expect(body.data.opcoes.status).toEqual([...STATUS_DA_CARGA]);
    expect(body.meta.gerado_em).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // created_at desc; empate desempata por id desc (c3 id maior que c2).
    expect(body.data.cargas.map((c: Row) => c.id)).toEqual([c3.id, c2.id, c1.id]);
    for (const c of body.data.cargas) {
      expect(c.organization_id).toBeUndefined();
      expect(c.rota_geojson).toBeUndefined();
    }
    expect(estado.authCalls.at(-1)?.escopo).toBe("expedicao:read");
  });

  it("filtra status estrito, busca por número e período no fuso America/Sao_Paulo", async () => {
    // Janela de 02/01/2027 em São Paulo (UTC-3): [02/01 03:00Z, 03/01 03:00Z).
    const antes = carga({ numero: 10, created_at: "2027-01-02T02:59:59.000Z", status: "em_rota" });
    const inicio = carga({ numero: 3, created_at: "2027-01-02T03:00:00.000Z", status: "em_rota" });
    const fim = carga({ numero: 12, created_at: "2027-01-03T02:59:59.000Z", status: "concluida" });
    const depois = carga({ numero: 13, created_at: "2027-01-03T03:00:00.000Z", status: "em_rota" });
    db.tabelas.shipments = [antes, inicio, fim, depois];

    const resPeriodo = await getLista(
      reqLista("?de=2027-01-02&ate=2027-01-02&status=em_rota"),
    );
    expect(resPeriodo.status).toBe(200);
    expect((await corpo(resPeriodo)).data.cargas.map((c: Row) => c.id)).toEqual([inicio.id]);

    for (const busca of ["3", "003", "Carga 003", "#3", "CARGA 3"]) {
      const res = await getLista(reqLista(`?busca=${encodeURIComponent(busca)}`));
      expect(res.status, busca).toBe(200);
      const body = await corpo(res);
      expect(body.data.cargas.map((c: Row) => c.id), busca).toEqual([inicio.id]);
      expect(body.data.total, busca).toBe(1);
    }

    const resStatus = await getLista(reqLista("?status=concluida"));
    expect((await corpo(resStatus)).data.cargas.map((c: Row) => c.id)).toEqual([fim.id]);
  });

  it("teto cumulativo de 200 linhas mantém o total real (count exact) e retorna [] além do teto", async () => {
    db.tabelas.shipments = Array.from({ length: 205 }, (_, i) =>
      carga({
        numero: i + 1,
        created_at: `2027-01-01T${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00.000Z`,
      }),
    );

    const p1 = await getLista(reqLista("?por_pagina=100&pagina=1"));
    expect(p1.status).toBe(200);
    const b1 = await corpo(p1);
    expect(b1.data.cargas).toHaveLength(100);
    expect(b1.data.total).toBe(205);

    const p2 = await getLista(reqLista("?por_pagina=100&pagina=2"));
    const b2 = await corpo(p2);
    expect(b2.data.cargas).toHaveLength(100);
    expect(b2.data.total).toBe(205);

    const p3 = await getLista(reqLista("?por_pagina=100&pagina=3"));
    expect(p3.status).toBe(200);
    const b3 = await corpo(p3);
    expect(b3.data.cargas).toEqual([]);
    expect(b3.data.total).toBe(205);
  });

  it("query estrita: chave desconhecida/caixa errada/repetição/valor inválido → 422 validacao sem tocar banco", async () => {
    db.tabelas.shipments = [carga()];
    const queries = [
      "?foo=SEGREDO",
      "?status=INVALIDO",
      "?status=montando&status=montando",
      "?Status=montando",
      "?busca=abc",
      "?busca=0",
      "?busca=",
      "?de=2026-02-31",
      "?ate=2026-13-01",
      "?de=02-01-2027",
      "?pagina=0",
      "?pagina=abc",
      "?por_pagina=0",
      "?por_pagina=101",
      "?organization_id=outra-org",
      "?tenant=x",
    ];
    for (const query of queries) {
      db.consultas = [];
      const res = await getLista(reqLista(query));
      // Query (inclusive tentativa de tenant) cai na allowlist estrita → 422.
      expect(res.status, query).toBe(422);
      const body = await corpo(res);
      expect(body.error.code, query).toBe("validacao");
      expect(JSON.stringify(body), query).not.toContain("SEGREDO");
      conferirHeaders(res);
      expect(db.consultas, query).toEqual([]);
    }
  });

  it("header de tenant → 400 invalid_request; sem sessão → 401; sem escopo → 403 (sem banco)", async () => {
    db.tabelas.shipments = [carga()];
    const tenant = await getLista(reqLista("", { "x-org": ORG_B }));
    expect(tenant.status).toBe(400);
    expect((await corpo(tenant)).error.code).toBe("invalid_request");
    conferirHeaders(tenant);

    estado.naoAutenticado = true;
    db.consultas = [];
    const sem = await getLista(reqLista());
    expect(sem.status).toBe(401);
    expect((await corpo(sem)).error.code).toBe("unauthenticated");
    conferirHeaders(sem);
    expect(db.consultas).toEqual([]);

    estado.naoAutenticado = false;
    estado.escopoNegado = true;
    db.consultas = [];
    const negado = await getLista(reqLista());
    expect(negado.status).toBe(403);
    expect((await corpo(negado)).error.code).toBe("forbidden_role");
    conferirHeaders(negado);
    expect(db.consultas).toEqual([]);
  });

  it("falha de banco → 500 internal_error genérico, sem stack/SQL/valor de query em resposta ou log", async () => {
    db.falharEm = "shipments";
    const res = await getLista(reqLista("?busca=77"));
    expect(res.status).toBe(500);
    const body = await corpo(res);
    expect(body.error.code).toBe("internal_error");
    expect(body.error.message).toBe("Não foi possível carregar as cargas.");
    const texto = JSON.stringify(body);
    expect(texto).not.toContain("falha sintetica");
    expect(texto).not.toContain("shipments");
    expect(texto).not.toContain("busca");
    conferirHeaders(res);
    expect(JSON.stringify(estado.logsErro)).not.toContain("falha sintetica");
    expect(JSON.stringify(estado.logsErro)).not.toContain("busca");
  });
});

describe("GET /cargas/[id] (detalhe)", () => {
  function seedDetalhe() {
    const c = carga({
      numero: 7,
      status: "em_rota",
      placa: "XYZ9A88",
      rota_em: "2027-01-02T11:00:00.000Z",
      rota_versao: 2,
      rota_geojson: { geometria: [[1, 2], [3, 4]] },
      rota_versao_confirmada: 2,
      rota_confirmada_em: "2027-01-02T11:05:00.000Z",
      distancia_m: 12345,
      duracao_s: 1800,
      started_at: "2027-01-02T12:00:00.000Z",
      finished_at: null,
    });
    const contatoA = contato({ fantasia: "Fantasia Ltda", display_name: "Display A", name: "Razão A" });
    const contatoSemNome = contato({ fantasia: "****", display_name: "", name: null });
    const pedidoA = pedido({
      numero: 101,
      numero_mercos: 555,
      contact_id: contatoA.id,
      cliente_nome: "Snapshot A",
      endereco_entrega: "Rua A, 1",
      total_cents: 5000,
      status: "expedido",
    });
    const pedidoB = pedido({
      numero: 102,
      contact_id: contatoSemNome.id,
      cliente_nome: "Snapshot B",
      status: "faturado",
    });
    const pedidoC = pedido({
      numero: 103,
      contact_id: null,
      cliente_nome: "Snapshot C",
      status: "aprovado",
    });
    const itens = [
      itemCarga({ shipment_id: c.id, order_id: pedidoA.id, sequencia: 1, status: "entregue" }),
      itemCarga({
        shipment_id: c.id,
        order_id: pedidoB.id,
        sequencia: 2,
        status: "em_rota",
        separado_em: "2027-01-02T11:30:00.000Z",
      }),
      itemCarga({
        shipment_id: c.id,
        order_id: pedidoC.id,
        sequencia: 3,
        status: "na_carga",
        reconferir_em: "2027-01-02T11:40:00.000Z",
        reconferir_motivo: "Mudou no Mercos",
      }),
    ];
    db.tabelas.shipments = [c];
    db.tabelas.contacts = [contatoA, contatoSemNome];
    db.tabelas.commercial_orders = [pedidoA, pedidoB, pedidoC];
    db.tabelas.shipment_orders = itens;
    return { c, pedidoA, pedidoB, pedidoC, contatoA };
  }

  it("200: cabeçalho + itens no contrato PedidoNaCarga (cliente fantasia→display_name, fallback snapshot) + resumo/rota/publicação", async () => {
    const { c, pedidoA } = seedDetalhe();
    const res = await getDetalhe(reqDetalhe(c.id), CTX(c.id));
    expect(res.status).toBe(200);
    conferirHeaders(res);
    const { data } = await corpo(res);

    expect(data.carga.id).toBe(c.id);
    expect(data.carga.numero).toBe(7);
    expect(data.carga.status).toBe("em_rota");
    expect(data.carga.organization_id).toBeUndefined();
    expect(data.carga.rota_geojson).toBeUndefined();

    expect(data.itens).toHaveLength(3);
    expect(data.itens.map((i: Row) => i.sequencia)).toEqual([1, 2, 3]);
    expect(data.itens[0]).toEqual({
      id: expect.any(String),
      order_id: pedidoA.id,
      sequencia: 1,
      status: "entregue",
      separado_em: null,
      reconferir_em: null,
      reconferir_motivo: null,
      pedido: {
        numero: 101,
        numero_mercos: 555,
        cliente_nome: "Fantasia Ltda",
        endereco_entrega: "Rua A, 1",
        total_cents: 5000,
        status: "expedido",
      },
    });
    // Contato com nome placeholder → fallback no snapshot do pedido.
    expect(data.itens[1].pedido.cliente_nome).toBe("Snapshot B");
    // Sem contato → snapshot.
    expect(data.itens[2].pedido.cliente_nome).toBe("Snapshot C");

    expect(data.resumo).toEqual({
      total_pedidos: 3,
      na_carga: 1,
      em_rota: 1,
      em_atendimento: 0,
      entregues: 1,
      devolvidos: 0,
    });
    expect(data.rota).toEqual({
      versao: 2,
      em: "2027-01-02T11:00:00.000Z",
      versao_confirmada: 2,
      confirmada_em: "2027-01-02T11:05:00.000Z",
      tem_geometria: true,
      distancia_m: 12345,
      duracao_s: 1800,
    });
    expect(data.publicacao).toEqual({
      status: "em_rota",
      primeira_publicacao: false,
      iniciada_em: "2027-01-02T12:00:00.000Z",
      finalizada_em: null,
    });
  });

  it("aceita id de correspondência (manifest_...) resolvido por expedicao_correspondencia na mesma org", async () => {
    const { c } = seedDetalhe();
    db.tabelas.expedicao_correspondencia = [
      {
        id: randomUUID(),
        organization_id: ORG_A,
        entidade: "carga",
        fleetbase_id: "manifest_abc",
        nexus_id: c.id,
      },
    ];
    const res = await getDetalhe(reqDetalhe("manifest_abc"), CTX("manifest_abc"));
    expect(res.status).toBe(200);
    expect((await corpo(res)).data.carga.id).toBe(c.id);
  });

  it("id inválido, inexistente ou de outra org → MESMO 404 uniforme (sem dado da outra org)", async () => {
    const { c } = seedDetalhe();
    const cargaB = carga({ organization_id: ORG_B, numero: 99 });
    db.linhas("shipments").push(cargaB);
    db.tabelas.expedicao_correspondencia = [
      {
        id: randomUUID(),
        organization_id: ORG_B,
        entidade: "carga",
        fleetbase_id: "manifest_da_b",
        nexus_id: cargaB.id,
      },
    ];

    const respostas = await Promise.all([
      getDetalhe(reqDetalhe("nao-e-uuid"), CTX("nao-e-uuid")),
      getDetalhe(reqDetalhe(randomUUID()), CTX("nao-e-uuid-inexistente")),
      getDetalhe(reqDetalhe(cargaB.id), CTX(cargaB.id)),
      getDetalhe(reqDetalhe("manifest_da_b"), CTX("manifest_da_b")),
    ]);
    let primeiroCorpo = "";
    for (const res of respostas) {
      expect(res.status).toBe(404);
      conferirHeaders(res);
      const texto = await res.text();
      expect(texto).toBe('{"error":{"code":"not_found","message":"Carga não encontrada."}}');
      if (!primeiroCorpo) primeiroCorpo = texto;
      expect(texto).toBe(primeiroCorpo);
      expect(texto).not.toContain(ORG_B);
      expect(texto).not.toContain("Snapshot");
    }
    // A carga da própria org continua visível (controle).
    expect((await getDetalhe(reqDetalhe(c.id), CTX(c.id))).status).toBe(200);
  });

  it("query no detalhe (inclusive tenant) → 422 validacao sem tocar banco; header de tenant → 400", async () => {
    const { c } = seedDetalhe();
    for (const query of [
      "?foo=1",
      "?Status=montando",
      "?busca=7",
      "?organization_id=" + ORG_B,
      "?tenant=x",
    ]) {
      db.consultas = [];
      const res = await getDetalhe(reqDetalhe(c.id, query), CTX(c.id));
      expect(res.status, query).toBe(422);
      expect((await corpo(res)).error.code, query).toBe("validacao");
      conferirHeaders(res);
      expect(db.consultas, query).toEqual([]);
    }
    const header = await getDetalhe(
      reqDetalhe(c.id, "", { "x-organization-id": ORG_B }),
      CTX(c.id),
    );
    expect(header.status).toBe(400);
    expect((await corpo(header)).error.code).toBe("invalid_request");
  });

  it("falha de banco no detalhe → 500 genérico (sem stack/SQL)", async () => {
    const { c } = seedDetalhe();
    db.falharEm = "shipment_orders";
    const res = await getDetalhe(reqDetalhe(c.id), CTX(c.id));
    expect(res.status).toBe(500);
    const body = await corpo(res);
    expect(body.error).toEqual({
      code: "internal_error",
      message: "Não foi possível carregar a carga.",
    });
    expect(JSON.stringify(body)).not.toContain("falha sintetica");
    conferirHeaders(res);
  });
});

describe("GET /cargas/[id]/rota (leitura pura, mapa/rota do console)", () => {
  function seedRota() {
    const c = carga({
      numero: 8,
      status: "em_rota",
      rota_versao: 3,
      rota_geojson: { geometria: [[-49, -26], [-48, -25]], provedor: "osm" },
      rota_em: "2027-01-02T11:00:00.000Z",
      started_at: "2027-01-02T12:00:00.000Z",
    });
    const pedidoRota = pedido({ numero: 201, cliente_nome: "Cliente Rota", status: "expedido" });
    const item = itemCarga({
      shipment_id: c.id,
      order_id: pedidoRota.id,
      sequencia: 1,
      status: "em_rota",
    });
    db.tabelas.shipments = [c];
    db.tabelas.shipment_orders = [item];
    db.tabelas.commercial_orders = [pedidoRota];
    db.tabelas.shipment_positions = [
      {
        id: randomUUID(),
        organization_id: ORG_A,
        shipment_id: c.id,
        latitude: -26.1,
        longitude: -48.9,
        precisao_m: 12,
        em: "2027-01-02T12:05:00.000Z",
      },
      {
        id: randomUUID(),
        organization_id: ORG_A,
        shipment_id: c.id,
        latitude: -26.2,
        longitude: -48.8,
        precisao_m: 10,
        em: "2027-01-02T12:01:00.000Z",
      },
    ];
    db.tabelas.shipment_route_versions = [
      {
        id: randomUUID(),
        organization_id: ORG_A,
        shipment_id: c.id,
        versao: 3,
        algoritmo: "manual",
        veiculos: [{ placa: "ABC1D23" }],
        distancia_m: 9000,
        duracao_s: 1200,
        tempo_execucao_ms: 8,
        criado_em: "2027-01-02T11:00:00.000Z",
        criado_por: USER_A,
        ativa: true,
      },
      {
        id: randomUUID(),
        organization_id: ORG_A,
        shipment_id: c.id,
        versao: 2,
        algoritmo: "manual",
        veiculos: [],
        distancia_m: 9500,
        duracao_s: 1300,
        tempo_execucao_ms: 9,
        criado_em: "2027-01-02T10:00:00.000Z",
        criado_por: USER_A,
        ativa: false,
      },
    ];
    return { c, pedidoRota };
  }

  it("200: payload de rota (carga, itens, paradas, última posição, versão/distribuição ativa e histórico) com headers no-store", async () => {
    const { c, pedidoRota } = seedRota();
    const res = await getRota(reqRota(c.id), CTX(c.id));
    expect(res.status).toBe(200);
    conferirHeaders(res);
    const { data } = await corpo(res);

    expect(data.carga.id).toBe(c.id);
    expect(data.carga.rota_versao).toBe(3);
    expect(data.carga.rota_geojson).toEqual({
      geometria: [
        [-49, -26],
        [-48, -25],
      ],
      provedor: "osm",
    });
    expect(data.rota_versao).toBe(3);
    expect(data.itens).toHaveLength(1);
    expect(data.itens[0].order_id).toBe(pedidoRota.id);
    expect(data.itens[0].cliente_nome).toBe("Cliente Rota");
    expect(Array.isArray(data.paradas)).toBe(true);
    expect(data.paradas).toHaveLength(1);
    expect(data.ultima_posicao).toEqual({
      latitude: -26.1,
      longitude: -48.9,
      precisao_m: 12,
      em: "2027-01-02T12:05:00.000Z",
    });
    expect(typeof data.gps_sem_sinal_minutos).toBe("number");
    expect(data.distribuicao).toEqual(
      expect.objectContaining({ versao: 3, algoritmo: "manual", ativa: true }),
    );
    expect(data.historico_rotas).toHaveLength(2);
    expect(data.historico_rotas[0].versao).toBe(3);
    // Nada de outra organização nem de organization_id no corpo.
    expect(JSON.stringify(data)).not.toContain(ORG_A);
  });

  it("200 sem rota salva/geometria: carga.rota_geojson null, paradas presentes e nunca 500", async () => {
    const c = carga({ numero: 9, status: "montando", rota_versao: 0, rota_geojson: null, rota_em: null });
    const pedidoSemRota = pedido({ numero: 202, cliente_nome: "Cliente Sem Rota", status: "confirmado" });
    db.tabelas.shipments = [c];
    db.tabelas.shipment_orders = [
      itemCarga({ shipment_id: c.id, order_id: pedidoSemRota.id, sequencia: 1, status: "na_carga" }),
    ];
    db.tabelas.commercial_orders = [pedidoSemRota];
    db.tabelas.shipment_positions = [];
    db.tabelas.shipment_route_versions = [];

    const res = await getRota(reqRota(c.id), CTX(c.id));
    expect(res.status).toBe(200);
    conferirHeaders(res);
    const { data } = await corpo(res);
    expect(data.carga.rota_geojson).toBeNull();
    expect(data.carga.rota_em).toBeNull();
    expect(data.carga.rota_versao).toBe(0);
    expect(data.rota_versao).toBe(0);
    expect(data.paradas).toHaveLength(1);
    expect(data.paradas[0].pedidos ?? data.paradas[0].order_ids ?? data.paradas[0].chave).toBeTruthy();
    expect(data.ultima_posicao).toBeNull();
    expect(data.distribuicao).toBeNull();
    expect(data.historico_rotas).toEqual([]);
  });

  it("404 uniforme para id inválido/inexistente/outra org e 422 para query; 401 sem sessão", async () => {
    const { c } = seedRota();
    const cargaB = carga({ organization_id: ORG_B, numero: 99 });
    db.linhas("shipments").push(cargaB);

    for (const id of ["nao-e-uuid", randomUUID(), cargaB.id]) {
      const res = await getRota(reqRota(id), CTX(id));
      expect(res.status, id).toBe(404);
      expect(await res.text()).toBe('{"error":{"code":"not_found","message":"Carga não encontrada."}}');
      conferirHeaders(res);
    }

    const query = await getRota(reqRota(c.id, "?foo=1"), CTX(c.id));
    expect(query.status).toBe(422);
    expect((await corpo(query)).error.code).toBe("validacao");
    conferirHeaders(query);

    const tenant = await getRota(reqRota(c.id, "", { "x-org": ORG_B }), CTX(c.id));
    expect(tenant.status).toBe(400);

    estado.naoAutenticado = true;
    const sem = await getRota(reqRota(c.id), CTX(c.id));
    expect(sem.status).toBe(401);
    conferirHeaders(sem);
    expect(estado.authCalls.at(-1)?.escopo).toBe("expedicao:read");
  });

  it("falha de banco na rota → 500 genérico sem vazar detalhe", async () => {
    const { c } = seedRota();
    db.falharEm = "shipment_positions";
    const res = await getRota(reqRota(c.id), CTX(c.id));
    expect(res.status).toBe(500);
    const body = await corpo(res);
    expect(body.error).toEqual({
      code: "internal_error",
      message: "Não foi possível carregar a rota da carga.",
    });
    expect(JSON.stringify(body)).not.toContain("falha sintetica");
    conferirHeaders(res);
  });
});

describe("contrato de headers do BFF de cargas", () => {
  it("CARGAS_CONSOLE_HEADERS é no-store/private + Pragma + nosniff (sem cache público)", () => {
    expect(CARGAS_CONSOLE_HEADERS).toEqual({
      "Cache-Control": "no-store, private",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
  });
});
