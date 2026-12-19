import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: mocks.get, post: mocks.post },
}));

import {
  aprovarAprovacao,
  classificarFalhaDeDecisao,
  listarAprovacoesPendentes,
  rejeitarAprovacao,
} from "@/lib/ai/aprovacoes-ui";

beforeEach(() => {
  mocks.get.mockReset();
  mocks.post.mockReset();
});

describe("cliente da fila de aprovação (contrato T4-8)", () => {
  it("lista pendentes em GET /api/v1/ai/approvals?status=pending", async () => {
    const item = {
      id: "apr-1",
      tool_name: "crm_send_whatsapp_message",
      rotulo: "Enviar mensagem no WhatsApp",
      explicacao: "Envia uma mensagem.",
      status: "pending",
      requested_at: "2026-12-19T00:00:00.000Z",
      expires_at: "2026-12-20T00:00:00.000Z",
      agent_id: "agent-1",
      agent_name: "Operador",
      run_id: null,
      job_id: null,
      resumo: "Resumo sem PII.",
    };
    mocks.get.mockResolvedValue({ data: [item] });

    await expect(listarAprovacoesPendentes()).resolves.toEqual([item]);
    expect(mocks.get).toHaveBeenCalledWith("/api/v1/ai/approvals?status=pending");
  });

  it("resposta sem lista vira lista vazia (nunca quebra a tela)", async () => {
    mocks.get.mockResolvedValue({ data: null });
    await expect(listarAprovacoesPendentes()).resolves.toEqual([]);
  });

  it("aprova pelo POST do item e devolve o status do servidor", async () => {
    mocks.post.mockResolvedValue({
      data: { id: "apr-1", status: "executed", executed_at: "2026-12-19T01:00:00.000Z" },
    });

    await expect(aprovarAprovacao("apr-1")).resolves.toEqual({
      id: "apr-1",
      status: "executed",
      executed_at: "2026-12-19T01:00:00.000Z",
    });
    expect(mocks.post).toHaveBeenCalledWith("/api/v1/ai/approvals/apr-1/approve", {});
  });

  it("rejeita pelo POST do item", async () => {
    mocks.post.mockResolvedValue({ data: { id: "apr/2", status: "rejected" } });

    await expect(rejeitarAprovacao("apr/2")).resolves.toEqual({
      id: "apr/2",
      status: "rejected",
    });
    expect(mocks.post).toHaveBeenCalledWith("/api/v1/ai/approvals/apr%2F2/reject", {});
  });

  it("classifica os erros do contrato nas categorias de feedback do parecer", () => {
    expect(classificarFalhaDeDecisao(new ApiError(401, "unauthorized", undefined, "req"))).toBe("sem_permissao");
    expect(classificarFalhaDeDecisao(new ApiError(403, "forbidden_role", undefined, "req"))).toBe("sem_permissao");
    expect(
      classificarFalhaDeDecisao(
        new ApiError(409, "state_conflict", undefined, "r", "A aprovação expirou e não será executada."),
      ),
    ).toBe("expirado");
    expect(
      classificarFalhaDeDecisao(
        new ApiError(409, "state_conflict", undefined, "r", "Esta aprovação já foi decidida."),
      ),
    ).toBe("conflito");
    expect(
      classificarFalhaDeDecisao(new ApiError(422, "validation_failed", undefined, "r", "inválido")),
    ).toBe("conflito");
    expect(classificarFalhaDeDecisao(new ApiError(404, "not_found", undefined, "req"))).toBe("conflito");
    expect(classificarFalhaDeDecisao(new Error("rede"))).toBe("falha");
  });
});
