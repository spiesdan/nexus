import { afterEach, describe, expect, it, vi } from "vitest";

import { logger, redigirContexto } from "./logger";

describe("logger — redação de segredos", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("mascara chaves sensíveis (inclusive aninhadas e em array) e Bearer no texto", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const ctx = {
      requestId: "req-1",
      token: "TOKEN_SECRETO",
      Authorization: "Bearer abc123",
      nested: {
        password: "senha-secreta",
        rfb_rtc_aliquotas_token: "TOKEN_ANINHADO",
        api_key: "chave",
      },
      itens: [{ secret: "s3cr3t", nome: "ok" }],
      mensagem: "falhou com Bearer TOKEN_NO_TEXTO",
      ok: true,
    };
    logger.info("teste", ctx);
    expect(log).toHaveBeenCalledTimes(1);
    const linha = String(log.mock.calls[0]?.[0] ?? "");
    expect(linha).not.toContain("TOKEN_SECRETO");
    expect(linha).not.toContain("abc123");
    expect(linha).not.toContain("senha-secreta");
    expect(linha).not.toContain("TOKEN_ANINHADO");
    expect(linha).not.toContain("chave");
    expect(linha).not.toContain("s3cr3t");
    expect(linha).not.toContain("TOKEN_NO_TEXTO");
    const parsed = JSON.parse(linha) as Record<string, unknown>;
    expect(parsed.requestId).toBe("req-1");
    expect(parsed.ok).toBe(true);
    expect(parsed.token).toBe("[redacted]");
    expect((parsed.nested as Record<string, unknown>).password).toBe("[redacted]");
    expect((parsed.itens as Record<string, unknown>[])[0]).toMatchObject({
      secret: "[redacted]",
      nome: "ok",
    });
    expect(parsed.mensagem).toBe("falhou com Bearer [redacted]");
    // Contexto original não é mutado.
    expect(ctx.token).toBe("TOKEN_SECRETO");
  });

  it("redige também em logger.warn/error e não quebra com referência circular", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    logger.warn("aviso", { secret: "x", normal: 1 });
    logger.error("erro", { authorization: "Bearer y", cookie: "a=b" });
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('"x"');
    expect(String(warn.mock.calls[0]?.[0])).toContain('"normal":1');
    expect(String(erro.mock.calls[0]?.[0])).not.toContain("Bearer y");
    expect(String(erro.mock.calls[0]?.[0])).not.toContain("a=b");

    const circular: Record<string, unknown> = { nome: "c" };
    circular.self = circular;
    const r = redigirContexto(circular);
    expect(r.self).toBe("[circular]");
  });
});
