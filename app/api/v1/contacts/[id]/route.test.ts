/**
 * PATCH /api/v1/contacts/[id] — campos da Carteira de Clientes (0386):
 * `carteira_status`, `proxima_acao_em`, `proxima_acao_nota`.
 *
 * O dublê aplica os filtros `.eq(...)` de verdade, então cruzar tenant ou
 * remover o filtro de `organization_id` reprova. O audit é espiado para provar
 * que a mudança de status grava `contact.carteira_status_changed` com old/new
 * e que `contact.updated` guarda o antes/depois dos campos da Carteira.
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

import { PATCH } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "22222222-2222-4222-8222-222222222222";
const CONTATO = "33333333-3333-4333-8333-333333333333";
const CONTATO_OUTRA_ORG = "44444444-4444-4444-8444-444444444444";
const CONTATO_ANON = "55555555-5555-4555-8555-555555555555";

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
      id: CONTATO,
      organization_id: ORG,
      is_anonymized: false,
      carteira_status: "nao_contatado",
      proxima_acao_em: null,
      proxima_acao_nota: null,
    },
    {
      id: CONTATO_OUTRA_ORG,
      organization_id: OUTRA_ORG,
      is_anonymized: false,
      carteira_status: "nao_contatado",
      proxima_acao_em: null,
      proxima_acao_nota: null,
    },
    {
      id: CONTATO_ANON,
      organization_id: ORG,
      is_anonymized: true,
      carteira_status: "nao_contatado",
      proxima_acao_em: null,
      proxima_acao_nota: null,
    },
  ]);
}

function req(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTATO}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function ctx(id = CONTATO) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  auditSpy.mockClear();
  vi.mocked(requireRole).mockReset();
  vi.mocked(requireRole).mockResolvedValue(authzOk as never);
  vi.mocked(createClient).mockReset();
});

describe("PATCH /contacts/[id] — Carteira de Clientes", () => {
  it("grava status, próxima ação e nota; audita o par old/new e o código próprio do status", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await PATCH(
      req({
        carteira_status: "contatado",
        proxima_acao_em: "2026-12-20",
        proxima_acao_nota: "  Ligar de volta  ",
      }),
      ctx(),
    );

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: Record<string, unknown>;
    };
    expect(corpo.data).toMatchObject({
      id: CONTATO,
      carteira_status: "contatado",
      proxima_acao_em: "2026-12-20T12:00:00-03:00",
      proxima_acao_nota: "Ligar de volta",
    });

    expect(fake.atualizacoes).toHaveLength(1);
    expect(fake.atualizacoes[0]).toMatchObject({
      id: CONTATO,
      patch: {
        carteira_status: "contatado",
        proxima_acao_em: "2026-12-20T12:00:00-03:00",
        proxima_acao_nota: "Ligar de volta",
      },
    });

    // Select e update carregam os dois filtros: organização (authz) e id.
    for (const consulta of fake.consultas.filter((c) => c.tabela === "contacts")) {
      expect(consulta.filtros).toContainEqual(["organization_id", ORG]);
      expect(consulta.filtros).toContainEqual(["id", CONTATO]);
    }

    const atualizado = auditSpy.mock.calls.find(
      ([entrada]) => entrada.action === "contact.updated",
    );
    expect(atualizado?.[0]).toMatchObject({
      organizationId: ORG,
      actorUserId: "usuario-1",
      resourceType: "contact",
      resourceId: CONTATO,
      metadata: expect.objectContaining({
        old_carteira_status: "nao_contatado",
        new_carteira_status: "contatado",
        old_proxima_acao_em: null,
        new_proxima_acao_em: "2026-12-20T12:00:00-03:00",
        old_proxima_acao_nota: null,
        new_proxima_acao_nota: "Ligar de volta",
      }),
    });

    const statusMudou = auditSpy.mock.calls.find(
      ([entrada]) => entrada.action === "contact.carteira_status_changed",
    );
    expect(statusMudou?.[0]).toMatchObject({
      organizationId: ORG,
      actorUserId: "usuario-1",
      resourceType: "contact",
      resourceId: CONTATO,
      metadata: expect.objectContaining({
        old_carteira_status: "nao_contatado",
        new_carteira_status: "contatado",
      }),
    });
  });

  it("aceita nulo para limpar a próxima ação e nota vazia vira nula, sem audit de status", async () => {
    const fake = banco([
      {
        id: CONTATO,
        organization_id: ORG,
        is_anonymized: false,
        carteira_status: "pedir_retorno",
        proxima_acao_em: "2026-12-20T15:00:00.000Z",
        proxima_acao_nota: "Retornar",
      },
    ]);
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await PATCH(
      req({ proxima_acao_em: null, proxima_acao_nota: "" }),
      ctx(),
    );

    expect(res.status).toBe(200);
    expect(fake.atualizacoes).toHaveLength(1);
    expect(fake.atualizacoes[0]?.patch).toMatchObject({
      proxima_acao_em: null,
      proxima_acao_nota: null,
    });
    expect(fake.atualizacoes[0]?.patch).not.toHaveProperty("carteira_status");

    const atualizado = auditSpy.mock.calls.find(
      ([entrada]) => entrada.action === "contact.updated",
    );
    expect(atualizado?.[0]).toMatchObject({
      metadata: expect.objectContaining({
        old_proxima_acao_em: "2026-12-20T15:00:00.000Z",
        new_proxima_acao_em: null,
        old_proxima_acao_nota: "Retornar",
        new_proxima_acao_nota: null,
      }),
    });
    expect(
      auditSpy.mock.calls.some(
        ([entrada]) => entrada.action === "contact.carteira_status_changed",
      ),
    ).toBe(false);
  });

  it("contato de outra organização é 404 e não é atualizado nem auditado", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await PATCH(
      req({ carteira_status: "contatado" }),
      ctx(CONTATO_OUTRA_ORG),
    );

    expect(res.status).toBe(404);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("not_found");
    expect(fake.atualizacoes).toEqual([]);
    expect(
      fake.contatos.find((c) => c.id === CONTATO_OUTRA_ORG)?.carteira_status,
    ).toBe("nao_contatado");
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it("contato anonimizado é 403 (LGPD) e não grava nem audita", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await PATCH(
      req({ carteira_status: "contatado" }),
      ctx(CONTATO_ANON),
    );

    expect(res.status).toBe(403);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("lgpd_anonymization_irreversible");
    expect(fake.atualizacoes).toEqual([]);
    expect(fake.contatos.find((c) => c.id === CONTATO_ANON)?.carteira_status).toBe(
      "nao_contatado",
    );
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["status inválido", { carteira_status: "cliente_ouro" }],
    ["status nulo", { carteira_status: null }],
    ["data em formato brasileiro", { proxima_acao_em: "20/12/2026" }],
    ["data inexistente", { proxima_acao_em: "2026-02-31" }],
    ["instante sem fuso", { proxima_acao_em: "2026-12-20T10:00:00" }],
    ["nota acima de 1000 caracteres", { proxima_acao_nota: "x".repeat(1_001) }],
  ])("%s é 422 sem gravar nem auditar", async (_nome, body) => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await PATCH(req(body), ctx());

    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("validation_error");
    expect(fake.consultas).toEqual([]);
    expect(fake.atualizacoes).toEqual([]);
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it("guard negado devolve a resposta do requireRole e não toca o contato", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      }),
    } as never);

    const res = await PATCH(req({ carteira_status: "contatado" }), ctx());

    expect(res.status).toBe(403);
    expect(fake.consultas).toEqual([]);
    expect(fake.atualizacoes).toEqual([]);
    expect(auditSpy).not.toHaveBeenCalled();
  });
});
