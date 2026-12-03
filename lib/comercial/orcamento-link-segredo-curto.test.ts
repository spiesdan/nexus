/**
 * v1 COM SEGREDO CURTO — nenhum HMAC.
 *
 * O v1 assina com `INTERNAL_SECRET`. Com menos de 32 bytes o link não pode ser
 * verificado: a checagem tem de acontecer ANTES do HMAC, senão o valor fraco
 * vira chave — o mesmo buraco do pepper curto, por outra porta.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const hmac = vi.hoisted(() => ({
  hmacSha256Base64Url: vi.fn(() => "assinatura"),
}));

vi.mock("./hmac", () => hmac);

import { assinarOrcamento, verificarOrcamento } from "./orcamento-link";

beforeEach(() => {
  hmac.hmacSha256Base64Url.mockClear();
});

function comSegredo(bytes: number, fn: () => void) {
  const anterior = process.env.INTERNAL_SECRET;
  process.env.INTERNAL_SECRET = "x".repeat(bytes);
  try {
    fn();
  } finally {
    if (anterior === undefined) delete process.env.INTERNAL_SECRET;
    else process.env.INTERNAL_SECRET = anterior;
  }
}

describe("v1 com INTERNAL_SECRET curto", () => {
  it("não calcula HMAC e devolve null", () => {
    comSegredo(31, () => {
      expect(verificarOrcamento("v1.abc.def")).toBeNull();
      expect(hmac.hmacSha256Base64Url).not.toHaveBeenCalled();
    });
  });

  it("assinar também falha fechado antes do HMAC", () => {
    comSegredo(31, () => {
      expect(() => assinarOrcamento({ orderId: "o", orgId: "g" })).toThrow(/INTERNAL_SECRET/);
      expect(hmac.hmacSha256Base64Url).not.toHaveBeenCalled();
    });
  });

  it("com 32+ bytes volta a verificar (chama o HMAC)", () => {
    comSegredo(32, () => {
      verificarOrcamento("v1.abc.def");
      expect(hmac.hmacSha256Base64Url).toHaveBeenCalledTimes(1);
    });
  });
});
