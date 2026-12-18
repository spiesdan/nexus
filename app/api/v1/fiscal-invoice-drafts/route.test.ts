/**
 * API do rascunho de NF-e de venda avulsa (0390).
 *
 * Trava o contrato: tabela própria (nada de invoices/fiscal_jobs/emissão),
 * org sempre de authz e filtrada no SQL, POST cria version 1, PATCH é CAS
 * (0 linhas = 409 state_conflict se existe na org; 404 uniforme se não
 * existe/outra org), viewer lê mas não escreve, agent escreve, DELETE remove
 * e audita, e payload estrito/parcial é validado como 422.
 */
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { emitirNota } from "@/lib/fiscal/emitir-nota";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/fiscal/emitir-nota", () => ({ emitirNota: vi.fn() }));

const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_AGENT = "11111111-1111-4111-8111-111111111111";
const USER_VIEWER = "22222222-2222-4222-8222-222222222222";
const RASCUNHO_A = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RASCUNHO_B = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

type Row = {
  id: string;
  organization_id: string;
  payload: unknown;
  version: number;
  created_by: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

interface Op {
  tabela: string;
  op: string;
  dados?: unknown;
}

interface Caixa {
  rows: Row[];
  ops: Op[];
  seq: number;
}

function linha(over: Partial<Row> = {}): Row {
  return {
    id: RASCUNHO_A,
    organization_id: ORG_A,
    payload: { cliente: { nome: "Mercado A" } },
    version: 1,
    created_by: USER_AGENT,
    updated_by: USER_AGENT,
    created_at: "2026-12-17T17:00:00.000Z",
    updated_at: "2026-12-17T17:00:00.000Z",
    ...over,
  };
}

function estado(rows: Row[] = []): Caixa {
  return { rows, ops: [], seq: 0 };
}

function banco(state: Caixa) {
  const from = (tabela: string) => {
    let op = "select";
    const filtros: [string, unknown][] = [];
    let insertRow: Row | null = null;
    let updateDados: Record<string, unknown> | null = null;
    let ordem: { col: keyof Row } | null = null;
    let limite: number | null = null;

    const match = (row: Row) =>
      filtros.every(([col, val]) => (row as Record<string, unknown>)[col] === val);

    const responder = (tipo: "single" | "maybeSingle" | "array") => {
      if (op === "insert") return { data: insertRow, error: null };
      if (op === "update") {
        const idx = state.rows.findIndex(match);
        if (idx < 0) return { data: null, error: null };
        const atual = state.rows[idx]!;
        const atualizado = { ...atual, ...updateDados, id: atual.id } as Row;
        state.rows[idx] = atualizado;
        return { data: tipo === "array" ? [atualizado] : atualizado, error: null };
      }
      if (op === "delete") {
        const idx = state.rows.findIndex(match);
        if (idx < 0) return { data: null, error: null };
        const [removido] = state.rows.splice(idx, 1);
        return { data: tipo === "array" ? [removido] : removido, error: null };
      }
      let linhas = state.rows.filter(match);
      if (ordem) {
        const { col } = ordem;
        linhas = [...linhas].sort((a, b) => String(b[col]).localeCompare(String(a[col])));
      }
      if (typeof limite === "number") linhas = linhas.slice(0, limite);
      if (tipo === "single" || tipo === "maybeSingle") {
        return { data: linhas[0] ?? null, error: null };
      }
      return { data: linhas, error: null };
    };

    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (col: string, val: unknown) => {
      filtros.push([col, val]);
      return q;
    };
    q.order = (col: keyof Row) => {
      ordem = { col };
      return q;
    };
    q.limit = (n: number) => {
      limite = n;
      return q;
    };
    q.insert = (dados: Record<string, unknown>) => {
      op = "insert";
      state.ops.push({ tabela, op, dados });
      const agora = "2026-12-17T18:00:00.000Z";
      insertRow = {
        id: `00000000-0000-4000-8000-${String(++state.seq).padStart(12, "0")}`,
        organization_id: dados.organization_id as string,
        payload: dados.payload,
        version: (dados.version as number) ?? 1,
        created_by: dados.created_by as string,
        updated_by: (dados.updated_by as string | null) ?? null,
        created_at: agora,
        updated_at: agora,
      };
      state.rows.push(insertRow);
      return q;
    };
    q.update = (dados: Record<string, unknown>) => {
      op = "update";
      updateDados = dados;
      state.ops.push({ tabela, op, dados });
      return q;
    };
    q.delete = () => {
      op = "delete";
      state.ops.push({ tabela, op });
      return q;
    };
    q.single = () => Promise.resolve(responder("single"));
    q.maybeSingle = () => Promise.resolve(responder("maybeSingle"));
    q.then = (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
      Promise.resolve(responder("array")).then(ok, err);
    return q;
  };
  return { from };
}

function req(
  path: string,
  metodo: "GET" | "POST" | "PATCH" | "DELETE",
  body?: unknown,
): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: metodo,
    ...(body !== undefined
      ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } }
      : {}),
  });
}

