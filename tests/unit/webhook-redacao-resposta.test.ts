import { describe, expect, it } from "vitest";

import { ErroDeRedacaoDoWebhook } from "@/lib/auth/vinculo-de-telefone";
import { respostaSeFalhaDeRedacao } from "@/lib/waha/erro-de-redacao";

describe("webhook: falha de redação", () => {
  it("vira 500, nunca 200, para o provedor reentregar", () => {
    const resposta = respostaSeFalhaDeRedacao(new ErroDeRedacaoDoWebhook("boom"), "req-1");
    expect(resposta).not.toBeNull();
    expect(resposta!.status).toBe(500);
  });

  it("erro que não é de redação segue o caminho antigo", () => {
    expect(respostaSeFalhaDeRedacao(new Error("outro"), "req-1")).toBeNull();
  });
});
