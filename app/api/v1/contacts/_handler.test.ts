/**
 * Dois defeitos medidos na auditoria 5.3, no coração do cadastro de contatos:
 *
 * 1. **Duplicata manual virava 500.** Os índices únicos parciais da organização
 *    (telefone, e-mail, CPF) recusavam o INSERT com `23505`, e o handler
 *    traduzia tudo para `internal_error`. Quem digitou um telefone que já
 *    existia lia "erro interno" — e tentava de novo.
 * 2. **A lista mostrava mesclados e anonimizados.** Mesclado é ponteiro para a
 *    pessoa canônica; anonimizado é o que a LGPD mandou apagar. Os dois
 *    apareciam como contatos normais, duplicando gente e oferecendo ficha morta.
 *
 * O stub grava as cláusulas emitidas: o que se prova aqui é o SQL que a rota
 * MANDA, não o resultado que o Postgres devolveria.
 */
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";

import { createContactHandler, listContactsHandler, patchContactHandler } from "./_handler";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: () => false }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ctx = {
  organization_id: ORG,
  actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" } as const,
  requestId: "req-teste",
};

type Registro = {
  tabela: string;
  eq: Array<[string, unknown]>;
  is: Array<[string, unknown]>;
  ilike: Array<[string, unknown]>;
  in: Array<[string, unknown]>;
  /** Expressões de `or(...)`, como o filtro de revisão de UF. */
  or: string[];
  insert: Record<string, unknown> | null;
};

function stub(
  opts: {
    erro?: { code: string; message: string };
    linhas?: unknown[];
    /** Erro devolvido pelo UPDATE (depois do SELECT do existente). */
    erroPatch?: { code: string; message: string };
  } = {},
) {
  const consultas: Registro[] = [];
  const criar = (tabela: string) => {
    const r: Registro = { tabela, eq: [], is: [], ilike: [], in: [], or: [], insert: null };
    consultas.push(r);
    let atualizou = false;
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
      ilike: (c: string, v: unknown) => {
        r.ilike.push([c, v]);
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
      order: () => b,
      limit: () => b,
      insert: (linha: Record<string, unknown>) => {
        r.insert = linha;
        return b;
      },
      update: () => {
        atualizou = true;
        return b;
      },
      single: async () => ({ data: opts.erro ? null : (opts.linhas?.[0] ?? null), error: opts.erro ?? null }),
      // O SELECT do existente não erra; o UPDATE (que também termina em
      // maybeSingle nesta rota) pode.
      maybeSingle: async () => ({
        data: opts.linhas?.[0] ?? null,
        error: atualizou ? (opts.erroPatch ?? null) : null,
      }),
      then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
        resolve({ data: opts.linhas ?? [], error: null }),
    };
    return b;
  };
  return { consultas, client: { from: criar } };
}

describe("createContactHandler", () => {
  it("duplicata (23505) responde 409 com código próprio, não 500", async () => {
    const { client } = stub({ erro: { code: "23505", message: "duplicate key value" } });

    await expect(
      createContactHandler(client as never, ctx, {
        name: "Maria",
        phone_number: "+5541999998888",
        source: "manual",
      } as never),
    ).rejects.toMatchObject({ status: 409, code: "contato_duplicado" });
  });

  it("erro que não é duplicata continua 500", async () => {
    const { client } = stub({ erro: { code: "XX000", message: "boom" } });

    const erro = await createContactHandler(client as never, ctx, {
      name: "Maria",
      source: "manual",
    } as never).catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ApiError);
    expect((erro as ApiError).status).toBe(500);
  });
});

describe("listContactsHandler", () => {
  it("esconde mesclados e anonimizados na consulta, não no filtro da tela", async () => {
    const { consultas, client } = stub();
    await listContactsHandler(client as never, ctx, {});

    const lista = consultas.find((c) => c.tabela === "contacts");
    expect(lista).toBeDefined();
    expect(lista!.is).toContainEqual(["is_merged_into", null]);
    expect(lista!.eq).toContainEqual(["is_anonymized", false]);
  });
});


describe("listContactsHandler — filtro por cidade", () => {
  it("filtra pelas VARIANTES canônicas com IN e organização explícita", async () => {
    // O seletor manda todas as grafias da cidade canônica: `IN` é o que casa
    // CANOINHAS/Canoinhas/canoinhas (e UNIAO DA VITORIA/União da Vitória) sem
    // migration e sem `unaccent`.
    const { client, consultas } = stub({ linhas: [] });
    const variantes = ["CANOINHAS", "Canoinhas", "canoinhas"];

    await listContactsHandler(client as never, ctx, { cidade: variantes } as never);

    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.eq).toContainEqual(["organization_id", ORG]);
    expect(q?.in).toEqual([["cidade", variantes]]);
  });

  it("string única continua aceita como lista de um (contrato antigo)", async () => {
    const { client, consultas } = stub({ linhas: [] });

    await listContactsHandler(client as never, ctx, { cidade: "  Mafra  " } as never);

    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.in).toEqual([["cidade", ["Mafra"]]]);
  });

  it("sem cidade, nenhum filtro de cidade é emitido", async () => {
    const { client, consultas } = stub({ linhas: [] });
    await listContactsHandler(client as never, ctx, {} as never);
    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.in).toEqual([]);
    expect(q?.ilike).toEqual([]);
  });

  it("revisão de UF abre só os contatos divergentes, incluindo os sem UF", async () => {
    // Link da linha divergente do widget: não é `?uf=` (que mostraria os já
    // corrigidos), é "tudo que não é a UF resolvida".
    const { client, consultas } = stub({ linhas: [] });

    await listContactsHandler(client as never, ctx, {
      cidade: ["IMBITUVA", "Imbituva"],
      uf_divergente_de: "PR",
    } as never);

    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.in).toEqual([["cidade", ["IMBITUVA", "Imbituva"]]]);
    expect(q?.or).toEqual(["uf.is.null,uf.neq.PR"]);
    // O `uf=` genérico NÃO entra junto: senão a lista voltaria vazia.
    expect(q?.eq ?? []).not.toContainEqual(["uf", "PR"]);
  });

  it("sem o parâmetro, nenhum filtro de revisão é emitido", async () => {
    const { client, consultas } = stub({ linhas: [] });
    await listContactsHandler(client as never, ctx, { uf: "PR" } as never);
    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.or).toEqual([]);
    expect(q?.eq).toContainEqual(["uf", "PR"]);
  });
});


