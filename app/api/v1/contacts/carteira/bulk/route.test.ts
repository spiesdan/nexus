/**
 * POST /api/v1/contacts/carteira/bulk — status rápido em até 50 contatos.
 *
 * O dublê aplica de verdade os filtros `.eq(...)` do handler (id e
 * `organization_id`): é o que faz "contato de outra organização" e "remover o
 * filtro de tenant" reprovarem em vez de passar por acaso. O audit é espiado
 * para provar `contact.carteira_status_changed` com old/new.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

const auditSpy = vi.hoisted(() => vi.fn(async (_entrada: Record<string, unknown>) => undefined));

vi.mock("@/lib/audit", () => ({
  audit: auditSpy,
  isServiceRoleConfigured: () => false,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "22222222-2222-4222-8222-222222222222";
const ATIVO = "33333333-3333-4333-8333-333333333333";
const ANONIMIZADO = "44444444-4444-4444-8444-444444444444";
const DE_OUTRA_ORG = "55555555-5555-4555-8555-555555555555";
const AUSENTE = "66666666-6666-4666-8666-666666666666";

const authzOk = {
  ok: true as const,
  user: { id: "usuario-1", email: "v@j.test" },
  org: { orgId: ORG, role: "agent" as const, name: "Org" },
};

type ContatoFake = {
  id: string;
  organization_id: string;
  is_anonymized: boolean;
  carteira_status?: string | null;
  proxima_acao_em?: string | null;
  proxima_acao_nota?: string | null;
  [campo: string]: unknown;
};

function banco(contatosIniciais: ContatoFake[]) {
  const contatos = contatosIniciais.map((c) => ({ ...c }));
  const atualizacoes: Array<{ id: string; patch: Record<string, unknown> }> = [];
  const consultas: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];

  function cadeia(tabela: string) {
    const registro = { tabela, filtros: [] as Array<[string, unknown]> };
    consultas.push(registro);
    let operacao: "select" | "update" = "select";
    let patch: Record<string, unknown> | null = null;
    const aplica = () =>
      contatos.filter((c) =>
        registro.filtros.every(
          ([col, valor]) => (c as Record<string, unknown>)[col] === valor,
        ),
      );
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (col: string, valor: unknown) => {
        registro.filtros.push([col, valor]);
        return b;
      },
      is: (col: string, valor: unknown) => {
        registro.filtros.push([col, valor]);
        return b;
      },
      update: (valor: Record<string, unknown>) => {
        operacao = "update";
        patch = valor;
        return b;
      },
      maybeSingle: async () => {
        if (tabela !== "contacts") return { data: null, error: null };
        const achados = aplica();
        if (operacao === "update") {
          const alvo = achados[0];
          if (!alvo) return { data: null, error: null };
          Object.assign(alvo, patch);
          atualizacoes.push({ id: alvo.id, patch: patch ?? {} });
          return { data: { ...alvo }, error: null };
        }
        return { data: achados[0] ? { ...achados[0] } : null, error: null };
      },
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve, reject),
    };
    return b;
  }

  return {
    client: {
      from: (tabela: string) => cadeia(tabela),
      rpc: () => Promise.resolve({ error: null }),
    } as never,
    contatos,
    atualizacoes,
    consultas,
  };
}

function bancoPadrao() {
  return banco([
    {
      id: ATIVO,
      organization_id: ORG,
      is_anonymized: false,
      carteira_status: "nao_contatado",
      proxima_acao_em: null,
      proxima_acao_nota: null,
    },
    {
      id: ANONIMIZADO,
      organization_id: ORG,
      is_anonymized: true,
      carteira_status: "nao_contatado",
      proxima_acao_em: null,
      proxima_acao_nota: null,
    },
    {
      id: DE_OUTRA_ORG,
      organization_id: OUTRA_ORG,
      is_anonymized: false,
      carteira_status: "nao_contatado",
      proxima_acao_em: null,
      proxima_acao_nota: null,
    },
  ]);
}

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/contacts/carteira/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  auditSpy.mockClear();
  vi.mocked(requireRole).mockReset();
  vi.mocked(requireRole).mockResolvedValue(authzOk as never);
  vi.mocked(createClient).mockReset();
});

describe("POST /contacts/carteira/bulk", () => {
  it("atualiza o contato da org, ignora anonimizado e ausente/outra org sem abortar, com retorno por item", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await POST(
      req({
        ids: [ATIVO, ANONIMIZADO, DE_OUTRA_ORG, AUSENTE],
        carteira_status: "contatado",
      }),
    );

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: {
        atualizados: string[];
        ignorados_anonimizados: string[];
        nao_encontrados: string[];
        resultados: Array<{ id: string; status: string }>;
      };
    };
    expect(corpo.data.atualizados).toEqual([ATIVO]);
    expect(corpo.data.ignorados_anonimizados).toEqual([ANONIMIZADO]);
    expect(corpo.data.nao_encontrados).toEqual([DE_OUTRA_ORG, AUSENTE]);
    expect(corpo.data.resultados).toEqual([
      { id: ATIVO, status: "atualizado" },
      { id: ANONIMIZADO, status: "ignorado_anonimizado" },
      { id: DE_OUTRA_ORG, status: "nao_encontrado" },
      { id: AUSENTE, status: "nao_encontrado" },
    ]);

    // Só o contato da própria organização foi atualizado.
    expect(fake.atualizacoes).toHaveLength(1);
    expect(fake.atualizacoes[0]).toMatchObject({
      id: ATIVO,
      patch: { carteira_status: "contatado" },
    });
    expect(fake.contatos.find((c) => c.id === ATIVO)?.carteira_status).toBe("contatado");
    expect(fake.contatos.find((c) => c.id === ANONIMIZADO)?.carteira_status).toBe(
      "nao_contatado",
    );
    expect(fake.contatos.find((c) => c.id === DE_OUTRA_ORG)?.carteira_status).toBe(
      "nao_contatado",
    );

    // Guarda de tenant explícita também na consculta de existência.
    const consultasContato = fake.consultas.filter((c) => c.tabela === "contacts");
    expect(consultasContato.length).toBeGreaterThan(0);
    for (const consulta of consultasContato) {
      expect(consulta.filtros).toContainEqual(["organization_id", ORG]);
    }
  });

  it("audita contact.carteira_status_changed com old/new, ator, org e recurso", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await POST(req({ ids: [ATIVO], carteira_status: "pedir_retorno" }));
    expect(res.status).toBe(200);

    const chamada = auditSpy.mock.calls.find(
      ([entrada]) => entrada.action === "contact.carteira_status_changed",
    );
    expect(chamada, "mudança de status sem audit próprio").toBeDefined();
    expect(chamada?.[0]).toMatchObject({
      action: "contact.carteira_status_changed",
      actorUserId: "usuario-1",
      organizationId: ORG,
      resourceType: "contact",
      resourceId: ATIVO,
      metadata: expect.objectContaining({
        old_carteira_status: "nao_contatado",
        new_carteira_status: "pedir_retorno",
      }),
    });
    // E o contato.updated continua preservando o par old/new dos campos.
    const atualizado = auditSpy.mock.calls.find(
      ([entrada]) => entrada.action === "contact.updated",
    );
    expect(atualizado?.[0]).toMatchObject({
      metadata: expect.objectContaining({
        old_carteira_status: "nao_contatado",
        new_carteira_status: "pedir_retorno",
      }),
    });
  });

  it("não cruza tenant: lote só com contato de outra organização não atualiza nada", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await POST(req({ ids: [DE_OUTRA_ORG], carteira_status: "contatado" }));

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { atualizados: string[]; nao_encontrados: string[] };
    };
    expect(corpo.data.atualizados).toEqual([]);
    expect(corpo.data.nao_encontrados).toEqual([DE_OUTRA_ORG]);
    expect(fake.atualizacoes).toEqual([]);
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it("rejeita mais de 50 ids com 422 sem tocar o banco", async () => {
    const ids = Array.from(
      { length: 51 },
      (_, i) => `${String(i + 1).padStart(8, "0")}-1111-4111-8111-111111111111`,
    );

    const res = await POST(req({ ids, carteira_status: "contatado" }));

    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("validation_error");
    expect(createClient).not.toHaveBeenCalled();
  });

  it.each([
    ["status inválido", { ids: [ATIVO], carteira_status: "sumiu" }],
    ["status ausente", { ids: [ATIVO] }],
    ["lote vazio", { ids: [], carteira_status: "contatado" }],
    ["id não UUID", { ids: ["nao-e-uuid"], carteira_status: "contatado" }],
  ])("%s é 422 sem tocar o banco", async (_nome, body) => {
    const res = await POST(req(body));

    expect(res.status).toBe(422);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("guard negado devolve a resposta do requireRole e não cria client", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "unauthenticated" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    } as never);

    const res = await POST(req({ ids: [ATIVO], carteira_status: "contatado" }));

    expect(res.status).toBe(401);
    expect(createClient).not.toHaveBeenCalled();
  });
});
