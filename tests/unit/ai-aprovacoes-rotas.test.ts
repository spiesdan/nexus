/**
 * B-7 — rotas da fila de aprovação:
 *  - GET /api/v1/ai/approvals?status=pending (contrato mínimo sem args/PII);
 *  - POST /api/v1/ai/approvals/:id/approve (CAS, Zod do zero, executa 1×,
 *    limpa args, audits com campos exigidos);
 *  - POST /api/v1/ai/approvals/:id/reject (nunca executa, limpa args).
 *
 * Cobre: papel < manager 403/401 sem efeito; outra org 404; expirado 409 sem
 * executar; dupla aprovação/concorrência não reexecuta; falha do handler vira
 * failed com erro sanitizado; papel rebaixado entre leitura e execução nega;
 * auditoria sem PII/args originais; resposta nunca devolve args/args_hash.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

type EventoDeAuditoria = {
  action: string;
  metadata: Record<string, unknown>;
  [key: string]: unknown;
};

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  audit: vi.fn(async (_evento: EventoDeAuditoria) => undefined),
  createAdminClient: vi.fn(),
  getToolByName: vi.fn(),
  handler: vi.fn(async (_args: Record<string, unknown>, _ctx: Record<string, unknown>) => ({})),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/mcp/tools", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/mcp/tools")>();
  return { ...real, getToolByName: mocks.getToolByName };
});

import { GET } from "@/app/api/v1/ai/approvals/route";
import { POST as APROVAR } from "@/app/api/v1/ai/approvals/[id]/approve/route";
import { POST as REJEITAR } from "@/app/api/v1/ai/approvals/[id]/reject/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG2 = "99999999-9999-4999-8999-999999999999";
const USER = "22222222-2222-4222-8222-222222222222";
const APROVACAO = "33333333-3333-4333-8333-333333333333";
const AGENTE = "44444444-4444-4444-8444-444444444444";
const RUN = "55555555-5555-4555-8555-555555555555";
const TELEFONE = "(11) 99999-8888";
const LEGENDA_SENTINELA = "Oi Joana Sintética, segue a foto no endereço Rua das Flores, CEP 12345-678";
const OBSERVACAO_SENTINELA = "entregar para Joana Sintética no endereço Rua das Flores, CEP 12345-678";
const CONV1 = "66666666-6666-4666-8666-666666666666";
const CONV2 = "88888888-8888-4888-8888-888888888888";
const TOOL_CRITICA = "crm_send_product_photo";

type Linha = Record<string, unknown>;

interface Estado {
  aprovacoes: Linha[];
  agentes: Linha[];
  updates: Array<{ id?: unknown; payload: Linha; filtros: unknown[][] }>;
  casFalha?: boolean;
}

function linha(over: Partial<Linha> = {}): Linha {
  return {
    id: APROVACAO,
    organization_id: ORG,
    agent_id: AGENTE,
    run_id: RUN,
    job_id: null,
    contact_id: null,
    conversation_id: null,
    tool_name: TOOL_CRITICA,
    args: {
      codigo: "SKU-1",
      telefone: TELEFONE,
      mensagem: "SENHA-SECRETA-123",
      legenda: LEGENDA_SENTINELA,
      observacoes: OBSERVACAO_SENTINELA,
    },
    args_hash: "a".repeat(64),
    status: "pending",
    requested_at: "2026-12-19T10:00:00.000Z",
    expires_at: "2099-12-20T10:00:00.000Z",
    decided_at: null,
    decided_by_user_id: null,
    decision_request_id: null,
    executed_at: null,
    executed_by_user_id: null,
    error_message: null,
    ...over,
  };
}

function adminFake(estado: Estado) {
  return {
    from: (tabela: string) => {
      let op = "select";
      let payload: Linha | null = null;
      const filtros: Array<[string, string, unknown]> = [];
      const chain: Record<string, unknown> = {};
      const linhas = (): Linha[] =>
        tabela === "agent_step_approvals" ? estado.aprovacoes : tabela === "ai_agents" ? estado.agentes : [];
      const casa = (row: Linha) =>
        filtros.every(([tipo, col, val]) => {
          if (tipo === "eq") return row[col] === val;
          if (tipo === "gt") return String(row[col] ?? "") > String(val);
          if (tipo === "in") return (val as string[]).includes(String(row[col]));
          return true;
        });
      const aplicarUpdate = () => {
        const alvos = linhas().filter(casa);
        if (estado.casFalha && String(payload?.status) === "approved") return null;
        for (const alvo of alvos) Object.assign(alvo, payload ?? {});
        estado.updates.push({ id: alvos[0]?.id, payload: payload ?? {}, filtros });
        return alvos[0] ?? null;
      };
      chain.select = () => chain;
      chain.eq = (col: string, val: unknown) => {
        filtros.push(["eq", col, val]);
        return chain;
      };
      chain.gt = (col: string, val: unknown) => {
        filtros.push(["gt", col, val]);
        return chain;
      };
      chain.in = (col: string, val: unknown) => {
        filtros.push(["in", col, val]);
        return chain;
      };
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.update = (v: Linha) => {
        op = "update";
        payload = v;
        return chain;
      };
      chain.maybeSingle = async () => {
        if (op === "update") {
          const alvo = aplicarUpdate();
          return { data: alvo, error: null };
        }
        const encontrada = linhas().find(casa) ?? null;
        return { data: encontrada, error: null };
      };
      chain.then = (resolve: (v: unknown) => unknown) => {
        if (op === "update") {
          aplicarUpdate();
          return Promise.resolve({ data: null, error: null }).then(resolve);
        }
        return Promise.resolve({ data: linhas().filter(casa), error: null }).then(resolve);
      };
      return chain;
    },
  } as never;
}

function authOk(orgId = ORG, role = "manager") {
  return { ok: true as const, user: { id: USER }, org: { orgId, role, name: "Org" } };
}

function req(url: string, method = "GET"): NextRequest {
  return new NextRequest(`http://localhost${url}`, { method });
}

let estado: Estado;

beforeEach(() => {
  vi.clearAllMocks();
  estado = {
    aprovacoes: [linha()],
    agentes: [{ id: AGENTE, organization_id: ORG, name: "Operador de vendas" }],
    updates: [],
  };
  mocks.requireRole.mockResolvedValue(authOk() as never);
  mocks.createAdminClient.mockReturnValue(adminFake(estado) as never);
  mocks.getToolByName.mockReturnValue({
    name: TOOL_CRITICA,
    description: "envia foto",
    inputSchema: {
      codigo: z.string(),
      telefone: z.string().optional(),
      mensagem: z.string().optional(),
      legenda: z.string().optional(),
      observacoes: z.string().optional(),
    },
    category: "write",
    requiresRole: "ai_operator",
    requiresScope: "mcp:write",
    handler: mocks.handler,
  });
  mocks.handler.mockResolvedValue({ enviado: true });
});

function auditSemPii() {
  const bruto = JSON.stringify(mocks.audit.mock.calls);
  return (
    !bruto.includes("99999-8888") &&
    !bruto.includes("SENHA-SECRETA-123") &&
    !bruto.includes("Joana Sintética") &&
    !bruto.includes("Rua das Flores") &&
    !bruto.includes("12345-678")
  );
}

describe("GET /api/v1/ai/approvals", () => {
  it("lista pendentes da org da sessão no contrato mínimo, sem args/args_hash/PII", async () => {
    estado.aprovacoes.push(
      linha({ id: "66666666-6666-4666-8666-666666666666", organization_id: ORG2, tool_name: TOOL_CRITICA }),
    );
    const res = await GET(req("/api/v1/ai/approvals?status=pending"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<Record<string, unknown>> };
    expect(body.data).toHaveLength(1);
    const item = body.data[0]!;
    expect(Object.keys(item).sort()).toEqual(
      [
        "agent_id",
        "agent_name",
        "explicacao",
        "id",
        "job_id",
        "requested_at",
        "resumo",
        "rotulo",
        "run_id",
        "status",
        "tool_name",
        "expires_at",
      ].sort(),
    );
    expect(item).toMatchObject({
      id: APROVACAO,
      tool_name: TOOL_CRITICA,
      status: "pending",
      agent_id: AGENTE,
      agent_name: "Operador de vendas",
      run_id: RUN,
    });
    expect(typeof item.rotulo).toBe("string");
    expect(typeof item.explicacao).toBe("string");
    expect(String(item.rotulo).length).toBeGreaterThan(0);
    const texto = JSON.stringify(body);
    expect(texto).not.toContain(TELEFONE);
    expect(texto).not.toContain("SENHA-SECRETA-123");
    expect(texto).not.toContain("args_hash");
    expect(mocks.requireRole).toHaveBeenCalledWith("manager", expect.objectContaining({ resource: "agent_step_approvals" }));
  });

  it("status inválido é 422; papel abaixo de manager é 403 sem consultar o banco", async () => {
    const invalido = await GET(req("/api/v1/ai/approvals?status=xpto"));
    expect(invalido.status).toBe(422);

    mocks.requireRole.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }),
    } as never);
    const negado = await GET(req("/api/v1/ai/approvals?status=pending"));
    expect(negado.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/ai/approvals/:id/approve", () => {
  it("manager aprova: executa handler UMA vez com Zod do zero, limpa args, audita e não expõe PII", async () => {
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({ id: APROVACAO, status: "executed" });
    expect(JSON.stringify(body)).not.toContain(TELEFONE);
    expect(JSON.stringify(body)).not.toContain("SENHA-SECRETA-123");
    expect(JSON.stringify(body)).not.toContain("SKU-1");
    expect(JSON.stringify(body)).not.toContain("args");

    expect(mocks.handler).toHaveBeenCalledTimes(1);
    const [argsPassados, ctx] = mocks.handler.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(argsPassados).toMatchObject({ codigo: "SKU-1", telefone: TELEFONE });
    expect(ctx).toMatchObject({
      organizationId: ORG,
      role: "ai_operator",
      actor: { type: "ai_agent", agent_id: AGENTE },
    });
    expect(mocks.requireRole).toHaveBeenCalledTimes(2);
    expect(mocks.requireRole.mock.calls[1]?.[1]).toMatchObject({ organizationId: ORG });

    const linhaFinal = estado.aprovacoes[0]!;
    expect(linhaFinal.status).toBe("executed");
    expect(linhaFinal.args).toEqual({});
    expect(linhaFinal.executed_by_user_id).toBe(USER);
    expect(linhaFinal.decision_request_id).toBeTruthy();

    const acoes = mocks.audit.mock.calls.map((c) => (c[0] as { action: string }).action);
    expect(acoes).toEqual(["ai.approval_approved", "ai.approval_executed"]);
    for (const chamada of mocks.audit.mock.calls) {
      expect(chamada[0]).toMatchObject({
        actorUserId: USER,
        organizationId: ORG,
        resourceType: "agent_step_approval",
        resourceId: APROVACAO,
      });
      expect((chamada[0] as { metadata: Record<string, unknown> }).metadata.agent).toMatchObject({
        agent_id: AGENTE,
        run_id: RUN,
        tool_name: TOOL_CRITICA,
      });
      expect((chamada[0] as { metadata: Record<string, unknown> }).metadata.decision_request_id).toBeTruthy();
    }
    expect(auditSemPii()).toBe(true);
  });

  it("dois passos críticos = dois itens: aprovar o primeiro não decide nem executa o segundo", async () => {
    const SEGUNDA = "77777777-7777-4777-8777-777777777777";
    estado.aprovacoes.push(
      linha({
        id: SEGUNDA,
        args: { codigo: "SKU-2", telefone: "(11) 98888-7777" },
        args_hash: "b".repeat(64),
      }),
    );
    const r1 = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(r1.status).toBe(200);
    expect(mocks.handler).toHaveBeenCalledTimes(1);
    expect((mocks.handler.mock.calls[0]?.[0] as { codigo: string }).codigo).toBe("SKU-1");
    expect(estado.aprovacoes[0]!.status).toBe("executed");
    expect(estado.aprovacoes[1]!.status).toBe("pending");
    expect(estado.aprovacoes[1]!.args).toMatchObject({ codigo: "SKU-2" });

    const r2 = await APROVAR(req(`/api/v1/ai/approvals/${SEGUNDA}/approve`, "POST"), {
      params: Promise.resolve({ id: SEGUNDA }),
    });
    expect(r2.status).toBe(200);
    expect(mocks.handler).toHaveBeenCalledTimes(2);
    expect((mocks.handler.mock.calls[1]?.[0] as { codigo: string }).codigo).toBe("SKU-2");
    expect(estado.aprovacoes[1]!.status).toBe("executed");
  });

  it("F2: dois runs/conversas com os mesmos args = dois itens; cada approve executa na própria conversa", async () => {
    const SEGUNDA = "99999999-9999-4999-8999-999999999998";
    estado.aprovacoes[0] = linha({ conversation_id: CONV1 });
    estado.aprovacoes.push(
      linha({
        id: SEGUNDA,
        conversation_id: CONV2,
        args: linha().args,
      }),
    );
    const r1 = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(r1.status).toBe(200);
    expect(mocks.handler).toHaveBeenCalledTimes(1);
    expect((mocks.handler.mock.calls[0]?.[1] as { conversationId?: string | null }).conversationId).toBe(CONV1);
    const r2 = await APROVAR(req(`/api/v1/ai/approvals/${SEGUNDA}/approve`, "POST"), {
      params: Promise.resolve({ id: SEGUNDA }),
    });
    expect(r2.status).toBe(200);
    expect(mocks.handler).toHaveBeenCalledTimes(2);
    expect((mocks.handler.mock.calls[1]?.[1] as { conversationId?: string | null }).conversationId).toBe(CONV2);
    expect(estado.aprovacoes[0]!.status).toBe("executed");
    expect(estado.aprovacoes[1]!.status).toBe("executed");
    expect(auditSemPii()).toBe(true);
  });

  it("segunda aprovação no mesmo item é 409 e NÃO reexecuta o handler", async () => {
    const ctx = { params: Promise.resolve({ id: APROVACAO }) };
    await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), ctx);
    const segunda = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), ctx);
    expect(segunda.status).toBe(409);
    expect((await segunda.json()).error.code).toBe("state_conflict");
    expect(mocks.handler).toHaveBeenCalledTimes(1);
  });

  it("corrida no CAS (update não afeta linha) é 409 sem executar handler", async () => {
    estado.casFalha = true;
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(409);
    expect(mocks.handler).not.toHaveBeenCalled();
  });

  it("item expirado é 409, marca expired com args {} e não executa", async () => {
    estado.aprovacoes[0]!.expires_at = "2020-01-01T00:00:00.000Z";
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(409);
    expect(mocks.handler).not.toHaveBeenCalled();
    expect(estado.aprovacoes[0]!.status).toBe("expired");
    expect(estado.aprovacoes[0]!.args).toEqual({});
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("argumentos fora do Zod original são 422 sem aprovar nem executar", async () => {
    estado.aprovacoes[0]!.args = {};
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(422);
    expect(mocks.handler).not.toHaveBeenCalled();
    expect(estado.aprovacoes[0]!.status).toBe("pending");
  });

  it("tool que deixou de ser crítica é 409 sem executar", async () => {
    estado.aprovacoes[0]!.tool_name = "crm_get_contact";
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(409);
    expect(mocks.handler).not.toHaveBeenCalled();
  });

  it("item de outra org é 404 sem executar", async () => {
    estado.aprovacoes[0]!.organization_id = ORG2;
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(404);
    expect(mocks.handler).not.toHaveBeenCalled();
  });

  it("papel abaixo de manager é 403 sem carregar item nem executar", async () => {
    mocks.requireRole.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }),
    } as never);
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.handler).not.toHaveBeenCalled();
  });

  it("papel rebaixado entre a leitura e a execução: 403, handler não roda, item vira failed", async () => {
    mocks.requireRole
      .mockResolvedValueOnce(authOk() as never)
      .mockResolvedValueOnce({
        ok: false,
        response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }),
      } as never);
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(403);
    expect(mocks.handler).not.toHaveBeenCalled();
    expect(estado.aprovacoes[0]!.status).toBe("failed");
    expect(estado.aprovacoes[0]!.args).toEqual({});
    const acoes = mocks.audit.mock.calls.map((c) => (c[0] as { action: string }).action);
    expect(acoes).toEqual(["ai.approval_approved", "ai.approval_failed"]);
    expect(auditSemPii()).toBe(true);
  });

  it("falha do handler registra failed com erro sanitizado, limpa args e não vaza PII", async () => {
    mocks.handler.mockRejectedValueOnce(
      new Error(
        "falhou para 123.456.789-00 e pessoa@example.test com legenda Oi Joana Sintética CEP 12345-678",
      ),
    );
    const res = await APROVAR(req(`/api/v1/ai/approvals/${APROVACAO}/approve`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { id: string; status: string; error_message?: string } };
    expect(body.data).toMatchObject({ id: APROVACAO, status: "failed" });
    expect(body.data.error_message).not.toContain("123.456.789-00");
    expect(body.data.error_message).not.toContain("pessoa@example.test");
    expect(body.data.error_message).not.toContain("12345-678");
    expect(JSON.stringify(body)).not.toContain("99999-8888");
    expect(String(estado.aprovacoes[0]!.error_message)).not.toContain("12345-678");
    expect(String(estado.aprovacoes[0]!.error_message)).not.toContain("pessoa@example.test");
    expect(estado.aprovacoes[0]!.status).toBe("failed");
    expect(estado.aprovacoes[0]!.args).toEqual({});
    const ultimo = mocks.audit.mock.calls.at(-1)?.[0] as { action: string };
    expect(ultimo.action).toBe("ai.approval_failed");
    expect(auditSemPii()).toBe(true);
  });
});

describe("POST /api/v1/ai/approvals/:id/reject", () => {
  it("rejeitar marca rejected, limpa args, audita com args redigidos e nunca executa handler", async () => {
    const res = await REJEITAR(req(`/api/v1/ai/approvals/${APROVACAO}/reject`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({ id: APROVACAO, status: "rejected" });
    expect(mocks.handler).not.toHaveBeenCalled();
    expect(estado.aprovacoes[0]!.status).toBe("rejected");
    expect(estado.aprovacoes[0]!.args).toEqual({});
    expect(JSON.stringify(body)).not.toContain(TELEFONE);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "ai.approval_rejected",
      actorUserId: USER,
      organizationId: ORG,
      resourceType: "agent_step_approval",
      resourceId: APROVACAO,
    });
    expect(auditSemPii()).toBe(true);
  });

  it("segunda rejeição é 409; item de outra org é 404; expirado é 409 sem rejeitar", async () => {
    await REJEITAR(req(`/api/v1/ai/approvals/${APROVACAO}/reject`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    const segunda = await REJEITAR(req(`/api/v1/ai/approvals/${APROVACAO}/reject`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(segunda.status).toBe(409);

    estado.aprovacoes[0] = linha({ organization_id: ORG2 });
    const outra = await REJEITAR(req(`/api/v1/ai/approvals/${APROVACAO}/reject`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(outra.status).toBe(404);

    estado.aprovacoes[0] = linha({ expires_at: "2020-01-01T00:00:00.000Z" });
    const expirada = await REJEITAR(req(`/api/v1/ai/approvals/${APROVACAO}/reject`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(expirada.status).toBe(409);
    expect(estado.aprovacoes[0]!.status).toBe("expired");
    expect(estado.aprovacoes[0]!.args).toEqual({});
  });

  it("papel abaixo de manager é 403 sem tocar no item", async () => {
    mocks.requireRole.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }),
    } as never);
    const res = await REJEITAR(req(`/api/v1/ai/approvals/${APROVACAO}/reject`, "POST"), {
      params: Promise.resolve({ id: APROVACAO }),
    });
    expect(res.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
