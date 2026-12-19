/**
 * Consultas da busca textual (O-01): FTS `simple` + filtros estruturados,
 * `organization_id` explícito em TODA tabela e nenhuma escrita/embedding.
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { buscarTextual } from "./consultas";

const ORG_ID = "11111111-1111-4111-8111-111111111111";

type Chamada = { tabela: string; metodos: Array<[string, unknown[]]> };

function stub(linhasPorTabela: Record<string, unknown[]>, erroEm?: string) {
  const chamadas: Chamada[] = [];
  const client = {
    from(tabela: string) {
      const reg: Chamada = { tabela, metodos: [] };
      chamadas.push(reg);
      const falhou = erroEm === tabela;
      const builder = {
        select(...args: unknown[]) {
          reg.metodos.push(["select", args]);
          return builder;
        },
        eq(...args: unknown[]) {
          reg.metodos.push(["eq", args]);
          return builder;
        },
        is(...args: unknown[]) {
          reg.metodos.push(["is", args]);
          return builder;
        },
        textSearch(...args: unknown[]) {
          reg.metodos.push(["textSearch", args]);
          return builder;
        },
        gte(...args: unknown[]) {
          reg.metodos.push(["gte", args]);
          return builder;
        },
        lte(...args: unknown[]) {
          reg.metodos.push(["lte", args]);
          return builder;
        },
        in(...args: unknown[]) {
          reg.metodos.push(["in", args]);
          return builder;
        },
        or(...args: unknown[]) {
          reg.metodos.push(["or", args]);
          return builder;
        },
        order(...args: unknown[]) {
          reg.metodos.push(["order", args]);
          return builder;
        },
        limit(...args: unknown[]) {
          reg.metodos.push(["limit", args]);
          return builder;
        },
        then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
          return Promise.resolve(
            falhou
              ? { data: null, error: { message: "falha simulada" } }
              : { data: linhasPorTabela[tabela] ?? [], error: null },
          ).then(resolve, reject);
        },
      };
      return builder;
    },
    insert: () => {
      throw new Error("escrita proibida na busca");
    },
    update: () => {
      throw new Error("escrita proibida na busca");
    },
    delete: () => {
      throw new Error("escrita proibida na busca");
    },
    rpc: () => {
      throw new Error("RPC proibida na busca");
    },
  };
  return { client: client as unknown as SupabaseClient, chamadas };
}

const LINHAS = {
  contacts: [
    { id: "c1", display_name: "Ana Cliente", name: "Ana", phone_number: null, email: "ana@example.com", last_message_at: "2026-12-17T10:00:00Z" },
  ],
  conversations: [
    {
      id: "conv1",
      contact_id: "c1",
      last_message_at: "2026-12-17T10:00:00Z",
      last_message_preview: "quero estopa",
    },
  ],
  messages: [{ conversation_id: "conv1" }],
  commercial_orders: [
    {
      id: "p1",
      numero: 1234,
      cliente_nome: "Ana Cliente",
      status: "faturado",
      total_cents: 10000,
      condicao_pagamento: null,
    },
  ],
  crm_leads: [{ id: "l1", title: "Negócio estopa", status: "open", created_at: "2026-12-17T10:00:00Z" }],
  catalog_products: [
    { id: "pr1", nome: "Estopa 100", codigo: "EST-1", marca: "Marca", ativo: true, created_at: "2026-12-01T00:00:00Z" },
  ],
};

describe("buscarTextual", () => {
  it("consulta FTS simple/plain e aplica organization_id em TODA tabela", async () => {
    const { client, chamadas } = stub(LINHAS);
    const r = await buscarTextual(client, ORG_ID, {
      q: "estopa",
      limite: 5,
      de: "2026-12-01",
      ate: "2026-12-18",
      status: "faturado",
    });
    expect(r.falharam).toEqual([]);
    expect(r.secoes.length).toBeGreaterThan(0);
    expect(chamadas.length).toBeGreaterThan(0);
    for (const c of chamadas) {
      const organizacao = c.metodos.some(
        ([m, args]) => m === "eq" && args[0] === "organization_id" && args[1] === ORG_ID,
      );
      expect(organizacao, `${c.tabela} sem filtro explícito de organization_id`).toBe(true);
    }
    const fts = chamadas.flatMap((c) => c.metodos.filter(([m]) => m === "textSearch"));
    expect(fts.length).toBeGreaterThan(0);
    for (const [, args] of fts) {
      expect(args[2]).toEqual({ config: "simple", type: "plain" });
    }
    expect(chamadas.some((c) => c.metodos.some(([m]) => m === "gte" || m === "lte"))).toBe(true);
    expect(
      chamadas.some(
        (c) =>
          c.tabela === "commercial_orders" &&
          c.metodos.some(([m, args]) => m === "eq" && args[0] === "status" && args[1] === "faturado"),
      ),
    ).toBe(true);
  });

  it("entidade filtra e não consulta as outras tabelas", async () => {
    const { client, chamadas } = stub(LINHAS);
    const r = await buscarTextual(client, ORG_ID, { q: "estopa", limite: 3, entidade: "pedidos" });
    expect(r.secoes.map((s) => s.id)).toEqual(["pedidos"]);
    expect(chamadas.every((c) => c.tabela === "commercial_orders")).toBe(true);
  });

  it("busca por número PED-1234 usa igualdade de número além do FTS", async () => {
    const { client, chamadas } = stub(LINHAS);
    await buscarTextual(client, ORG_ID, { q: "PED-1234", limite: 5, entidade: "pedidos" });
    expect(
      chamadas.some((c) =>
        c.metodos.some(
          ([m, args]) =>
            m === "or" && String(args[0]).includes("numero.eq.1234,numero_mercos.eq.1234"),
        ),
      ),
    ).toBe(true);
  });

  it("falha em uma entidade vira falharam e não derruba as outras", async () => {
    const { client } = stub(LINHAS, "catalog_products");
    const r = await buscarTextual(client, ORG_ID, { q: "estopa", limite: 5 });
    expect(r.falharam).toEqual(["produtos"]);
    expect(r.secoes.some((s) => s.id === "clientes")).toBe(true);
    expect(r.secoes.some((s) => s.id === "produtos")).toBe(false);
  });

  it("entidade sem resultado não inventa seção", async () => {
    const { client } = stub({ ...LINHAS, crm_leads: [] });
    const r = await buscarTextual(client, ORG_ID, { q: "estopa", limite: 5, entidade: "leads" });
    expect(r.secoes).toEqual([]);
    expect(r.falharam).toEqual([]);
  });

  it("títulos respeitam o filtro de status e status fora de título não consulta", async () => {
    const { client, chamadas } = stub(LINHAS);
    await buscarTextual(client, ORG_ID, {
      q: "estopa",
      limite: 5,
      entidade: "titulos",
      status: "entregue",
    });
    expect(
      chamadas.some(
        (c) =>
          c.tabela === "commercial_orders" &&
          c.metodos.some(
            ([m, args]) =>
              m === "in" &&
              args[0] === "status" &&
              Array.isArray(args[1]) &&
              args[1].length === 1 &&
              args[1][0] === "entregue",
          ),
      ),
    ).toBe(true);

    const { client: c2, chamadas: ch2 } = stub(LINHAS);
    const r = await buscarTextual(c2, ORG_ID, {
      q: "estopa",
      limite: 5,
      entidade: "titulos",
      status: "rascunho",
    });
    expect(r.secoes).toEqual([]);
    expect(ch2).toHaveLength(0);
  });
});