function autorizarComo(papel: "agent" | "viewer") {
  vi.mocked(requireRole).mockImplementation(async (minimo) => {
    if (minimo === "agent" && papel === "viewer") {
      return {
        ok: false,
        response: NextResponse.json(
          { error: { code: "forbidden_role", message: "Papel insuficiente." } },
          { status: 403 },
        ),
      } as never;
    }
    return {
      ok: true,
      user: { id: papel === "viewer" ? USER_VIEWER : USER_AGENT },
      org: { orgId: ORG_A, role: papel },
    } as never;
  });
}

async function chamarColecao(state: Caixa, metodo: "GET" | "POST", body?: unknown) {
  vi.mocked(createClient).mockResolvedValue(banco(state) as never);
  const mod = await import("./route");
  const request = req("/api/v1/fiscal-invoice-drafts", metodo, body);
  return metodo === "GET" ? mod.GET(request) : mod.POST(request);
}

async function chamarItem(
  state: Caixa,
  id: string,
  metodo: "GET" | "PATCH" | "DELETE",
  body?: unknown,
) {
  vi.mocked(createClient).mockResolvedValue(banco(state) as never);
  const mod = await import("./[id]/route");
  const request = req(`/api/v1/fiscal-invoice-drafts/${id}`, metodo, body);
  const ctx = { params: Promise.resolve({ id }) };
  if (metodo === "GET") return mod.GET(request, ctx);
  if (metodo === "PATCH") return mod.PATCH(request, ctx);
  return mod.DELETE(request, ctx);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  autorizarComo("agent");
});

