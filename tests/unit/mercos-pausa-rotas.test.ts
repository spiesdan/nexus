import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Pausa oficial do Mercos nas portas de entrada: cron e botão manual não
 * enfileiram nada e respondem nomeando o estado, sem tocar no banco.
 */
const SEGREDO = "segredo-cron-de-teste-com-tamanho-suficiente";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: SEGREDO,
    INTERNAL_SECRET: "",
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("não deveria tocar no banco com o Mercos pausado");
  },
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    org: { orgId: "org-1" },
    user: { id: "user-1" },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => {
    throw new Error("não deveria abrir client de sessão com o Mercos pausado");
  },
}));

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

describe("pausa oficial do Mercos nas rotas", () => {
  beforeEach(() => {
    process.env.MERCOS_PAUSADO = "true";
    vi.resetModules();
  });

  afterEach(() => {
    delete process.env.MERCOS_PAUSADO;
  });

  it("cron mercos-import responde pausado e não enfileira", async () => {
    const { GET } = await import("@/app/api/v1/cron/mercos-import/route");
    const req = new NextRequest("https://crm.exemplo.com.br/api/v1/cron/mercos-import", {
      headers: { authorization: `Bearer ${SEGREDO}` },
    });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      pausado: true,
      estado: "pausado_por_decisao_do_dono",
      motivo: "pausado por decisão do dono",
      organizacoes: [],
    });
  });

  it("cron mercos-reconciliacao responde pausado e não enfileira", async () => {
    const { POST } = await import("@/app/api/v1/cron/mercos-reconciliacao/route");
    const req = new NextRequest("https://crm.exemplo.com.br/api/v1/cron/mercos-reconciliacao", {
      method: "POST",
      headers: { authorization: `Bearer ${SEGREDO}` },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      pausado: true,
      estado: "pausado_por_decisao_do_dono",
      organizacoes: [],
    });
  });

  it("botão manual recebe 200 pausado (no-op) sem execução, sem quebrar 'Confirmar carga'", async () => {
    const { POST } = await import("@/app/api/v1/commercial-orders/importar-mercos/route");
    const req = new NextRequest("https://crm.exemplo.com.br/api/v1/commercial-orders/importar-mercos", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({
      pausado: true,
      estado: "pausado_por_decisao_do_dono",
      motivo: "pausado por decisão do dono",
      execucao: null,
      jaEstavaRodando: false,
    });
  });

  it("atualizar do Mercos por pedido também é no-op pausado sem tocar no banco", async () => {
    const { POST } = await import("@/app/api/v1/commercial-orders/[id]/mercos/route");
    const req = new NextRequest("https://crm.exemplo.com.br/api/v1/commercial-orders/ped-1/mercos", {
      method: "POST",
    });
    const res = await POST(req, { params: Promise.resolve({ id: "ped-1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({
      pausado: true,
      estado: "pausado_por_decisao_do_dono",
      execucao: null,
      jaEstavaRodando: false,
    });
  });
});
