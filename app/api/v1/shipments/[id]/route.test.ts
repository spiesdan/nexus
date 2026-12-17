/**
 * DELETE /api/v1/shipments/[id] — excluir a carga devolve os pedidos à fila.
 *
 * O defeito: criar a carga leva os pedidos para `expedido` e nada os trazia de
 * volta. Excluir a carga deixava os pedidos invisíveis nas duas telas (fora da
 * carga, fora da fila de embarque, que só lê `aprovado`/`faturado`), com um
 * cookie de sucesso na tela. O que este teste prende é a DEVOLUÇÃO.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";

type Registro = { data?: unknown; error?: unknown };
type Chamada = { tabela: string; op: string; metodo?: string; args: unknown[] };

let chamadas: Chamada[] = [];

/** Builder falso: a resposta depende da TABELA e da OPERAÇÃO da cadeia. */
function fake(porTabela: Record<string, (op: string) => Registro>) {
  chamadas = [];
  return vi.fn((tabela: string) => {
    let op = "select";
    const q: Record<string, unknown> = {};
    const empilha = (..._args: unknown[]) => q;
    const registra = (nome: string) => {
      q[nome] = (...args: unknown[]) => {
        chamadas.push({ tabela, op, metodo: nome, args });
        return empilha(...args);
      };
    };
    for (const nome of ["select", "eq", "in", "order", "limit"]) registra(nome);
    q.update = (v: unknown) => {
      op = "update";
      chamadas.push({ tabela, op, metodo: "update", args: [v] });
      return q;
    };
    q.delete = () => {
      op = "delete";
      chamadas.push({ tabela, op, metodo: "delete", args: [] });
      return q;
    };
    q.single = () => Promise.resolve(porTabela[tabela]?.("select") ?? { data: null, error: null });
    q.then = (ok: unknown, err: unknown) =>
      Promise.resolve(porTabela[tabela]?.(op) ?? { data: null, error: null }).then(
        ok as never,
        err as never,
      );
    return q;
  });
}

type ItemDaCarga = {
  id: string;
  order_id: string;
  sequencia: number;
  status: string;
  separado_em: string | null;
  status_comercial_ao_embarcar?: string | null;
  destination_id?: string | null;
};

const ITEM_PADRAO: ItemDaCarga = {
  id: "i1",
  order_id: "o1",
  sequencia: 1,
  status: "na_carga",
  separado_em: null,
  status_comercial_ao_embarcar: "aprovado",
};

function tabelas(
  statusDaCarga = "montando",
  erroAoExcluir: unknown = null,
  itens: ItemDaCarga[] = [ITEM_PADRAO],
  equipe: { placa: string | null; motorista_nome: string | null } = {
    placa: "ABC1D23",
    motorista_nome: "João",
  },
  extras: Record<string, (op: string) => Registro> = {},
) {
  return {
    ...extras,
    shipments: (op: string) =>
      op === "delete"
        ? { data: null, error: erroAoExcluir }
        : { data: { id: "s1", status: statusDaCarga, ...equipe }, error: null },
    shipment_orders: () => ({ data: itens, error: null }),
    commercial_orders: (op: string) =>
      op === "update"
        ? { data: [{ id: "o1" }], error: null }
        : {
            data: [
              {
                id: "o1",
                numero: 1,
                cliente_nome: "Cliente",
                endereco_entrega: null,
                total_cents: 0,
                status: "expedido",
              },
            ],
            error: null,
          },
    shipment_proofs: () => ({ data: [], error: null }),
    financial_receivables: () => ({ data: [], error: null }),
  };
}

function excluir(id: string): Promise<Response> {
  return import("./route").then(({ DELETE }) =>
    DELETE(new NextRequest(`http://localhost/api/v1/shipments/${id}`, { method: "DELETE" }), {
      params: Promise.resolve({ id }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG_ID },
  } as never);
  vi.mocked(createClient).mockResolvedValue({ from: fake(tabelas()) } as never);
});

