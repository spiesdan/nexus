/**
 * O `x-opencode-session` é estável, não é segredo e não carrega a chave.
 */
import { describe, expect, it } from "vitest";

import { cabecalhosDoOpenCode, sessaoDoOpenCode } from "./opencode";

describe("sessaoDoOpenCode", () => {
  it("é estável por chave e muda entre chaves", () => {
    expect(sessaoDoOpenCode("chave-a")).toBe(sessaoDoOpenCode("chave-a"));
    expect(sessaoDoOpenCode("chave-a")).not.toBe(sessaoDoOpenCode("chave-b"));
  });

  it("não contém a chave e tem 16 hex", () => {
    const chave = "sk-fake-da-go-123";
    const sessao = sessaoDoOpenCode(chave);
    expect(sessao).toMatch(/^[0-9a-f]{16}$/);
    expect(sessao).not.toContain(chave);
    expect(cabecalhosDoOpenCode(chave)).toEqual({ "x-opencode-session": sessao });
  });
});
