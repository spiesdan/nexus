/**
 * A ROTA DO RESUMO DA CARTEIRA — grupos por cidade/UF canônica do IBGE, com
 * total e contagem por status, aplicando o MESMO recorte da lista.
 *
 * O que se prova aqui (ligação rota → consulta → agrupamento):
 *  - escopo obrigatório: organização explícita, sem anonimizados nem mesclados;
 *  - filtros da Carteira (cidade por variantes IBGE + UF, status, próxima ação,
 *    sem_cidade=1) chegam à consulta;
 *  - Irati/PR e Irati/SC não se misturam e "Sem cidade/UF" nunca some;
 *  - o corpo é `{ data: { grupos: [...] } }`, no formato que o normalizador do
 *    frontend aceita.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const authzOk = {
  ok: true as const,
  user: { id: "11111111-1111-4111-8111-111111111111", email: "v@j.test" },
  org: { orgId: ORG, role: "viewer" as const, name: "Org" },
};

type Linha = { cidade: string | null; uf: string | null; carteira_status: string | null };

type Registro = {
  tabela: string;
  eq: Array<[string, unknown]>;
  is: Array<[string, unknown]>;
  in: Array<[string, unknown]>;
  or: string[];
  contains: Array<[string, unknown]>;
  lt: Array<[string, unknown]>;
  gte: Array<[string, unknown]>;
  range: Array<[number, number]>;
};

function duble(cfg: { linhas?: Linha[]; erro?: { message: string } | null } = {}) {
  const consultas: Registro[] = [];
  const client = {
    from(tabela: string) {
      const r: Registro = {
        tabela,
        eq: [],
        is: [],
        in: [],
        or: [],
        contains: [],
        lt: [],
        gte: [],
        range: [],
      };
      consultas.push(r);
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => {
          r.eq.push([c, v]);
          return b;
        },
        is: (c: string, v: unknown) => {
          r.is.push([c, v]);
          return b;
        },
        in: (c: string, v: unknown) => {
          r.in.push([c, v]);
          return b;
        },
        or: (expr: string) => {
          r.or.push(expr);
          return b;
        },
        contains: (c: string, v: unknown) => {
          r.contains.push([c, v]);
          return b;
        },
        lt: (c: string, v: unknown) => {
          r.lt.push([c, v]);
          return b;
        },
        gte: (c: string, v: unknown) => {
          r.gte.push([c, v]);
          return b;
        },
        order: () => b,
        range: async (de: number, ate: number) => {
          r.range.push([de, ate]);
          return {
            data: (cfg.linhas ?? []).slice(de, ate + 1),
            error: cfg.erro ?? null,
          };
        },
      };
      return b;
    },
  };
  return { client: client as never, consultas };
}

function req(querystring = ""): NextRequest {
  return new NextRequest(`http://localhost/api/v1/contacts/carteira/resumo${querystring}`);
}

async function chamar(url = "") {
  const { GET } = await import("@/app/api/v1/contacts/carteira/resumo/route");
  const res = await GET(req(url));
  return { res, corpo: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.mocked(requireRole).mockReset();
  vi.mocked(requireRole).mockResolvedValue(authzOk as never);
  vi.mocked(createClient).mockReset();
});

describe("GET /contacts/carteira/resumo", () => {
  it("agrupa por cidade/UF do IBGE, separa Irati/PR de Irati/SC e inclui 'Sem cidade/UF'", async () => {
    const { client, consultas } = duble({
      linhas: [
        { cidade: "Irati", uf: "PR", carteira_status: "contatado" },
        { cidade: "IRATI", uf: "PR", carteira_status: "nao_contatado" },
        { cidade: "Irati", uf: "SC", carteira_status: "pedir_retorno" },
        { cidade: "Mafra", uf: null, carteira_status: "contatado" },
        { cidade: "Canoinhas", uf: "SC", carteira_status: null },
      ],
      erro: null,
    });
    vi.mocked(createClient).mockResolvedValue(client);

    const { res, corpo } = await chamar();

    expect(res.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith("viewer", expect.objectContaining({ resource: "contacts" }));
    const data = corpo.data as { grupos: Array<Record<string, unknown>> };
    expect(data.grupos.map((g) => g.rotulo)).toEqual([
      "Canoinhas/SC",
      "Irati/PR",
      "Irati/SC",
      "Sem cidade/UF",
    ]);
    expect(data.grupos.find((g) => g.rotulo === "Irati/PR")).toEqual({
      cidade: "Irati",
      uf: "PR",
      rotulo: "Irati/PR",
      total: 2,
      por_status: { nao_contatado: 1, contatado: 1, pedir_retorno: 0 },
    });
    expect(data.grupos.find((g) => g.rotulo === "Irati/SC")).toMatchObject({
      total: 1,
      por_status: { nao_contatado: 0, contatado: 0, pedir_retorno: 1 },
    });
    expect(data.grupos.find((g) => g.rotulo === "Sem cidade/UF")).toEqual({
      cidade: "",
      uf: "",
      rotulo: "Sem cidade/UF",
      total: 1,
      por_status: { nao_contatado: 0, contatado: 1, pedir_retorno: 0 },
    });
    expect(corpo.meta).toMatchObject({ total_contatos: 5, truncado: false });

    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.eq).toContainEqual(["organization_id", ORG]);
    expect(q?.eq).toContainEqual(["is_anonymized", false]);
    expect(q?.is).toContainEqual(["is_merged_into", null]);
  });

  it("aplica os mesmos filtros da lista: variantes de cidade + UF, status e próxima ação vencida", async () => {
    const { client, consultas } = duble({ linhas: [] });
    vi.mocked(createClient).mockResolvedValue(client);

    const { res } = await chamar(
      "?cidade=Irati&cidade=IRATI&uf=PR&carteira_status=contatado&proxima_acao=atrasada",
    );

    expect(res.status).toBe(200);
    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.eq).toContainEqual(["organization_id", ORG]);
    expect(q?.in).toEqual([["cidade", ["Irati", "IRATI"]]]);
    expect(q?.eq).toContainEqual(["uf", "PR"]);
    expect(q?.eq).toContainEqual(["carteira_status", "contatado"]);
    expect(q?.lt).toHaveLength(1);
    expect(q?.lt[0]?.[0]).toBe("proxima_acao_em");
    expect(Number.isNaN(Date.parse(String(q?.lt[0]?.[1])))).toBe(false);
  });

  it("sem_cidade=1 e proxima_acao=sem chegam à consulta do resumo", async () => {
    const { client, consultas } = duble({ linhas: [] });
    vi.mocked(createClient).mockResolvedValue(client);

    const { res } = await chamar("?sem_cidade=1&proxima_acao=sem");

    expect(res.status).toBe(200);
    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.or).toContain("cidade.is.null,cidade.eq.,uf.is.null,uf.eq.");
    expect(q?.is).toContainEqual(["proxima_acao_em", null]);
    expect(q?.eq).toContainEqual(["organization_id", ORG]);
  });

  it("pagina a leitura além do teto de 1.000 linhas do PostgREST", async () => {
    const linhas: Linha[] = Array.from({ length: 1_001 }, () => ({
      cidade: "Canoinhas",
      uf: "SC",
      carteira_status: "nao_contatado",
    }));
    const { client, consultas } = duble({ linhas });
    vi.mocked(createClient).mockResolvedValue(client);

    const { res, corpo } = await chamar();

    expect(res.status).toBe(200);
    expect(consultas.filter((c) => c.tabela === "contacts")).toHaveLength(2);
    expect(consultas[0]?.range).toEqual([[0, 999]]);
    expect(consultas[1]?.range).toEqual([[1000, 1999]]);
    const data = corpo.data as { grupos: Array<{ rotulo: string; total: number }> };
    expect(data.grupos).toEqual([
      expect.objectContaining({ rotulo: "Canoinhas/SC", total: 1_001 }),
    ]);
    // Cada página repete o mesmo escopo — não só a primeira.
    for (const q of consultas) {
      expect(q.eq).toContainEqual(["organization_id", ORG]);
      expect(q.eq).toContainEqual(["is_anonymized", false]);
      expect(q.is).toContainEqual(["is_merged_into", null]);
    }
  });

  it("query inválida é 422 e nem toca o banco", async () => {
    const { res, corpo } = await chamar("?carteira_status=invalido");

    expect(res.status).toBe(422);
    expect((corpo.error as { code: string }).code).toBe("validation_failed");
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

    const { res } = await chamar();

    expect(res.status).toBe(401);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("erro do banco é 500 — nunca devolve resumo vazio como se não houvesse cliente", async () => {
    const { client } = duble({ erro: { message: "timeout" } });
    vi.mocked(createClient).mockResolvedValue(client);

    const { res, corpo } = await chamar();

    expect(res.status).toBe(500);
    expect((corpo.error as { code: string }).code).toBe("internal_error");
  });
});