describe("DELETE /api/v1/shipments/[id]", () => {
  it("devolve os pedidos que a carga levou para `expedido`", async () => {
    const res = await excluir("s1");
    expect(res.status).toBe(200);

    const corpo = (await res.json()) as { data: { pedidos_devolvidos: number } };
    expect(corpo.data.pedidos_devolvidos).toBe(1);

    const daDevolucao = chamadas
      .filter((c) => c.tabela === "commercial_orders" && c.op === "update")
      .map((c) => c.args);

    expect(daDevolucao).toContainEqual([{ status: "aprovado" }]);
    // Só `expedido` regride: um pedido que já seguiu para `entregue` não volta.
    expect(daDevolucao).toContainEqual(["status", "expedido"]);
    expect(daDevolucao).toContainEqual(["organization_id", ORG_ID]);
    expect(daDevolucao).toContainEqual(["id", ["o1"]]);
  });

  it("restaura o status de cada pedido — faturado não volta como aprovado", async () => {
    // 0362: a carga pode misturar status comerciais. O `aprovado` fixo apagava
    // a diferença; NULL (carga legada) cai no fallback.
    vi.mocked(createClient).mockResolvedValue({
      from: fake(
        tabelas("montando", null, [
          {
            id: "iF",
            order_id: "oF",
            sequencia: 1,
            status: "na_carga",
            separado_em: null,
            status_comercial_ao_embarcar: "faturado",
          },
          {
            id: "iA",
            order_id: "oA",
            sequencia: 2,
            status: "na_carga",
            separado_em: null,
            status_comercial_ao_embarcar: "aprovado",
          },
          {
            id: "iL",
            order_id: "oL",
            sequencia: 3,
            status: "na_carga",
            separado_em: null,
            status_comercial_ao_embarcar: null,
          },
        ]),
      ),
    } as never);

    const res = await excluir("s1");
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { pedidos_devolvidos: number } };
    // Um lote por status distinto (faturado; aprovado+NULL) — o fake devolve
    // uma linha por update.
    expect(corpo.data.pedidos_devolvidos).toBe(2);

    const daDevolucao = chamadas
      .filter((c) => c.tabela === "commercial_orders" && c.op === "update")
      .map((c) => c.args);

    expect(daDevolucao).toContainEqual([{ status: "faturado" }]);
    expect(daDevolucao).toContainEqual([{ status: "aprovado" }]);
    expect(daDevolucao).toContainEqual(["id", ["oF"]]);
    expect(daDevolucao).toContainEqual(["id", ["oA", "oL"]]);
    // Só `expedido` regride: entregue (ou reembarcado) não é desfeito.
    expect(daDevolucao).toContainEqual(["status", "expedido"]);
  });

  it("não exclui carga encerrada — e não mexe em pedido nenhum", async () => {
    vi.mocked(createClient).mockResolvedValue({
      from: fake(tabelas("concluida")),
    } as never);

    const res = await excluir("s1");
    expect(res.status).toBe(422);
    expect(chamadas.some((c) => c.op === "delete")).toBe(false);
    expect(chamadas.some((c) => c.op === "update")).toBe(false);
  });

  it("não devolve pedido quando a exclusão da carga falhou", async () => {
    vi.mocked(createClient).mockResolvedValue({
      from: fake(tabelas("montando", { message: "boom" })),
    } as never);

    const res = await excluir("s1");
    expect(res.status).toBe(500);
    expect(chamadas.some((c) => c.tabela === "commercial_orders" && c.op === "update")).toBe(false);
  });
});

/**
 * PATCH — a rota em andamento não regride.
 *
 * A carga já saiu, os clientes foram avisados e os pedidos viraram `em_rota`.
 * Aceitar `em_rota → montando` deixava o banco dizendo "montando" com o
 * caminhão na rua; cancelar uma rota em andamento é decisão de gerente, não do
 * mesmo `agent` que a iniciou.
 */
function patch(id: string, corpo: unknown): Promise<Response> {
  return import("./route").then(({ PATCH }) =>
    PATCH(
      new NextRequest(`http://localhost/api/v1/shipments/${id}`, {
        method: "PATCH",
        body: JSON.stringify(corpo),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id }) },
    ),
  );
}

