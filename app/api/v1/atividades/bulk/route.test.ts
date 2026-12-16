/**
 * POST /api/v1/atividades/bulk — tentativa em lote para até 50 contatos.
 *
 * O dublê aplica de verdade os filtros `.eq(...)`/`.in(...)` da consulta de
 * contatos: é o que faz "contato de outra organização" e "remover o filtro de
 * tenant" reprovarem em vez de passar por acaso. O audit é espiado para provar
 * `commercial_activity.created` por tentativa criada.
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
const ATIVO_1 = "33333333-3333-4333-8333-333333333333";
const ATIVO_2 = "44444444-4444-4444-8444-444444444444";
const ANONIMIZADO = "55555555-5555-4555-8555-555555555555";
const DE_OUTRA_ORG = "66666666-6666-4666-8666-666666666666";
const AUSENTE = "77777777-7777-4777-8777-777777777777";

const authzOk = {
  ok: true as const,
  user: { id: "usuario-1", email: "v@j.test" },
  org: { orgId: ORG, role: "agent" as const, name: "Org" },
};

type ContatoFake = { id: string; organization_id: string; is_anonymized: boolean };

function banco(contatosIniciais: ContatoFake[], opts: { falharInsertEm?: string[] } = {}) {
  const contatos = contatosIniciais.map((c) => ({ ...c }));
  const consultas: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];
  const inserts: Array<Record<string, unknown>> = [];
  let seq = 0;

  function cadeia(tabela: string) {
    const registro = { tabela, filtros: [] as Array<[string, unknown]> };
    consultas.push(registro);
    let inserindo: Record<string, unknown> | null = null;
    const filtrar = () =>
      contatos.filter((c) =>
        registro.filtros.every(([col, valor]) => {
          const atual = (c as Record<string, unknown>)[col];
          if (Array.isArray(valor)) return valor.includes(atual);
          return atual === valor;
        }),
      );
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (col: string, valor: unknown) => {
        registro.filtros.push([col, valor]);
        return b;
      },
      in: (col: string, valores: unknown[]) => {
        registro.filtros.push([col, valores]);
        return b;
      },
      insert: (valor: Record<string, unknown>) => {
        inserindo = valor;
        if (tabela === "commercial_activities") inserts.push(valor);
        return b;
      },
      single: async () => {
        if (tabela !== "commercial_activities" || !inserindo) return { data: null, error: null };
        if (opts.falharInsertEm?.includes(String(inserindo.contact_id))) {
          return { data: null, error: { message: "insert falhou" } };
        }
        seq += 1;
        return { data: { id: `atividade-${seq}` }, error: null };
      },
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve({
          data: tabela === "contacts" ? filtrar() : [],
          error: null,
        }).then(resolve, reject),
    };
    return b;
  }

  return { client: { from: (tabela: string) => cadeia(tabela) } as never, consultas, inserts };
}

function bancoPadrao() {
  return banco([
    { id: ATIVO_1, organization_id: ORG, is_anonymized: false },
    { id: ATIVO_2, organization_id: ORG, is_anonymized: false },
    { id: ANONIMIZADO, organization_id: ORG, is_anonymized: true },
    { id: DE_OUTRA_ORG, organization_id: OUTRA_ORG, is_anonymized: false },
  ]);
}

function uuids(n: number): string[] {
  return Array.from(
    { length: n },
    (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  );
}

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/atividades/bulk", {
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

describe("POST /api/v1/atividades/bulk", () => {
  it("cria uma tentativa por contato elegível e põe os demais no balde próprio sem abortar", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await POST(
      req({
        ids: [ATIVO_1, ANONIMIZADO, AUSENTE, DE_OUTRA_ORG, ATIVO_2],
        tipo: "whatsapp",
        resultado: "  Respondeu  ",
        observacao: "  Pediu retorno  ",
        ocorrida_em: "2026-12-15T10:30:00-03:00",
        // Campo fora do contrato não pode trocar o usuário da sessão.
        user_id: "intruso",
      }),
    );

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: {
        criados: string[];
        ignorados_anonimizados: string[];
        nao_encontrados: string[];
        erros: string[];
        resultados: Array<{ id: string; status: string; atividade_id?: string }>;
      };
    };
    expect(corpo.data).toEqual({
      criados: [ATIVO_1, ATIVO_2],
      ignorados_anonimizados: [ANONIMIZADO],
      nao_encontrados: [AUSENTE, DE_OUTRA_ORG],
      erros: [],
      resultados: [
        { id: ATIVO_1, status: "criado", atividade_id: "atividade-1" },
        { id: ANONIMIZADO, status: "ignorado_anonimizado" },
        { id: AUSENTE, status: "nao_encontrado" },
        { id: DE_OUTRA_ORG, status: "nao_encontrado" },
        { id: ATIVO_2, status: "criado", atividade_id: "atividade-2" },
      ],
    });

    expect(fake.inserts).toEqual([
      {
        organization_id: ORG,
        contact_id: ATIVO_1,
        tipo: "whatsapp",
        resultado: "Respondeu",
        observacao: "Pediu retorno",
        user_id: "usuario-1",
        ocorrida_em: "2026-12-15T10:30:00-03:00",
      },
      {
        organization_id: ORG,
        contact_id: ATIVO_2,
        tipo: "whatsapp",
        resultado: "Respondeu",
        observacao: "Pediu retorno",
        user_id: "usuario-1",
        ocorrida_em: "2026-12-15T10:30:00-03:00",
      },
    ]);

    // Posse: a consulta filtra tenant e enumera só os ids pedidos.
    const consultaContatos = fake.consultas.find((c) => c.tabela === "contacts");
    expect(consultaContatos?.filtros).toContainEqual(["organization_id", ORG]);
    expect(consultaContatos?.filtros).toContainEqual([
      "id",
      [ATIVO_1, ANONIMIZADO, AUSENTE, DE_OUTRA_ORG, ATIVO_2],
    ]);

    expect(auditSpy).toHaveBeenCalledTimes(2);
    expect(auditSpy.mock.calls[0]?.[0]).toMatchObject({
      organizationId: ORG,
      actorUserId: "usuario-1",
      action: "commercial_activity.created",
      resourceType: "commercial_activities",
      resourceId: "atividade-1",
      requestId: expect.any(String),
    });
    expect(auditSpy.mock.calls[1]?.[0]).toMatchObject({
      organizationId: ORG,
      actorUserId: "usuario-1",
      action: "commercial_activity.created",
      resourceType: "commercial_activities",
      resourceId: "atividade-2",
      requestId: expect.any(String),
    });
  });

  it("usa os defaults do schema single quando tipo/resultado/observacao/ocorrida_em faltam", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await POST(req({ ids: [ATIVO_1] }));

    expect(res.status).toBe(200);
    expect(fake.inserts).toHaveLength(1);
    const insert = fake.inserts[0] ?? {};
    expect(insert).toMatchObject({
      organization_id: ORG,
      contact_id: ATIVO_1,
      tipo: "visita",
      resultado: null,
      observacao: null,
      user_id: "usuario-1",
    });
    expect(typeof insert.ocorrida_em).toBe("string");
    expect(Number.isNaN(Date.parse(String(insert.ocorrida_em)))).toBe(false);
  });

  it("aceita 50 ids e rejeita 51 com 422 sem tocar o banco nem auditar", async () => {
    const ids50 = uuids(50);
    const fake50 = banco(
      ids50.map((id) => ({ id, organization_id: ORG, is_anonymized: false })),
    );
    vi.mocked(createClient).mockResolvedValue(fake50.client);

    const ok50 = await POST(req({ ids: ids50, tipo: "ligacao" }));
    expect(ok50.status).toBe(200);
    const corpo50 = (await ok50.json()) as {
      data: { criados: string[]; resultados: Array<{ status: string }> };
    };
    expect(corpo50.data.criados).toEqual(ids50);
    expect(fake50.inserts).toHaveLength(50);
    expect(auditSpy).toHaveBeenCalledTimes(50);

    auditSpy.mockClear();
    vi.mocked(createClient).mockReset();
    const fake51 = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake51.client);

    const res51 = await POST(req({ ids: uuids(51), tipo: "ligacao" }));
    expect(res51.status).toBe(422);
    const corpo51 = (await res51.json()) as { error: { code: string } };
    expect(corpo51.error.code).toBe("validation_error");
    expect(fake51.consultas).toEqual([]);
    expect(fake51.inserts).toEqual([]);
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["lista vazia", { ids: [] }],
    ["id que não é UUID", { ids: ["nao-e-uuid"] }],
    ["tipo fora do vocabulário", { ids: [ATIVO_1], tipo: "reuniao" }],
    ["resultado acima de 200", { ids: [ATIVO_1], resultado: "x".repeat(201) }],
    ["observação acima de 2000", { ids: [ATIVO_1], observacao: "x".repeat(2_001) }],
    ["ocorrida_em sem fuso", { ids: [ATIVO_1], ocorrida_em: "2026-12-15T10:30:00" }],
  ])("%s é 422 sem gravar nem auditar", async (_nome, body) => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await POST(req(body));

    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("validation_error");
    expect(fake.consultas).toEqual([]);
    expect(fake.inserts).toEqual([]);
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it("erro de insert num item vira balde 'erro' e não aborta nem audita os demais", async () => {
    const fake = banco(
      [
        { id: ATIVO_1, organization_id: ORG, is_anonymized: false },
        { id: ATIVO_2, organization_id: ORG, is_anonymized: false },
      ],
      { falharInsertEm: [ATIVO_2] },
    );
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await POST(req({ ids: [ATIVO_1, ATIVO_2], tipo: "email" }));

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: {
        criados: string[];
        erros: string[];
        resultados: Array<{ id: string; status: string; atividade_id?: string }>;
      };
    };
    expect(corpo.data).toEqual({
      criados: [ATIVO_1],
      ignorados_anonimizados: [],
      nao_encontrados: [],
      erros: [ATIVO_2],
      resultados: [
        { id: ATIVO_1, status: "criado", atividade_id: "atividade-1" },
        { id: ATIVO_2, status: "erro" },
      ],
    });
    expect(auditSpy).toHaveBeenCalledTimes(1);
    expect(auditSpy.mock.calls[0]?.[0]).toMatchObject({ resourceId: "atividade-1" });
  });

  it("exige role agent em commercial_activities e devolve a resposta do guard sem tocar o banco", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      }),
    } as never);

    const res = await POST(req({ ids: [ATIVO_1], tipo: "ligacao" }));

    expect(res.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith(
      "agent",
      expect.objectContaining({ resource: "commercial_activities" }),
    );
    expect(fake.consultas).toEqual([]);
    expect(fake.inserts).toEqual([]);
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it("JSON malformado é 400 body_malformed sem tocar o banco", async () => {
    const fake = bancoPadrao();
    vi.mocked(createClient).mockResolvedValue(fake.client);

    const res = await POST(
      new NextRequest("http://localhost/api/v1/atividades/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );

    expect(res.status).toBe(400);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("body_malformed");
    expect(fake.consultas).toEqual([]);
    expect(auditSpy).not.toHaveBeenCalled();
  });
});
