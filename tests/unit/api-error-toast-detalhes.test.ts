import { afterEach, describe, expect, it, vi } from "vitest";

const { erro } = vi.hoisted(() => ({ erro: vi.fn() }));

vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { error: erro, warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/i18n/IdiomaProvider", () => ({ idiomaAtual: () => "pt-BR" }));
vi.mock("@/lib/i18n/dicionario", () => ({ traduzir: (texto: string) => texto }));

import { descricaoDoErro, showApiError } from "@/components/feedback/ApiErrorToast";
import { ApiError } from "@/lib/api/types";

afterEach(() => erro.mockClear());

describe("descrição do erro no toast", () => {
  it("pedidos com campos_faltando viram uma linha por pedido, com a frase da régua", () => {
    const err = new ApiError(
      422,
      "validation_failed",
      {
        pedidos: [
          { numero: 19878, campos_faltando: ["logradouro", "cidade"] },
          { numero: 19879, campos_faltando: ["logradouro"] },
        ],
      },
      "req-1",
      "Não foi possível incluir os pedidos.",
    );
    expect(descricaoDoErro(err)).toBe(
      [
        "PED-19878: faltam o logradouro (rua) e a cidade ou o CEP — complete no cadastro do cliente.",
        "PED-19879: falta o logradouro (rua) — complete no cadastro do cliente.",
      ].join("\n"),
    );
  });

  it("fieldErrors do Zod usam o rótulo humano do campo", () => {
    const err = new ApiError(
      422,
      "validation_failed",
      { cliente_nome: ["Informe o nome do cliente (mínimo 2 letras)."] },
      "req-2",
    );
    expect(descricaoDoErro(err)).toBe(
      "nome do cliente: Informe o nome do cliente (mínimo 2 letras).",
    );
  });

  it("requestId só aparece em internal_error", () => {
    const interno = new ApiError(500, "internal_error", undefined, "req-3");
    expect(descricaoDoErro(interno)).toBe("ID: req-3");
    const validacao = new ApiError(422, "validation_failed", undefined, "req-4");
    expect(descricaoDoErro(validacao)).toBeUndefined();
  });

  it("mais de 5 linhas: mostra 5 e +N", () => {
    const pedidos = Array.from({ length: 7 }, (_, i) => ({
      numero: 100 + i,
      campos_faltando: ["logradouro"],
    }));
    const err = new ApiError(422, "validation_failed", { pedidos }, "req-5");
    const linhas = descricaoDoErro(err)?.split("\n") ?? [];
    expect(linhas).toHaveLength(6);
    expect(linhas[5]).toBe("+2");
  });

  it("o toast recebe a descrição montada; sem details continua simples", () => {
    const comDetalhe = new ApiError(422, "validation_failed", {
      pedidos: [{ numero: 19878, campos_faltando: ["logradouro"] }],
    }, "req-6");
    showApiError(comDetalhe);
    expect(erro).toHaveBeenCalledWith(expect.any(String), {
      description:
        "PED-19878: falta o logradouro (rua) — complete no cadastro do cliente.",
    });

    erro.mockClear();
    showApiError(new ApiError(400, "body_malformed", undefined, "req-7", "Requisição inválida."));
    expect(erro).toHaveBeenCalledWith(expect.any(String), { description: undefined });
  });
});