describe("PATCH /api/v1/shipments/[id] — transição de status", () => {
  it("em_rota NÃO volta para montando", async () => {
    vi.mocked(createClient).mockResolvedValue({ from: fake(tabelas("em_rota")) } as never);
    const res = await patch("s1", { status: "montando" });
    expect(res.status).toBe(422);
  });

  it("agent NÃO cancela rota em andamento", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1" },
      org: { orgId: ORG_ID, role: "agent" },
    } as never);
    vi.mocked(createClient).mockResolvedValue({ from: fake(tabelas("em_rota")) } as never);
    const res = await patch("s1", { status: "cancelada" });
    expect(res.status).toBe(403);
  });

  it("montando→em_rota sem motorista → 422 nomeando só o motorista", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1" },
      org: { orgId: ORG_ID, role: "agent" },
    } as never);
    vi.mocked(createClient).mockResolvedValue({
      from: fake(tabelas("montando", null, [ITEM_PADRAO], { placa: "ABC1D23", motorista_nome: "" })),
    } as never);

    const res = await patch("s1", { status: "em_rota" });
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as {
      error: { message: string; details: { campos: string[] } };
    };
    expect(corpo.error.message).toContain("motorista");
    expect(corpo.error.message).not.toContain("placa");
    expect(corpo.error.details.campos).toEqual(["motorista_nome"]);
  });

  it("montando→em_rota com placa vazia e motorista preenchido → 200", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1" },
      org: { orgId: ORG_ID, role: "agent" },
    } as never);
    vi.mocked(createClient).mockResolvedValue({
      from: fake(
        tabelas("montando", null, [{ ...ITEM_PADRAO, separado_em: "2026-12-01T10:00:00Z" }], {
          placa: null,
          motorista_nome: "João",
        }),
      ),
    } as never);

    const res = await patch("s1", { status: "em_rota" });
    expect(res.status).toBe(200);
  });

  it("montando→em_rota bloqueia destino sem checagem Google aprovada", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1" },
      org: { orgId: ORG_ID, role: "agent" },
    } as never);
    const item = {
      ...ITEM_PADRAO,
      separado_em: "2026-12-01T10:00:00Z",
      destination_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    };
    vi.mocked(createClient).mockResolvedValue({
      from: fake(
        tabelas("montando", null, [item], { placa: null, motorista_nome: "João" }, {
          shipment_destination_google_checks: () => ({ data: [], error: null }),
        }),
      ),
    } as never);

    const res = await patch("s1", { status: "em_rota" });
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as {
      error: { message: string; details: { google_checks: { bloqueios: unknown[] } } };
    };
    expect(corpo.error.message).toContain("Google Maps");
    expect(corpo.error.details.google_checks.bloqueios).toHaveLength(1);
    expect(
      chamadas.some((c) => c.tabela === "shipments" && c.op === "update"),
    ).toBe(false);
  });

  it("montando→em_rota com destino confirmado no Google libera", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1" },
      org: { orgId: ORG_ID, role: "agent" },
    } as never);
    const item = {
      ...ITEM_PADRAO,
      separado_em: "2026-12-01T10:00:00Z",
      destination_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    };
    vi.mocked(createClient).mockResolvedValue({
      from: fake(
        tabelas("montando", null, [item], { placa: null, motorista_nome: "João" }, {
          shipment_destination_google_checks: () => ({
            data: [
              {
                destination_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                status: "confirmado",
                justificativa_excecao: null,
                empresa_consultada: "Empresa X",
                endereco_consultado: "Rua A, 10",
                resultado_nome: "Empresa X Ltda",
                latitude_google: -26.1,
                longitude_google: -50.3,
                fonte: "Google Maps (navegador)",
                url_ref: "https://www.google.com/maps/place/empresa-x",
                evidencia_path: "Shared/nexus-expedicao/check-google/88/empresa-x.png",
                evidencia_sha256: "a".repeat(64),
                checked_at: "2026-12-17T17:00:00.000Z",
                checked_by: "operador",
              },
            ],
            error: null,
          }),
        }),
      ),
    } as never);

    const res = await patch("s1", { status: "em_rota" });
    expect(res.status).toBe(200);
  });

  it("montando→em_rota bloqueia destino confirmado SEM evidência (linha mínima do banco)", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1" },
      org: { orgId: ORG_ID, role: "agent" },
    } as never);
    const item = {
      ...ITEM_PADRAO,
      separado_em: "2026-12-01T10:00:00Z",
      destination_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    };
    vi.mocked(createClient).mockResolvedValue({
      from: fake(
        tabelas("montando", null, [item], { placa: null, motorista_nome: "João" }, {
          shipment_destination_google_checks: () => ({
            data: [
              {
                destination_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                status: "confirmado",
                justificativa_excecao: null,
              },
            ],
            error: null,
          }),
        }),
      ),
    } as never);

    const res = await patch("s1", { status: "em_rota" });
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as {
      error: { details: { google_checks: { bloqueios: { motivo: string }[] } } };
    };
    expect(corpo.error.details.google_checks.bloqueios[0]?.motivo).toBe("sem_evidencia");
    expect(
      chamadas.some((c) => c.tabela === "shipments" && c.op === "update"),
    ).toBe(false);
  });

  it("manager cancela rota em andamento", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1" },
      org: { orgId: ORG_ID, role: "manager" },
    } as never);
    vi.mocked(createClient).mockResolvedValue({ from: fake(tabelas("em_rota")) } as never);
    const res = await patch("s1", { status: "cancelada" });
    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/v1/shipments/[id] — carga concluída", () => {
  function editar(corpo: Record<string, unknown>): Promise<Response> {
    return import("./route").then(({ PATCH }) =>
      PATCH(
        new NextRequest("http://localhost/api/v1/shipments/s1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(corpo),
        }),
        { params: Promise.resolve({ id: "s1" }) },
      ),
    );
  }

  function papel(role: string) {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1", is_platform_admin: false },
      org: { orgId: ORG_ID, role },
    } as never);
    vi.mocked(createClient).mockResolvedValue({ from: fake(tabelas("concluida")) } as never);
  }

  it("manager corrige motorista/veículo/placa e a auditoria guarda o quê", async () => {
    papel("manager");
    const res = await editar({
      motorista_nome: "Edith Carreiro",
      placa: "XYZ9K88",
      veiculo_tipo: "Van",
    });
    expect(res.status).toBe(200);

    // O fake registra `.eq()` com `op` ainda "update"; o valor do UPDATE é o
    // argumento objeto.
    const atualizacoes = chamadas
      .filter((c) => c.tabela === "shipments" && c.op === "update" && typeof c.args[0] === "object")
      .map((c) => c.args[0]);
    expect(atualizacoes).toContainEqual({
      motorista_nome: "Edith Carreiro",
      placa: "XYZ9K88",
      veiculo_tipo: "Van",
    });

    const { audit } = await import("@/lib/audit");
    const registro = vi.mocked(audit).mock.calls.at(-1)?.[0] as {
      action: string;
      resourceId: string;
      metadata: { campos: string[]; alteracoes: Record<string, unknown> };
    };
    expect(registro.action).toBe("shipment.updated");
    expect(registro.resourceId).toBe("s1");
    expect([...registro.metadata.campos].sort()).toEqual(
      ["placa", "veiculo_tipo", "motorista_nome"].sort(),
    );
    expect(registro.metadata.alteracoes).toEqual({
      motorista_nome: { de: "João", para: "Edith Carreiro" },
      placa: { de: "ABC1D23", para: "XYZ9K88" },
      // O fake não traz `veiculo_tipo` na carga anterior → null.
      veiculo_tipo: { de: null, para: "Van" },
    });
  });

  it("carga concluída com placa null audita sem quebrar", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1", is_platform_admin: false },
      org: { orgId: ORG_ID, role: "manager" },
    } as never);
    vi.mocked(createClient).mockResolvedValue({
      from: fake(
        tabelas("concluida", null, [ITEM_PADRAO], { placa: null, motorista_nome: "João" }),
      ),
    } as never);

    const res = await editar({ motorista_nome: "Edith", placa: null });
    expect(res.status).toBe(200);

    const { audit } = await import("@/lib/audit");
    const registro = vi.mocked(audit).mock.calls.at(-1)?.[0] as unknown as {
      metadata: { alteracoes: Record<string, unknown> };
    };
    expect(registro.metadata.alteracoes).toEqual({
      motorista_nome: { de: "João", para: "Edith" },
      placa: { de: null, para: null },
    });
  });

  it("não-manager recebe 403 e nada é gravado", async () => {
    papel("agent");
    const res = await editar({ motorista_nome: "Edith" });
    expect(res.status).toBe(403);
    expect(
      chamadas.some(
        (c) => c.tabela === "shipments" && c.op === "update" && typeof c.args[0] === "object",
      ),
    ).toBe(false);
  });

  it("status e demais campos são recusados na carga concluída", async () => {
    papel("manager");
    const res = await editar({ motorista_nome: "Edith", status: "montando" });
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { details?: { campos?: string[] } } };
    expect(corpo.error.details?.campos).toEqual(["status"]);
    expect(
      chamadas.some(
        (c) => c.tabela === "shipments" && c.op === "update" && typeof c.args[0] === "object",
      ),
    ).toBe(false);
  });
});

