import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";

const auditSpy = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (e: unknown) => auditSpy(e) }));

import { auditMcpToolCall, redactArgs } from "./audit";
import type { McpContext } from "./types";

const ctx = {
  organizationId: "bcc12320-f555-4fef-8d90-38a0ac5950e0",
  apiTokenId: "d7ba0e68-0000-4000-8000-000000000001",
  requestId: "req-1",
  // Um token comum vira actor.type='user' com id = id do TOKEN (lib/mcp/auth.ts).
  actor: { type: "user", id: "d7ba0e68-0000-4000-8000-000000000001", role: "manager" },
} as unknown as McpContext;

const SENTINELAS = [
  "Joana Sintética",
  "joana@example.com",
  "529.982.247-25",
  "52998224725",
  "12.345.678/0001-95",
  "12345678000195",
  "(11) 99999-9999",
  "11999999999",
  "12345-678",
];

describe("redactArgs — por chave", () => {
  it("redige segredos e PII simples, maiúsculas, acento e chaves compostas", () => {
    const out = redactArgs({
      authorization: "Bearer abc",
      Password: "s3nha",
      API_KEY: "sk-123",
      "e-mail": "a@b.com",
      endereço: "Rua X",
      CONTEÚDO: "texto",
      nome_cliente: "Joana",
      customer_email: "joana@example.com",
      phone_number: "+5511999999999",
      cpf: "12345678900",
      cnpj: "12345678000195",
      documento: "RG",
      body: "mensagem",
      subject: "assunto",
      status: "faturado",
      etapa: "negociacao",
      valor_cents: 125000,
      limite: 20,
      contagem: 3,
      id: "pedido-1",
    });
    expect(out.authorization).toBe("[redacted]");
    expect(out.Password).toBe("[redacted]");
    expect(out.API_KEY).toBe("[redacted]");
    expect(out["e-mail"]).toBe("[redacted]");
    expect(out.endereço).toBe("[redacted]");
    expect(out.CONTEÚDO).toBe("[redacted]");
    expect(out.nome_cliente).toBe("[redacted]");
    expect(out.customer_email).toBe("[redacted]");
    expect(out.phone_number).toBe("[redacted]");
    expect(out.cpf).toBe("[redacted]");
    expect(out.cnpj).toBe("[redacted]");
    expect(out.documento).toBe("[redacted]");
    expect(out.body).toBe("[redacted]");
    expect(out.subject).toBe("[redacted]");
    expect(out.status).toBe("faturado");
    expect(out.etapa).toBe("negociacao");
    expect(out.valor_cents).toBe(125000);
    expect(out.limite).toBe(20);
    expect(out.contagem).toBe(3);
    expect(out.id).toBe("pedido-1");
  });
});

describe("redactArgs — por valor", () => {
  it("mascara PII embutida em qualquer string", () => {
    const out = redactArgs({
      observacao:
        "Cliente Joana, CPF 529.982.247-25 e 52998224725, CNPJ 12.345.678/0001-95, e-mail joana@example.com, telefone (11) 99999-9999 / 11999999999 / +55 11 99999-9999, CEP 12345-678 e 12345678.",
    });
    const texto = String(out.observacao);
    expect(texto).not.toMatch(/529\.?982\.?247/i);
    expect(texto).not.toContain("12.345.678/0001-95");
    expect(texto).not.toContain("joana@example.com");
    expect(texto).not.toContain("(11) 99999-9999");
    expect(texto).not.toContain("11999999999");
    expect(texto).not.toContain("+55 11 99999-9999");
    expect(texto).toContain("[cpf]");
    expect(texto).toContain("[cnpj]");
    expect(texto).toContain("[email]");
    expect(texto).toContain("[telefone]");
    expect(texto).toContain("[cep]");
  });

  it("não redige termo de busca sem padrão de PII (query 'joana' permanece)", () => {
    expect(redactArgs({ query: "joana" }).query).toBe("joana");
    expect(redactArgs({ query: "joana@example.com" }).query).toBe("[email]");
  });
});

