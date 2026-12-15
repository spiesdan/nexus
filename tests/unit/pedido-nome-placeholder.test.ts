import { describe, expect, it } from "vitest";

import { ressincronizarNomeDoContatoNasOrdens } from "@/lib/comercial/ressincronizar-nome-do-contato";
import { ehPlaceholderDeNome, nomeDeExibicao } from "@/lib/contacts/nome-de-exibicao";
import { pedidoCreateSchema } from "@/lib/schemas/pedidos";

describe("placeholder '****' não é nome de cliente", () => {
  it("reconhece a máscara de asteriscos", () => {
    expect(ehPlaceholderDeNome("****")).toBe(true);
    expect(ehPlaceholderDeNome("  ** ")).toBe(true);
    expect(ehPlaceholderDeNome("IGREJA MATRIZ CRISTO REI")).toBe(false);
  });

  it("nomeDeExibicao pula a máscara e usa o próximo candidato", () => {
    expect(
      nomeDeExibicao({ fantasia: "****", display_name: "****", name: "IGREJA MATRIZ CRISTO REI" }),
    ).toBe("IGREJA MATRIZ CRISTO REI");
  });

  it("só máscara cai em 'Sem nome' em vez de vazar asteriscos", () => {
    expect(nomeDeExibicao({ fantasia: "****", display_name: "****", name: "****" })).toBe(
      "Sem nome",
    );
  });

  it("a criação de pedido recusa cliente_nome '****'", () => {
    const r = pedidoCreateSchema.safeParse({
      cliente_nome: "****",
      itens: [{ quantidade: 1, preco_unit_cents: 100 }],
    });
    expect(r.success).toBe(false);
  });
});

/**
 * Fake mínimo do PostgREST: aplica `.eq/.in/.not` e devolve as linhas da tabela.
 * O que importa é quais pedidos o helper atualiza — e quais ele deixa em paz.
 */
function banco(estado: {
  ordens: { id: string; status: string; contact_id: string; organization_id: string }[];
  notas: { order_id: string | null; status: string }[];
  vinculos: { order_id: string }[];
}) {
  const atualizados: string[] = [];
  const filtros: { col: string; op: string; valor: unknown }[] = [];
  let tabela = "";
  let operacao = "select";
  let patch: Record<string, unknown> | null = null;

  const chain: Record<string, unknown> = {
    select() {
      return chain;
    },
    update(valor: Record<string, unknown>) {
      operacao = "update";
      patch = valor;
      return chain;
    },
    eq(col: string, valor: unknown) {
      filtros.push({ col, op: "eq", valor });
      return chain;
    },
    in(col: string, valor: unknown[]) {
      filtros.push({ col, op: "in", valor });
      return chain;
    },
    not(col: string, op: string, valor: string) {
      filtros.push({ col, op: `not:${op}`, valor });
      return chain;
    },
    then(resolve: (v: unknown) => void) {
      const passa = (linha: Record<string, unknown>) =>
        filtros.every((f) => {
          const v = linha[f.col];
          if (f.op === "eq") return v === f.valor;
          if (f.op === "in") return (f.valor as unknown[]).includes(v);
          if (f.op === "not:in") {
            const lista = String(f.valor)
              .replace(/[()]/g, "")
              .split(",")
              .map((s) => s.trim());
            return !lista.includes(String(v));
          }
          return true;
        });
      if (tabela === "commercial_orders" && operacao === "update" && patch) {
        const linhas = estado.ordens.filter(passa);
        for (const l of linhas) atualizados.push(l.id);
        return resolve({ data: linhas.map((l) => ({ id: l.id })), error: null });
      }
      const fonte =
        tabela === "commercial_orders"
          ? estado.ordens
          : tabela === "invoices"
            ? estado.notas
            : estado.vinculos;
      return resolve({ data: (fonte as Record<string, unknown>[]).filter(passa), error: null });
    },
  };
  const client = {
    from(t: string) {
      tabela = t;
      operacao = "select";
      patch = null;
      filtros.length = 0;
      return chain;
    },
  };
  return { client: client as never, atualizados };
}

describe("ressincronizar nome do contato nos pedidos abertos", () => {
  it("atualiza só pedido aberto e sem nota viva", async () => {
    const { client, atualizados } = banco({
      ordens: [
        { id: "aberto-sem-nota", status: "aprovado", contact_id: "c1", organization_id: "o1" },
        { id: "aberto-com-nota", status: "aprovado", contact_id: "c1", organization_id: "o1" },
        { id: "ja-faturado", status: "faturado", contact_id: "c1", organization_id: "o1" },
        { id: "cancelado", status: "cancelado", contact_id: "c1", organization_id: "o1" },
      ],
      notas: [{ order_id: "aberto-com-nota", status: "autorizada" }],
      vinculos: [],
    });
    const n = await ressincronizarNomeDoContatoNasOrdens(
      client,
      "o1",
      "c1",
      "IGREJA MATRIZ CRISTO REI - MITRA DIOCESANA DE CACADOR",
    );
    expect(n).toBe(1);
    expect(atualizados).toEqual(["aberto-sem-nota"]);
  });

  it("nome vazio ou máscara não dispara update", async () => {
    const { client, atualizados } = banco({
      ordens: [{ id: "p1", status: "rascunho", contact_id: "c1", organization_id: "o1" }],
      notas: [],
      vinculos: [],
    });
    expect(await ressincronizarNomeDoContatoNasOrdens(client, "o1", "c1", "****")).toBe(0);
    expect(atualizados).toEqual([]);
  });
});