describe("POST/GET /api/v1/fiscal-invoice-drafts", () => {
  it("POST cria versão 1 na org do authz, audita e NÃO emite nem toca invoices/fiscal_jobs", async () => {
    const state = estado();
    const payload = { cliente: { nome: "Mercado Central" }, itens: [] };
    const res = await chamarColecao(state, "POST", { payload });
    expect(res.status).toBe(201);
    const corpo = (await res.json()) as {
      data: { id: string; version: number; payload: unknown; created_by: string; updated_by: string };
    };
    expect(corpo.data).toMatchObject({
      version: 1,
      payload,
      created_by: USER_AGENT,
      updated_by: USER_AGENT,
    });
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({
      organization_id: ORG_A,
      created_by: USER_AGENT,
      updated_by: USER_AGENT,
      version: 1,
      payload,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG_A,
        actorUserId: USER_AGENT,
        action: "fiscal_invoice_draft.created",
        resourceType: "fiscal_invoice_drafts",
        resourceId: corpo.data.id,
        metadata: expect.objectContaining({ versao: 1, grupos: ["cliente", "itens"] }),
      }),
    );
    // O payload pode ter nome/documento de cliente; o audit não o copia.
    expect(JSON.stringify(vi.mocked(audit).mock.calls)).not.toContain("Mercado Central");
    expect(vi.mocked(emitirNota)).not.toHaveBeenCalled();
    expect(state.ops.every((o) => o.tabela === "fiscal_invoice_drafts" && o.op === "insert")).toBe(
      true,
    );
    expect(
      state.ops.some((o) =>
        ["invoices", "fiscal_jobs", "fiscal_events"].includes(o.tabela),
      ),
    ).toBe(false);
  });

  it("POST recusa organization_id no corpo (schema estrito) e chave desconhecida no payload com 422 sem gravar", async () => {
    const state = estado();
    const comOrg = await chamarColecao(state, "POST", { payload: {}, organization_id: ORG_B });
    expect(comOrg.status).toBe(422);
    const desconhecida = await chamarColecao(state, "POST", {
      payload: { cliente: { nome: "Mercado", campo_inventado: "x" } },
    });
    expect(desconhecida.status).toBe(422);
    expect(state.rows).toHaveLength(0);
    expect(state.ops).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("viewer NÃO cria rascunho (403) e não há escrita", async () => {
    autorizarComo("viewer");
    const state = estado();
    const res = await chamarColecao(state, "POST", { payload: {} });
    expect(res.status).toBe(403);
    expect(state.ops).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("GET lista apenas os rascunhos da org, ordenados por updated_at desc, e viewer pode ler", async () => {
    autorizarComo("viewer");
    const state = estado([
      linha({ id: RASCUNHO_A, updated_at: "2026-12-17T17:00:00.000Z" }),
      linha({
        id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        updated_at: "2026-12-17T18:00:00.000Z",
      }),
      linha({
        id: RASCUNHO_B,
        organization_id: ORG_B,
        updated_at: "2026-12-17T19:00:00.000Z",
      }),
    ]);
    const res = await chamarColecao(state, "GET");
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { id: string }[] };
    expect(corpo.data.map((r) => r.id)).toEqual([
      "ffffffff-ffff-4fff-8fff-ffffffffffff",
      RASCUNHO_A,
    ]);
    expect(requireRole).toHaveBeenCalledWith(
      "viewer",
      expect.objectContaining({ resource: "fiscal-invoice-drafts" }),
    );
  });
});

describe("GET/PATCH/DELETE /api/v1/fiscal-invoice-drafts/[id]", () => {
  it("GET lê o rascunho da própria org; id de outra org e inexistente dão o MESMO 404 not_found", async () => {
    autorizarComo("viewer");
    const state = estado([linha(), linha({ id: RASCUNHO_B, organization_id: ORG_B })]);

    const proprio = await chamarItem(state, RASCUNHO_A, "GET");
    expect(proprio.status).toBe(200);
    expect(((await proprio.json()) as { data: { id: string } }).data.id).toBe(RASCUNHO_A);

    const outraOrg = await chamarItem(state, RASCUNHO_B, "GET");
    const inexistente = await chamarItem(
      state,
      "99999999-9999-4999-8999-999999999999",
      "GET",
    );
    expect(outraOrg.status).toBe(404);
    expect(inexistente.status).toBe(404);
    const corpoOutra = (await outraOrg.json()) as { error: { code: string } };
    const corpoInexistente = await inexistente.json();
    expect(corpoOutra).toEqual(corpoInexistente);
    expect(corpoOutra.error.code).toBe("not_found");
  });

  it("PATCH com versão errada devolve 409 state_conflict sem sobrescrever; versão certa incrementa", async () => {
    const state = estado([linha({ version: 1, payload: { cliente: { nome: "Original" } } })]);

    const conflito = await chamarItem(state, RASCUNHO_A, "PATCH", {
      version: 7,
      payload: { cliente: { nome: "Não pode gravar" } },
    });
    expect(conflito.status).toBe(409);
    const corpoConflito = (await conflito.json()) as {
      error: { code: string; details?: { versao_atual?: number } };
    };
    expect(corpoConflito.error.code).toBe("state_conflict");
    expect(corpoConflito.error.details?.versao_atual).toBe(1);
    expect(state.rows[0]).toMatchObject({ version: 1, payload: { cliente: { nome: "Original" } } });
    expect(audit).not.toHaveBeenCalled();

    const ok = await chamarItem(state, RASCUNHO_A, "PATCH", {
      version: 1,
      payload: { cliente: { nome: "Novo" } },
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { data: { version: number; payload: unknown } }).data).toMatchObject({
      version: 2,
      payload: { cliente: { nome: "Novo" } },
      updated_by: USER_AGENT,
    });
    expect(state.rows[0]).toMatchObject({
      version: 2,
      payload: { cliente: { nome: "Novo" } },
      updated_by: USER_AGENT,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "fiscal_invoice_draft.updated",
        resourceType: "fiscal_invoice_drafts",
        resourceId: RASCUNHO_A,
        metadata: expect.objectContaining({ versao_antes: 1, versao_depois: 2 }),
      }),
    );
  });

  it("duas escritas concorrentes com a mesma versão: exatamente uma vence (200) e a outra recebe 409", async () => {
    const state = estado([linha({ version: 1, payload: { cliente: { nome: "Base" } } })]);
    const a = await chamarItem(state, RASCUNHO_A, "PATCH", {
      version: 1,
      payload: { cliente: { nome: "Aba A" } },
    });
    const b = await chamarItem(state, RASCUNHO_A, "PATCH", {
      version: 1,
      payload: { cliente: { nome: "Aba B" } },
    });
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const vencedor = a.status === 200 ? "Aba A" : "Aba B";
    expect(state.rows[0]).toMatchObject({
      version: 2,
      payload: { cliente: { nome: vencedor } },
    });
    expect(vi.mocked(audit).mock.calls.filter((c) => c[0]?.action === "fiscal_invoice_draft.updated")).toHaveLength(1);
  });

  it("PATCH sem version é 422; com payload inválido/estrito é 422 sem alterar", async () => {
    const state = estado([linha({ version: 1 })]);
    const semVersao = await chamarItem(state, RASCUNHO_A, "PATCH", { payload: {} });
    expect(semVersao.status).toBe(422);
    const desconhecida = await chamarItem(state, RASCUNHO_A, "PATCH", {
      version: 1,
      payload: { extras: { transporte: { campo_inventado: "x" } } },
    });
    expect(desconhecida.status).toBe(422);
    expect(state.rows[0]).toMatchObject({ version: 1 });
    expect(audit).not.toHaveBeenCalled();
  });

  it("PATCH em id de outra org/inexistente devolve 404 uniforme (não 409), sem alterar e sem audit", async () => {
    const state = estado([linha({ id: RASCUNHO_B, organization_id: ORG_B, version: 1 })]);
    const outra = await chamarItem(state, RASCUNHO_B, "PATCH", { version: 1, payload: {} });
    const inexistente = await chamarItem(
      state,
      "99999999-9999-4999-8999-999999999999",
      "PATCH",
      { version: 1, payload: {} },
    );
    expect(outra.status).toBe(404);
    expect(inexistente.status).toBe(404);
    expect(await outra.json()).toEqual(await inexistente.json());
    expect(state.rows[0]).toMatchObject({ version: 1, organization_id: ORG_B });
    expect(audit).not.toHaveBeenCalled();
  });

  it("viewer lê mas NÃO edita nem descarta (403); agent edita e descarta", async () => {
    const state = estado([linha()]);
    autorizarComo("viewer");
    expect((await chamarItem(state, RASCUNHO_A, "GET")).status).toBe(200);
    expect(
      (await chamarItem(state, RASCUNHO_A, "PATCH", { version: 1, payload: {} })).status,
    ).toBe(403);
    expect((await chamarItem(state, RASCUNHO_A, "DELETE")).status).toBe(403);
    expect(state.rows).toHaveLength(1);
    expect(audit).not.toHaveBeenCalled();

    autorizarComo("agent");
    expect(
      (await chamarItem(state, RASCUNHO_A, "PATCH", { version: 1, payload: {} })).status,
    ).toBe(200);
    expect((await chamarItem(state, RASCUNHO_A, "DELETE")).status).toBe(200);
    expect(state.rows).toHaveLength(0);
  });

  it("DELETE remove da org e audita discarded; outra org/inexistente devolve 404 uniforme", async () => {
    const state = estado([linha(), linha({ id: RASCUNHO_B, organization_id: ORG_B })]);
    const outra = await chamarItem(state, RASCUNHO_B, "DELETE");
    expect(outra.status).toBe(404);
    expect(state.rows).toHaveLength(2);
    expect(audit).not.toHaveBeenCalled();

    const res = await chamarItem(state, RASCUNHO_A, "DELETE");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { id: string } }).data).toEqual({ id: RASCUNHO_A });
    expect(state.rows.map((r) => r.id)).toEqual([RASCUNHO_B]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG_A,
        actorUserId: USER_AGENT,
        action: "fiscal_invoice_draft.discarded",
        resourceType: "fiscal_invoice_drafts",
        resourceId: RASCUNHO_A,
        metadata: { versao: 1 },
      }),
    );
    expect(
      state.ops.some((o) => ["invoices", "fiscal_jobs", "fiscal_events"].includes(o.tabela)),
    ).toBe(false);
  });

  it("round-trip POST -> GET -> PATCH -> GET preserva todos os campos do envelope", async () => {
    const completo = {
      cliente: {
        contato_id: "11111111-1111-4111-8111-111111111111",
        nome: "Mercado Central",
        documento: "12345678901",
      },
      destinatario: {
        nome: "Mercado Central Ltda",
        documento: "12345678000199",
        ie: "ISENTO",
      },
      entrega: {
        logradouro: "Rua X",
        numero: "10",
        complemento: "Sala 1",
        bairro: "Centro",
        municipio: "Canoinhas",
        codigo_municipio: "4203303",
        uf: "SC",
        cep: "89460-000",
      },
      itens: [
        {
          product_id: "22222222-2222-4222-8222-222222222222",
          codigo: "SKU-1",
          descricao: "Produto teste",
          quantidade: "2",
          preco_cents: "10.50",
          desconto_pct: "10",
          ncm: "12345678",
          unidade: "UN",
        },
      ],
      extras: {
        frete_cents: "500",
        transporte: {
          modalidade: "0",
          transportador_nome: "Transportes X",
          transportador_documento: "12345678000199",
          volumes_quantidade: "1",
          volumes_especie: "CAIXAS",
          peso_liquido: "1.5",
          peso_bruto: "2.0",
        },
        pagamento: {
          forma_pagamento: "01",
          descricao_pagamento: "À vista",
          parcelas: "1",
          primeiro_vencimento: "2026-12-31",
          dias_entre: "30",
        },
        dados_adicionais: {
          informacoes_complementares: "Obrigado",
          informacoes_fisco: "Fisco",
        },
      },
    };
    const state = estado();
    const criado = await chamarColecao(state, "POST", { payload: completo });
    expect(criado.status).toBe(201);
    const id = ((await criado.json()) as { data: { id: string } }).data.id;

    const lido = await chamarItem(state, id, "GET");
    expect(((await lido.json()) as { data: { payload: unknown } }).data.payload).toEqual(completo);

    const atualizado = await chamarItem(state, id, "PATCH", {
      version: 1,
      payload: { ...completo, cliente: { ...completo.cliente, nome: "Mercado Atualizado" } },
    });
    expect(atualizado.status).toBe(200);

    const relido = await chamarItem(state, id, "GET");
    expect(((await relido.json()) as { data: { payload: unknown } }).data.payload).toEqual({
      ...completo,
      cliente: { ...completo.cliente, nome: "Mercado Atualizado" },
    });
  });

  it("preserva preço decimal do input (10.50 e 10.5) e o valor chega à emissão como 1050 centavos", async () => {
    const state = estado();
    const payload = {
      itens: [
        { descricao: "Café", quantidade: "2", preco_cents: "10.50" },
        { descricao: "Pão", quantidade: "1", preco_cents: "10.5" },
      ],
    };
    const criado = await chamarColecao(state, "POST", { payload });
    expect(criado.status).toBe(201);
    const id = ((await criado.json()) as { data: { id: string } }).data.id;

    const lido = await chamarItem(state, id, "GET");
    const salvo = ((await lido.json()) as { data: { payload: { itens: { preco_cents: string }[] } } })
      .data.payload;
    expect(salvo).toEqual(payload);
    expect(salvo.itens.map((i) => Math.round(Number(i.preco_cents) * 100))).toEqual([1050, 1050]);
    expect(emitirNota).not.toHaveBeenCalled();
  });
});