describe("redactArgs — estrutura, limites e não mutação", () => {
  it("redige aninhado e array sem mutar o original", () => {
    const original = {
      contato: {
        email: "joana@example.com",
        itens: [{ cpf: "529.982.247-25", observacao: "telefone (11) 99999-9999" }],
      },
    };
    const copia = JSON.parse(JSON.stringify(original));
    const out = redactArgs(original);
    expect(original).toEqual(copia);
    expect(JSON.stringify(out)).not.toMatch(/joana@example\.com|529\.982\.247-25|99999-9999/);
    expect((out.contato as Record<string, unknown>).email).toBe("[redacted]");
    expect(
      ((out.contato as Record<string, unknown>).itens as Array<Record<string, unknown>>)[0]?.cpf,
    ).toBe("[redacted]");
  });

  it("neutraliza __proto__/constructor/prototype sem poluir protótipo", () => {
    const perigoso = JSON.parse(
      '{"__proto__":{"polluted":"sim"},"constructor":{"prototype":{"x":1}},"prototype":{"y":2},"seguro":"ok"}',
    );
    const out = redactArgs(perigoso as Record<string, unknown>);
    expect(({} as { polluted?: string }).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(JSON.stringify(out)).not.toContain("polluted");
    expect(out.seguro).toBe("ok");
  });

  it("limita profundidade e itens/chaves com [truncated] sem vazar o excedente", () => {
    let fundo: Record<string, unknown> = { segredo: "joana@example.com" };
    for (let i = 0; i < 10; i += 1) fundo = { nivel: fundo };
    const profundo = JSON.stringify(redactArgs(fundo));
    expect(profundo).toContain("[truncated]");
    expect(profundo).not.toContain("joana@example.com");

    const array = redactArgs({
      itens: Array.from({ length: 60 }, (_, i) =>
        i === 59 ? "joana@example.com" : `item-${i}`,
      ),
    });
    const itens = array.itens as unknown[];
    expect(itens).toHaveLength(51);
    expect(itens[50]).toBe("[truncated]");
    expect(JSON.stringify(array)).not.toContain("joana@example.com");

    const objeto: Record<string, unknown> = {};
    for (let i = 0; i < 60; i += 1) objeto[`k${i}`] = i === 59 ? "joana@example.com" : i;
    const limitado = redactArgs(objeto);
    expect(limitado.__truncated__).toBe("[truncated]");
    expect(JSON.stringify(limitado)).not.toContain("joana@example.com");
  });

  it("trunca strings >500 depois de redigir, sem PII no corte", () => {
    const longo = `cpf 529.982.247-25 ${"a".repeat(600)}`;
    const out = redactArgs({ detalhe: longo });
    const s = String(out.detalhe);
    expect(s.length).toBeLessThanOrEqual(500 + "...[truncated]".length);
    expect(s.endsWith("...[truncated]")).toBe(true);
    expect(s).not.toContain("529.982.247-25");
    expect(s).toContain("[cpf]");
  });
});

describe("auditMcpToolCall", () => {
  beforeEach(() => auditSpy.mockClear());

  it("não manda o nome da tool em resource_id (coluna uuid no banco)", async () => {
    await auditMcpToolCall({
      ctx, toolName: "crm_create_lead", args: {}, durationMs: 12, success: true,
    });
    const e = auditSpy.mock.calls[0]![0];
    expect(e.resourceId).toBeNull();
    expect(e.resourceType).toBe("mcp_tool");
    expect(e.metadata.tool_name).toBe("crm_create_lead");
  });

  it("não manda id de token em actorUserId (FK para auth.users)", async () => {
    await auditMcpToolCall({
      ctx, toolName: "crm_list_leads", args: {}, durationMs: 5, success: true,
    });
    const e = auditSpy.mock.calls[0]![0];
    expect(e.actorUserId).toBeNull();
    expect(e.actorApiTokenId).toBe(ctx.apiTokenId);
  });

  it("escreve os campos de que o painel de uso depende para ler", async () => {
    await auditMcpToolCall({
      ctx, toolName: "crm_move_lead_stage", args: {}, durationMs: 9,
      success: false, errorMessage: "stage_not_found",
    });
    const e = auditSpy.mock.calls[0]![0];
    expect(e.action).toBe("mcp.tool_called");
    expect(e.requestId).toBe(ctx.requestId);
    expect(e.metadata.tool_name).toBe("crm_move_lead_stage");
    expect(e.metadata.success).toBe(false);
  });

  it("redige segredos nos argumentos e mantém query sem PII", async () => {
    await auditMcpToolCall({
      ctx, toolName: "crm_get_contact", args: { cpf: "12345678900", query: "joana" },
      durationMs: 3, success: true,
    });
    const e = auditSpy.mock.calls[0]![0];
    expect(e.metadata.args.cpf).toBe("[redacted]");
    expect(e.metadata.args.query).toBe("joana");
  });

  it("tool realista crm_get_contact: JSON do metadata não contém nenhuma sentinela", async () => {
    const args = {
      email: "joana@example.com",
      telefone: "(11) 99999-9999",
      nome: "Joana Sintética",
      query: "joana",
      observacao: "CPF 529.982.247-25, CEP 12345-678, CNPJ 12.345.678/0001-95",
    };
    await auditMcpToolCall({
      ctx, toolName: "crm_get_contact", args, durationMs: 7, success: true,
    });
    const e = auditSpy.mock.calls[0]![0];
    const bruto = JSON.stringify(e.metadata);
    for (const sentinela of SENTINELAS) expect(bruto).not.toContain(sentinela);
    expect(e.metadata.args.query).toBe("joana");
    expect(e.metadata.tool_name).toBe("crm_get_contact");
    expect(e.metadata.duration_ms).toBe(7);
    expect(e.metadata.success).toBe(true);
    expect(e.metadata.actor_type).toBe("user");
    expect(e.metadata.actor_id).toBe(ctx.actor.id);
  });

  it("ai_agent preserva actor_api_token_id no metadata; errorMessage e resultSummary são redigidos", async () => {
    const aiCtx = {
      ...ctx,
      actor: { type: "ai_agent", id: "agente-1", api_token_id: "token-1" },
    } as unknown as McpContext;
    await auditMcpToolCall({
      ctx: aiCtx,
      toolName: "crm_search_contacts",
      args: { query: "joana" },
      durationMs: 2,
      success: false,
      errorMessage: "falhou para joana@example.com CPF 529.982.247-25",
      resultSummary: `cliente (11) 99999-9999 ${"x".repeat(320)}`,
    });
    const e = auditSpy.mock.calls[0]![0];
    expect(e.metadata.actor_api_token_id).toBe("token-1");
    expect(e.metadata.error).not.toContain("joana@example.com");
    expect(e.metadata.error).not.toContain("529.982.247-25");
    expect(e.metadata.error).toContain("[email]");
    expect(e.metadata.error).toContain("[cpf]");
    expect(String(e.metadata.result_summary).length).toBeLessThanOrEqual(280);
    expect(e.metadata.result_summary).not.toContain("99999-9999");
    expect(e.metadata.result_summary).toContain("[telefone]");
  });

  it("os dois ingressos (server MCP e runtime) usam o mesmo auditMcpToolCall", () => {
    const server = readFileSync(resolve(process.cwd(), "lib/mcp/server.ts"), "utf8");
    const tools = readFileSync(resolve(process.cwd(), "lib/ai/runtime/tools.ts"), "utf8");
    expect(server).toContain("auditMcpToolCall(");
    expect(tools).toContain("auditMcpToolCall(");
  });
});
