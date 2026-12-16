import { describe, expect, it, vi } from "vitest";

import { criarPedidoComercial } from "@/lib/comercial/criar-pedido";
import { ressincronizarNomeDoContatoNasOrdens } from "@/lib/comercial/ressincronizar-nome-do-contato";
import { ehPlaceholderDeNome, nomeDeExibicao } from "@/lib/contacts/nome-de-exibicao";
import { pedidoCreateSchema } from "@/lib/schemas/pedidos";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const ORG = "c05e7a00-0000-4000-8000-000000000001";
const CONTATO = "c05e7a00-0000-4000-8000-0000000000c1";
const USUARIO = "c05e7a00-0000-4000-8000-0000000000a1";
const NOME_IGREJA = "IGREJA MATRIZ CRISTO REI - MITRA DIOCESANA DE CACADOR";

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

  it.each([
    ["cliente avulso", undefined],
    ["contato vinculado que não foi encontrado", "00000000-0000-4000-8000-000000000099"],
  ])(
    "criarPedidoComercial recusa nome placeholder vindo de %s, sem gravar pedido",
    async (_caso, contact_id) => {
      const { client, inseridos } = bancoDeCriacao();
      const entrada = {
        ...pedidoCreateSchema.parse({
          cliente_nome: "Cliente Válido",
          itens: [{ quantidade: 1, preco_unit_cents: 100 }],
        }),
        contact_id,
        cliente_nome: "****",
      };
      const r = await criarPedidoComercial(
        client,
        client,
        { orgId: ORG, userId: null, podeIgnorar: false },
        entrada,
      );
      expect(r).toEqual({
        ok: false,
        code: "validation_failed",
        message: "Nome do cliente inválido.",
      });
      expect(inseridos).toEqual([]);
    },
  );
});

/**
 * Fake mínimo do PostgREST para `criarPedidoComercial`: aplica `.eq/.in/.not`
 * e devolve as linhas da tabela. Cada `from()` cria uma corrente própria para
 * suportar as consultas concorrentes do `Promise.all` sem vazar filtros.
 */