describe("listContactsHandler — busca por CNPJ", () => {
  const CNPJ = "12345678000195";

  async function filtro(termo: string): Promise<{ expr: string; consultas: Registro[] }> {
    const { client, consultas } = stub({ linhas: [] });
    await listContactsHandler(client as never, ctx, { search: termo } as never);
    const q = consultas.find((c) => c.tabela === "contacts");
    return { expr: q?.or[0] ?? "", consultas };
  }

  it.each([
    ["formatado", "12.345.678/0001-95"],
    ["somente dígitos", CNPJ],
  ])("CNPJ %s busca em cnpj e em source_metadata.mercos, sem perder org/LGPD", async (_nome, termo) => {
    const { client, consultas } = stub({ linhas: [] });
    await listContactsHandler(client as never, ctx, { search: termo } as never);
    const q = consultas.find((c) => c.tabela === "contacts");
    expect(q?.eq).toContainEqual(["organization_id", ORG]);
    expect(q?.is).toContainEqual(["is_merged_into", null]);
    expect(q?.eq).toContainEqual(["is_anonymized", false]);
    expect(q?.or[0]).toContain(`cnpj.ilike.%${CNPJ}%`);
    expect(q?.or[0]).toContain(`source_metadata->mercos->>documento.ilike.%${CNPJ}%`);
  });

  it("parcial de 8 a 13 dígitos busca só em cnpj, sem o ramo de metadata", async () => {
    const { expr } = await filtro("12345678");
    expect(expr).toContain("cnpj.ilike.%12345678%");
    expect(expr).not.toContain("source_metadata->mercos->>documento");
  });

  it("11 dígitos continuam só com CPF/telefone, sem ramo de CNPJ", async () => {
    const { expr } = await filtro("123.456.789-01");
    expect(expr).not.toContain("cnpj.ilike");
    expect(expr).not.toContain("source_metadata->mercos->>documento");
    expect(expr).toContain("cpf_hash.eq.");
    expect(expr).toContain("phone_number.ilike.");
  });

  it.each([
    ["menos de 8", "1234567"],
    ["mais de 14", "123456789012345"],
  ])("fora da faixa 8–14 (%s) não busca por CNPJ", async (_nome, termo) => {
    const { expr } = await filtro(termo);
    expect(expr).not.toContain("cnpj.ilike");
    expect(expr).not.toContain("source_metadata->mercos->>documento");
  });

  it("mantém a sanitização de delimitadores do .or() junto do CNPJ", async () => {
    const { expr } = await filtro("12.345.678/0001-95,uf.eq.SC");
    expect(expr).not.toContain(",uf.eq.SC");
    expect(expr).toContain(`cnpj.ilike.%${CNPJ}%`);
  });

  it("o builder do Supabase envia o caminho JSON no parâmetro or", async () => {
    const urls: string[] = [];
    const fetchEspiao = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
      );
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createClient("http://127.0.0.1:54321", "chave-de-teste", {
      global: { fetch: fetchEspiao },
    });

    await listContactsHandler(client as never, ctx, { search: "12.345.678/0001-95" } as never);

    const url = new URL(urls[0]!);
    const or = url.searchParams.get("or") ?? "";
    expect(or).toContain(`cnpj.ilike.%${CNPJ}%`);
    expect(or).toContain(`source_metadata->mercos->>documento.ilike.%${CNPJ}%`);
  });
});

describe("patchContactHandler — conflito de dado único", () => {
  const EXISTENTE = {
    id: "44444444-4444-4444-8444-444444444444",
    organization_id: ORG,
    is_anonymized: false,
    tags: [],
    consent: {},
    email: null,
    phone_number: null,
    name: "Maria",
    display_name: "Maria",
  };

  it("CNPJ já usado por outro contato é 409 contato_duplicado, não 500", async () => {
    // O PATCH esbarra no mesmo índice único parcial do POST (`contacts_org_cnpj_key`).
    // Antes virava `internal_error` — quem editava lia que o sistema quebrou, e
    // não que o documento pertence a outro contato.
    const { client } = stub({
      linhas: [EXISTENTE],
      erroPatch: { code: "23505", message: "duplicate key value violates unique constraint" },
    });

    await expect(
      patchContactHandler(client as never, ctx, EXISTENTE.id, {
        cnpj: "11222333000181",
      } as never),
    ).rejects.toMatchObject({ status: 409, code: "contato_duplicado" });
  });

  it("erro que não é conflito continua 500", async () => {
    const { client } = stub({
      linhas: [EXISTENTE],
      erroPatch: { code: "XX000", message: "lock timeout" },
    });

    await expect(
      patchContactHandler(client as never, ctx, EXISTENTE.id, { bairro: "Centro" } as never),
    ).rejects.toMatchObject({ status: 500, code: "internal_error" });
  });
});
