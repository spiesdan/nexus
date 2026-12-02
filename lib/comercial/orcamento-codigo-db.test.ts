/**
 * Reuso/expiração/colisão do código do orçamento (sem banco real).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { codigoDoOrcamento, hashDoCodigo } from "./orcamento-codigo";
import { garantirCodigoDoOrcamento, resolverSegmentoDoOrcamento } from "./orcamento-codigo-db";

const PEPPER = "y".repeat(44);
const ORG = "22222222-2222-4222-8222-222222222222";
const PEDIDO = "33333333-3333-4333-8333-333333333333";
const AGORA = Date.UTC(2026, 11, 2, 12, 0, 0);

interface Linha {
  organization_id: string;
  order_id: string;
  codigo_hash: string;
  semente: string;
  expires_at: string;
  revoked_at: string | null;
}

let linhas: Linha[];
let erroNoInsert: { code: string } | null;

function adminFalso() {
  let condicoes: Record<string, unknown> = {};
  let operacao = "select";
  let update: Record<string, unknown> | null = null;
  let ordemDesc = false;

  const filtradas = () =>
    linhas.filter((l) =>
      Object.entries(condicoes).every(([k, v]) => (l as unknown as Record<string, unknown>)[k] === v),
    );

  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = (col: string, v: unknown) => {
    condicoes[col] = v;
    return q;
  };
  q.is = (col: string, v: unknown) => {
    condicoes[col] = v;
    return q;
  };
  q.gt = () => q;
  q.order = () => {
    ordemDesc = true;
    return q;
  };
  q.limit = () => q;
  q.maybeSingle = () => {
    const rows = filtradas();
    return Promise.resolve({ data: rows[0] ?? null, error: null });
  };
  q.update = (v: Record<string, unknown>) => {
    operacao = "update";
    update = v;
    return q;
  };
  q.insert = (v: Linha) => {
    if (erroNoInsert) {
      const e = erroNoInsert;
      erroNoInsert = null;
      return Promise.resolve({ error: e });
    }
    linhas.push(v);
    return Promise.resolve({ error: null });
  };
  q.then = (ok: (v: unknown) => void) => {
    if (operacao === "update" && update) {
      for (const l of filtradas()) Object.assign(l, update);
      return Promise.resolve({ error: null }).then(ok);
    }
    return Promise.resolve({ data: null, error: null }).then(ok);
  };

  return {
    from() {
      condicoes = {};
      operacao = "select";
      update = null;
      ordemDesc = false;
      return q;
    },
  } as never;
}

beforeAll(() => {
  process.env.ORCAMENTO_CODE_PEPPER = PEPPER;
});
afterAll(() => {
  delete process.env.ORCAMENTO_CODE_PEPPER;
});
beforeEach(() => {
  linhas = [];
  erroNoInsert = null;
});

describe("garantirCodigoDoOrcamento", () => {
  it("reusa o código ativo sem inserir de novo", async () => {
    const semente = "a".repeat(32);
    const codigo = codigoDoOrcamento(PEDIDO, semente);
    linhas.push({
      organization_id: ORG,
      order_id: PEDIDO,
      codigo_hash: hashDoCodigo(codigo),
      semente,
      expires_at: new Date(AGORA + 86_400_000).toISOString(),
      revoked_at: null,
    });

    await expect(
      garantirCodigoDoOrcamento(adminFalso(), {
        organizationId: ORG,
        orderId: PEDIDO,
        createdBy: "u1",
        agoraMs: AGORA,
      }),
    ).resolves.toBe(codigo);
    expect(linhas).toHaveLength(1);
  });

  it("expira o antigo e cria a versão seguinte", async () => {
    linhas.push({
      organization_id: ORG,
      order_id: PEDIDO,
      codigo_hash: hashDoCodigo(codigoDoOrcamento(PEDIDO, "a".repeat(32))),
      semente: "a".repeat(32),
      expires_at: new Date(AGORA - 1).toISOString(),
      revoked_at: null,
    });

    const novo = await garantirCodigoDoOrcamento(adminFalso(), {
      organizationId: ORG,
      orderId: PEDIDO,
      createdBy: "u1",
      agoraMs: AGORA,
    });

    expect(novo).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
    expect(novo).not.toBe(codigoDoOrcamento(PEDIDO, "a".repeat(32)));
    expect(linhas[0]?.revoked_at).not.toBeNull();
    expect(linhas[1]?.revoked_at ?? null).toBeNull();
  });

  it("colisão de unique reaproveita o ativo criado pela concorrente", async () => {
    erroNoInsert = { code: "23505" };
    const semente = "c".repeat(32);
    const concorrente = codigoDoOrcamento(PEDIDO, semente);
    // A concorrente já gravou depois da nossa primeira leitura.
    linhas.push({
      organization_id: ORG,
      order_id: PEDIDO,
      codigo_hash: hashDoCodigo(concorrente),
      semente,
      expires_at: new Date(AGORA + 86_400_000).toISOString(),
      revoked_at: null,
    });

    await expect(
      garantirCodigoDoOrcamento(adminFalso(), {
        organizationId: ORG,
        orderId: PEDIDO,
        createdBy: "u1",
        agoraMs: AGORA,
      }),
    ).resolves.toBe(concorrente);
  });
});

describe("resolverSegmentoDoOrcamento", () => {
  it("formato v1 não consulta a tabela de código", async () => {
    process.env.INTERNAL_SECRET = "segredo-de-teste-com-32-bytes-ok";
    const { assinarOrcamento } = await import("./orcamento-link");
    const token = assinarOrcamento({ orderId: PEDIDO, orgId: ORG, agoraMs: AGORA });
    const carga = await resolverSegmentoDoOrcamento(adminFalso(), token, AGORA + 1000);
    expect(carga).toMatchObject({ orderId: PEDIDO, orgId: ORG });
  });

  it("segmento torto é inválido sem consultar nada", async () => {
    await expect(resolverSegmentoDoOrcamento(adminFalso(), "abc", AGORA)).resolves.toBeNull();
  });
});