function banco(estado: {
  ordens: { id: string; status: string; contact_id: string; organization_id: string }[];
  notas: { order_id: string | null; status: string; organization_id: string }[];
  vinculos: { order_id: string; organization_id: string }[];
}) {
  const atualizados: string[] = [];
  const client = {
    from(tabela: string) {
      const filtros: { col: string; op: string; valor: unknown }[] = [];
      let operacao = "select";
      let patch: Record<string, unknown> | null = null;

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
          if (tabela === "commercial_orders" && operacao === "update" && patch) {
            const linhas = estado.ordens.filter(passa);
            for (const l of linhas) {
              atualizados.push(l.id);
              Object.assign(l, patch);
            }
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
      return chain;
    },
  };
  return { client: client as never, atualizados };
}

/** Fake do cliente para `criarPedidoComercial`; registra inserts para provar que a recusa não grava. */
function bancoDeCriacao() {
  const inseridos: { tabela: string; valor: unknown }[] = [];
  const client = {
    from(tabela: string) {
      let operacao = "select";
      let valor: unknown = null;
      const chain: Record<string, unknown> = {
        select() {
          return chain;
        },
        eq() {
          return chain;
        },
        in() {
          return chain;
        },
        not() {
          return chain;
        },
        insert(v: unknown) {
          operacao = "insert";
          valor = v;
          inseridos.push({ tabela, valor: v });
          return chain;
        },
        maybeSingle() {
          return Promise.resolve({ data: null, error: null });
        },
        single() {
          const dados =
            tabela === "commercial_orders"
              ? { id: "pedido-novo", ...(valor as Record<string, unknown>) }
              : null;
          return Promise.resolve({ data: dados, error: null });
        },
        then(resolve: (v: unknown) => void) {
          if (operacao === "insert") return resolve({ data: null, error: null });
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc(fn: string) {
      if (fn === "fn_proximo_numero_pedido") return Promise.resolve({ data: 70047, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { client: client as never, inseridos };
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
      notas: [{ order_id: "aberto-com-nota", status: "autorizada", organization_id: "o1" }],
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

  it("vínculo em invoice_orders também impede a atualização", async () => {
    const { client, atualizados } = banco({
      ordens: [
        { id: "aberto-sem-vinculo", status: "aprovado", contact_id: "c1", organization_id: "o1" },
        { id: "aberto-com-vinculo", status: "aprovado", contact_id: "c1", organization_id: "o1" },
      ],
      notas: [],
      vinculos: [{ order_id: "aberto-com-vinculo", organization_id: "o1" }],
    });
    const n = await ressincronizarNomeDoContatoNasOrdens(client, "o1", "c1", NOME_IGREJA);
    expect(n).toBe(1);
    expect(atualizados).toEqual(["aberto-sem-vinculo"]);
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

/**
 * Fake do PATCH de contato: contacts para o SELECT/UPDATE e as tabelas que o
 * helper de ressincronização consulta (ordens, notas e vínculos). Cada `from()`
 * tem corrente e filtros próprios, como o PostgREST real.
 */
function bancoDoPatch(estadoInicial: Record<string, unknown>) {
  const estado = { ...estadoInicial };
  const ordens = [
    { id: "aberto-sem-nota", status: "aprovado", contact_id: CONTATO, organization_id: ORG },
    { id: "aberto-com-nota", status: "aprovado", contact_id: CONTATO, organization_id: ORG },
    { id: "aberto-com-vinculo", status: "aprovado", contact_id: CONTATO, organization_id: ORG },
    { id: "faturado", status: "faturado", contact_id: CONTATO, organization_id: ORG },
  ];
  const notas = [{ order_id: "aberto-com-nota", status: "autorizada", organization_id: ORG }];
  const vinculos = [{ order_id: "aberto-com-vinculo", organization_id: ORG }];
  const atualizados: { id: string; cliente_nome: unknown }[] = [];

  const client = {
    from(tabela: string) {
      const filtros: { col: string; op: string; valor: unknown }[] = [];
      let operacao = "select";
      let patch: Record<string, unknown> | null = null;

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
        maybeSingle() {
          if (tabela !== "contacts") return Promise.resolve({ data: null, error: null });
          if (operacao === "update" && patch) {
            return Promise.resolve({ data: { ...estado, ...patch }, error: null });
          }
          return Promise.resolve({ data: { ...estado }, error: null });
        },
        then(resolve: (v: unknown) => void) {
          if (tabela === "commercial_orders" && operacao === "update" && patch) {
            const linhas = ordens.filter(passa);
            for (const l of linhas) {
              Object.assign(l, patch);
              atualizados.push({ id: l.id, cliente_nome: patch.cliente_nome });
            }
            return resolve({ data: linhas.map((l) => ({ id: l.id })), error: null });
          }
          const fonte =
            tabela === "commercial_orders"
              ? ordens
              : tabela === "invoices"
                ? notas
                : tabela === "invoice_orders"
                  ? vinculos
                  : [];
          return resolve({ data: (fonte as Record<string, unknown>[]).filter(passa), error: null });
        },
      };
      return chain;
    },
    rpc() {
      return Promise.resolve({ error: null });
    },
  };
  return { client: client as never, atualizados };
}

describe("PATCH do contato ressincroniza o nome nos pedidos abertos", () => {
  async function patch(input: Record<string, unknown>) {
    const { client, atualizados } = bancoDoPatch({
      id: CONTATO,
      organization_id: ORG,
      is_anonymized: false,
      tags: [],
      email: null,
      phone_number: null,
      name: "****",
      display_name: "****",
      fantasia: null,
      consent: {},
    });
    const { patchContactHandler } = await import("@/app/api/v1/contacts/_handler");
    const contato = await patchContactHandler(
      client,
      {
        organization_id: ORG,
        actor: { type: "user", id: USUARIO },
        requestId: "req-1",
      },
      CONTATO,
      input as never,
    );
    return { contato, atualizados };
  }

  it("corrigir o nome atualiza só pedido aberto, sem nota viva nem vínculo de nota", async () => {
    const { contato, atualizados } = await patch({ name: NOME_IGREJA, display_name: NOME_IGREJA });
    expect(contato.name).toBe(NOME_IGREJA);
    expect(atualizados).toEqual([{ id: "aberto-sem-nota", cliente_nome: NOME_IGREJA }]);
  });

  it("PATCH que não mexe no nome não dispara a ressincronização", async () => {
    const { atualizados } = await patch({ email: "novo@exemplo.com" });
    expect(atualizados).toEqual([]);
  });
});
