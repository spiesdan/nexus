import { beforeEach, describe, expect, it, vi } from "vitest";

const auditMock = vi.hoisted(() =>
  vi.fn(async (_evento: Record<string, unknown>) => undefined),
);
vi.mock("@/lib/audit", () => ({ audit: auditMock }));

import { criarPedidoDeAprovacao } from "./fila";
import { hashCanonicoDeArgs } from "./regras";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const AGENT = "33333333-3333-4333-8333-333333333333";
const CONV = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const CONTACT2 = "66666666-6666-4666-8666-666666666666";
const JOB = "77777777-7777-4777-8777-777777777777";
const CONV2 = "88888888-8888-4888-8888-888888888888";

function ctx(): McpContext {
  return {
    organizationId: ORG,
    role: "ai_operator",
    actor: { type: "ai_agent", id: RUN, agent_id: AGENT, role: "ai_operator", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: RUN,
    conversationId: CONV,
    supabase: {} as never,
  };
}

type Estado = {
  existente: { id: string; status: string; expires_at: string } | null;
  inserts: Record<string, unknown>[];
  updates: Record<string, unknown>[];
  insertError?: { code?: string; message: string } | null;
};

function fakeAdmin(estado: Estado) {
  return {
    from: (tabela: string) => {
      let op = "select";
      let updateVals: Record<string, unknown> | null = null;
      const chain: Record<string, unknown> = {};
      for (const m of ["eq", "is", "order", "limit"]) chain[m] = () => chain;
      chain.select = () => chain;
      chain.update = (v: Record<string, unknown>) => {
        op = "update";
        updateVals = v;
        return chain;
      };
      chain.insert = (v: Record<string, unknown>) => {
        op = "insert";
        estado.inserts.push(v);
        return chain;
      };
      chain.maybeSingle = async () => {
        if (tabela === "conversations") return { data: { contact_id: CONTACT }, error: null };
        if (tabela === "contacts") return { data: { id: CONTACT }, error: null };
        return { data: estado.existente, error: null };
      };
      chain.single = async () => {
        if (op === "insert") {
          if (estado.insertError) return { data: null, error: estado.insertError };
          return { data: { id: "aprovacao-1" }, error: null };
        }
        return { data: null, error: null };
      };
      chain.then = (resolve: (v: unknown) => unknown) => {
        if (op === "update" && updateVals) estado.updates.push(updateVals);
        return Promise.resolve({ data: null, error: null }).then(resolve);
      };
      return chain;
    },
  } as never;
}

const ARGS = { telefone: "(11) 99999-8888", contact_id: CONTACT, mensagem: "SENTINELA-MENSAGEM-SECRETA" };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("B-7 — criação do pedido de aprovação", () => {
  it("cria pending com args originais, hash canônico e audita com args redigidos", async () => {
    const estado: Estado = { existente: null, inserts: [], updates: [] };
    const r = await criarPedidoDeAprovacao(fakeAdmin(estado), {
      ctx: ctx(),
      toolName: "crm_send_whatsapp_message",
      args: ARGS,
    });
    expect(r).toMatchObject({ ok: true, id: "aprovacao-1", jaDecidido: false, status: "pending" });
    if (r.ok) expect(r.mensagem).toContain("acao critica enviada para aprovacao humana; nao executada; id=aprovacao-1");
    expect(estado.inserts).toHaveLength(1);
    expect(estado.inserts[0]).toMatchObject({
      organization_id: ORG,
      agent_id: AGENT,
      run_id: RUN,
      conversation_id: CONV,
      contact_id: CONTACT,
      tool_name: "crm_send_whatsapp_message",
      args: ARGS,
      args_hash: hashCanonicoDeArgs(ARGS),
      status: "pending",
    });
    expect(auditMock).toHaveBeenCalledTimes(1);
    const evento = auditMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(evento).toMatchObject({
      action: "ai.approval_requested",
      actorUserId: null,
      actorApiTokenId: "tok",
      organizationId: ORG,
      resourceType: "agent_step_approval",
      resourceId: "aprovacao-1",
    });
    const metadata = evento.metadata as Record<string, unknown>;
    expect(metadata.agent).toMatchObject({ agent_id: AGENT, run_id: RUN, tool_name: "crm_send_whatsapp_message" });
    expect(JSON.stringify(metadata)).not.toContain("99999-8888");
    expect(JSON.stringify(metadata)).not.toContain("SENTINELA-MENSAGEM-SECRETA");
    // id operacional permanece íntegro (não é PII)
    expect((metadata.args as Record<string, unknown>).contact_id).toBe(CONTACT);
  });

  it("deduplica pendente vivo: devolve o mesmo id sem inserir nem auditar de novo", async () => {
    const estado: Estado = {
      existente: { id: "ap-velho", status: "pending", expires_at: new Date(Date.now() + 3600_000).toISOString() },
      inserts: [],
      updates: [],
    };
    const r = await criarPedidoDeAprovacao(fakeAdmin(estado), {
      ctx: ctx(),
      toolName: "crm_send_whatsapp_message",
      args: ARGS,
    });
    expect(r).toMatchObject({ ok: true, id: "ap-velho", jaDecidido: false, status: "pending" });
    expect(estado.inserts).toEqual([]);
    expect(estado.updates).toEqual([]);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it.each(["approved", "executed"])(
    "pedido já %s: não reexecuta nem cria novo, devolve mensagem idempotente",
    async (status) => {
      const estado: Estado = {
        existente: { id: "ap-decidido", status, expires_at: new Date(Date.now() + 3600_000).toISOString() },
        inserts: [],
        updates: [],
      };
      const r = await criarPedidoDeAprovacao(fakeAdmin(estado), {
        ctx: ctx(),
        toolName: "crm_send_whatsapp_message",
        args: ARGS,
      });
      expect(r).toMatchObject({ ok: true, id: "ap-decidido", jaDecidido: true, status });
      if (r.ok) expect(r.mensagem).toContain("nao reexecutada");
      expect(estado.inserts).toEqual([]);
      expect(auditMock).not.toHaveBeenCalled();
    },
  );

  it("pendente expirado é marcado expired (args {}) e um novo pedido é criado", async () => {
    const estado: Estado = {
      existente: { id: "ap-expirado", status: "pending", expires_at: new Date(Date.now() - 1000).toISOString() },
      inserts: [],
      updates: [],
    };
    const r = await criarPedidoDeAprovacao(fakeAdmin(estado), {
      ctx: ctx(),
      toolName: "crm_send_whatsapp_message",
      args: ARGS,
    });
    expect(r).toMatchObject({ ok: true, id: "aprovacao-1", status: "pending" });
    expect(estado.updates[0]).toMatchObject({ status: "expired", args: {} });
    expect(estado.inserts).toHaveLength(1);
  });

  it("F2: engine/operador sem conversa grava job_id real, run_id null e contact_id dos args", async () => {
    const estado: Estado = { existente: null, inserts: [], updates: [] };
    const ctxEngine: McpContext = {
      ...ctx(),
      actor: { type: "ai_agent", id: AGENT, agent_id: AGENT, role: "ai_operator", api_token_id: "tok" },
      conversationId: null,
      runId: null,
      jobId: JOB,
    };
    const ARGS_OPERADOR = { contact_id: CONTACT, observacoes: "texto livre com PII" };
    const r = await criarPedidoDeAprovacao(fakeAdmin(estado), {
      ctx: ctxEngine,
      toolName: "commercial_create_order",
      args: ARGS_OPERADOR,
    });
    expect(r).toMatchObject({ ok: true, status: "pending" });
    expect(estado.inserts[0]).toMatchObject({
      organization_id: ORG,
      agent_id: AGENT,
      run_id: null,
      job_id: JOB,
      contact_id: CONTACT,
      conversation_id: null,
      tool_name: "commercial_create_order",
      args: ARGS_OPERADOR,
    });
    const evento = auditMock.mock.calls[0]?.[0] as Record<string, unknown>;
    const metadata = evento.metadata as Record<string, unknown>;
    expect(metadata).toMatchObject({ papel: "ai_operator", status: "pending" });
    expect(metadata.agent).toMatchObject({ agent_id: AGENT, run_id: null, job_id: JOB });
    expect(JSON.stringify(metadata)).not.toContain("texto livre com PII");
    expect((metadata.args as Record<string, unknown>).observacoes).toBe("[redacted]");
  });

  it("F2: dois runs/conversas com os mesmos args criam DOIS itens; mesma conversa deduplica", async () => {
    const linhas: Array<Record<string, unknown>> = [];
    const db = {
      from: (tabela: string) => {
        let op = "select";
        let payload: Record<string, unknown> = {};
        const filtros: Array<[string, unknown]> = [];
        const embutidos: string[] = [];
        const chain: Record<string, unknown> = {};
        for (const m of ["order", "limit"]) chain[m] = () => chain;
        chain.select = (cols: string) => {
          if (cols.includes("contact_id")) embutidos.push("contact_id");
          return chain;
        };
        chain.eq = (c: string, v: unknown) => {
          filtros.push([c, v]);
          return chain;
        };
        chain.is = (c: string, v: unknown) => {
          filtros.push([c, v]);
          return chain;
        };
        chain.update = (v: Record<string, unknown>) => {
          op = "update";
          payload = v;
          return chain;
        };
        chain.insert = (v: Record<string, unknown>) => {
          op = "insert";
          payload = v;
          return chain;
        };
        chain.maybeSingle = async () => {
          if (tabela === "conversations") {
            const id = filtros.find(([c]) => c === "id")?.[1];
            return {
              data: { contact_id: id === CONV2 ? CONTACT2 : CONTACT },
              error: null,
            };
          }
          if (tabela === "contacts") return { data: null, error: null };
          const achado = linhas.find((l) =>
            filtros.every(([c, v]) => (l[c] ?? null) === v),
          );
          return { data: achado ?? null, error: null };
        };
        chain.single = async () => {
          if (op === "insert") {
            const id = `ap-${linhas.length + 1}`;
            linhas.push({ ...payload, id });
            return { data: { id }, error: null };
          }
          return { data: null, error: null };
        };
        chain.then = (resolve: (v: unknown) => unknown) => {
          if (op === "update") {
            for (const l of linhas) {
              if (filtros.every(([c, v]) => (l[c] ?? null) === v)) Object.assign(l, payload);
            }
          }
          return Promise.resolve({ data: null, error: null }).then(resolve);
        };
        return chain;
      },
    } as never;

    const ARGS_COMUNS = { telefone: "(11) 99999-8888", codigo: "SKU-1" };
    const ctx1: McpContext = { ...ctx(), conversationId: CONV, runId: RUN };
    const ctx2: McpContext = { ...ctx(), conversationId: CONV2, runId: null };
    const r1 = await criarPedidoDeAprovacao(db, {
      ctx: ctx1,
      toolName: "crm_send_product_photo",
      args: ARGS_COMUNS,
    });
    const r2 = await criarPedidoDeAprovacao(db, {
      ctx: ctx2,
      toolName: "crm_send_product_photo",
      args: ARGS_COMUNS,
    });
    expect(r1.ok && r2.ok).toBe(true);
    if (r1.ok && r2.ok) expect(r1.id).not.toBe(r2.id);
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatchObject({ conversation_id: CONV, contact_id: CONTACT, run_id: RUN });
    expect(linhas[1]).toMatchObject({ conversation_id: CONV2, contact_id: CONTACT2, run_id: null });
    // Mesma conversa/run com mesmos args continua deduplicando.
    const r3 = await criarPedidoDeAprovacao(db, {
      ctx: ctx1,
      toolName: "crm_send_product_photo",
      args: ARGS_COMUNS,
    });
    expect(r3).toMatchObject({ ok: true, id: r1.ok ? r1.id : "", jaDecidido: false });
    expect(linhas).toHaveLength(2);
  });

  it("falha do banco devolve ok:false sem lançar (chamador falha fechado)", async () => {
    const estado: Estado = {
      existente: null,
      inserts: [],
      updates: [],
      insertError: { message: "db down" },
    };
    const r = await criarPedidoDeAprovacao(fakeAdmin(estado), {
      ctx: ctx(),
      toolName: "crm_send_whatsapp_message",
      args: ARGS,
    });
    expect(r).toEqual({ ok: false, erro: "db down" });
    expect(auditMock).not.toHaveBeenCalled();
  });
});
