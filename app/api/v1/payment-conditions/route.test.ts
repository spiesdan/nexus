/**
 * GET/POST /api/v1/payment-conditions (0370).
 *
 * O que se mede: a lista é da organização da sessão, `?ativo=1` é o seletor do
 * pedido novo (só ativas), o POST grava a org resolvida do authz — nunca do
 * body — e nome duplicado vira 409, não 500.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";

interface Chamada {
  tabela: string;
  op: string;
  args: unknown[];
}

function clienteFalso(condicoes: Record<string, unknown>[], erroInsert?: { code: string }) {
  const chamadas: Chamada[] = [];
  return {
    chamadas,
    from(tabela: string) {
      const filtros: Array<(r: Record<string, unknown>) => boolean> = [];
      let operacao = "select";
      let inserido: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (coluna: string, valor: unknown) => {
        chamadas.push({ tabela, op: operacao, args: ["eq", coluna, valor] });
        filtros.push((r) => r[coluna] === valor);
        return q;
      };
      q.order = () => q;
      q.limit = () => Promise.resolve({ data: condicoes.filter((r) => filtros.every((f) => f(r))), error: null });
      q.insert = (valor: Record<string, unknown>) => {
        operacao = "insert";
        inserido = valor;
        chamadas.push({ tabela, op: "insert", args: [valor] });
        return q;
      };
      q.single = () =>
        Promise.resolve(
          erroInsert
            ? { data: null, error: erroInsert }
            : { data: { id: "c1", ...inserido }, error: null },
        );
      return q;
    },
  };
}

function get(query = "") {
  return import("@/app/api/v1/payment-conditions/route").then(({ GET }) =>
    GET(new NextRequest(`http://x/api/v1/payment-conditions${query}`)),
  );
}

function post(body: unknown) {
  return import("@/app/api/v1/payment-conditions/route").then(({ POST }) =>
    POST(
      new NextRequest("http://x/api/v1/payment-conditions", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      }),
    ),
  );
}

const CONDICOES = [
  { id: "c1", organization_id: ORG, nome: "À vista", ativo: true },
  { id: "c2", organization_id: ORG, nome: "Boleto 30", ativo: true },
  { id: "c3", organization_id: ORG, nome: "Cheque 45", ativo: false },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "manager" },
  } as never);
});

describe("GET /api/v1/payment-conditions", () => {
  it("lista a organização da sessão e filtra ?ativo=1", async () => {
    const fake = clienteFalso(CONDICOES);
    vi.mocked(createClient).mockResolvedValue(fake as never);

    const res = await get("?ativo=1");
    const corpo = (await res.json()) as { data: { id: string }[] };

    expect(res.status).toBe(200);
    expect(corpo.data.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(
      fake.chamadas.some(
        (c) => c.op === "select" && c.args[0] === "eq" && c.args[1] === "organization_id" && c.args[2] === ORG,
      ),
    ).toBe(true);
    expect(
      fake.chamadas.some((c) => c.args[0] === "eq" && c.args[1] === "ativo" && c.args[2] === true),
    ).toBe(true);
  });

  it("sem ?ativo lista também as desativadas (tela de configuração)", async () => {
    vi.mocked(createClient).mockResolvedValue(clienteFalso(CONDICOES) as never);
    const corpo = (await (await get()).json()) as { data: { id: string }[] };
    expect(corpo.data.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
  });
});

describe("POST /api/v1/payment-conditions", () => {
  it("grava com a organização da sessão e audita", async () => {
    const fake = clienteFalso([]);
    vi.mocked(createClient).mockResolvedValue(fake as never);

    const res = await post({ nome: "Boleto 45", prazo_dias: 45, instrumento: "boleto" });
    expect(res.status).toBe(201);

    const insert = fake.chamadas.find((c) => c.op === "insert");
    expect(insert?.args[0]).toMatchObject({
      nome: "Boleto 45",
      prazo_dias: 45,
      instrumento: "boleto",
      organization_id: ORG,
      created_by: "u1",
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "payment_condition.created", resourceId: "c1" }),
    );
  });

  it("nome duplicado é 409 com mensagem, não 500", async () => {
    vi.mocked(createClient).mockResolvedValue(
      clienteFalso([], { code: "23505" }) as never,
    );
    const res = await post({ nome: "Boleto 45", prazo_dias: 45 });
    expect(res.status).toBe(409);
    const corpo = (await res.json()) as { error: { message: string } };
    expect(corpo.error.message).toContain("Já existe");
  });

  it("corpo inválido é 422 e nada é gravado", async () => {
    const fake = clienteFalso([]);
    vi.mocked(createClient).mockResolvedValue(fake as never);
    const res = await post({ nome: "B", prazo_dias: -1 });
    expect(res.status).toBe(422);
    expect(fake.chamadas.some((c) => c.op === "insert")).toBe(false);
  });
});