describe("GET /api/v1/shipments/[id] — sem N+1", () => {
  it("20 pedidos na carga fazem UMA consulta por tabela, não uma por pedido", async () => {
    const itens = Array.from({ length: 20 }, (_, i) => ({
      ...ITEM_PADRAO,
      id: `i${i}`,
      order_id: `o${i}`,
      sequencia: i + 1,
      status: "entregue",
    }));
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u1", is_platform_admin: false },
      org: { orgId: ORG_ID, role: "agent" },
    } as never);
    vi.mocked(createClient).mockResolvedValue({
      from: fake(tabelas("em_rota", null, itens)),
    } as never);

    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v1/shipments/s1"), {
      params: Promise.resolve({ id: "s1" }),
    });
    expect(res.status).toBe(200);

    // Conta QUERIES (o `.select` de cada cadeia), não cada `.eq`.
    const contar = (tabela: string) =>
      chamadas.filter((c) => c.tabela === tabela && c.metodo === "select").length;
    // Uma carga, uma lista de itens, uma busca de pedidos, no máximo duas de
    // contatos (por id e por documento), uma de provas e uma de recebíveis.
    expect(contar("commercial_orders")).toBe(1);
    expect(contar("shipment_proofs")).toBe(1);
    expect(contar("financial_receivables")).toBe(1);
    expect(contar("contacts")).toBeLessThanOrEqual(2);
  });
});
