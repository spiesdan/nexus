import { describe, expect, it } from "vitest";

import {
  ehAgenteDeIA,
  hashCanonicoDeArgs,
  redigirArgsParaAuditoria,
  redigirTextoParaAuditoria,
  sanitizarErroParaAuditoria,
} from "./regras";

describe("B-7 — regras puras", () => {
  it("hash canônico é determinístico, muda com os args e não depende da ordem das chaves", () => {
    const a = { b: 1, a: { y: 2, x: 1 } };
    const b = { a: { x: 1, y: 2 }, b: 1 };
    expect(hashCanonicoDeArgs(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashCanonicoDeArgs(a)).toBe(hashCanonicoDeArgs(b));
    expect(hashCanonicoDeArgs({ ...a, b: 2 })).not.toBe(hashCanonicoDeArgs(a));
  });

  it("redige chaves sensíveis/PII e PII embutida em valores, sem mutar a entrada", () => {
    const original = {
      telefone: "+55 11 99999-8888",
      email: "pessoa@example.test",
      nome_cliente: "Maria Silva",
      nested: {
        cpf: "123.456.789-00",
        cnpj: "12.345.678/0001-90",
        mensagem: "segredo-body",
        itens: [{ note: "texto pessoal" }],
      },
      query: "buscar por 123.456.789-00 e pessoa@example.test",
      duracao_ms: 120,
      status: "ok",
    };
    const copia = JSON.parse(JSON.stringify(original));
    const saida = redigirArgsParaAuditoria(original);
    expect(original).toEqual(copia);
    const texto = JSON.stringify(saida);
    for (const proibido of [
      "99999-8888",
      "pessoa@example.test",
      "Maria Silva",
      "123.456.789-00",
      "12.345.678/0001-90",
      "segredo-body",
      "texto pessoal",
    ]) {
      expect(texto, proibido).not.toContain(proibido);
    }
    expect(saida.telefone).toBe("[redacted]");
    expect(saida.email).toBe("[redacted]");
    expect(saida.nome_cliente).toBe("[redacted]");
    expect(saida.duracao_ms).toBe(120);
    expect(saida.status).toBe("ok");
    expect(saida.query).toContain("[CPF]");
    expect(saida.query).toContain("[EMAIL]");
  });

  it("neutraliza chaves de protótipo e respeita o limite de profundidade/itens", () => {
    const comProto = JSON.parse('{"__proto__":{"polluted":true},"constructor":"x","ok":1}');
    const saida = redigirArgsParaAuditoria(comProto);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(saida.ok).toBe(1);
    expect(Object.keys(saida)).not.toContain("__proto__");
    let fundo: Record<string, unknown> = { fim: "x" };
    for (let i = 0; i < 10; i += 1) fundo = { filho: fundo };
    expect(JSON.stringify(redigirArgsParaAuditoria(fundo))).toContain("[truncated]");
    const muitos = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i]));
    expect(redigirArgsParaAuditoria(muitos)).toEqual({ valor: "[truncated]" });
  });

  it("trunca texto >500 depois de redigir e sanitiza erro sem PII", () => {
    const texto = `${"a".repeat(450)} pessoa@example.test ${"b".repeat(100)}`;
    const redigido = redigirTextoParaAuditoria(texto);
    expect(redigido.length).toBeLessThanOrEqual(520);
    expect(redigido).toContain("[EMAIL]");
    expect(redigido).toContain("[truncated]");
    const erro = sanitizarErroParaAuditoria(new Error("falha com 123.456.789-00"));
    expect(erro).not.toContain("123.456.789-00");
    expect(erro).toContain("[CPF]");
  });

  it("ator de IA é ai_agent ou papel ai_operator", () => {
    expect(ehAgenteDeIA({ type: "ai_agent" }, "agent")).toBe(true);
    expect(ehAgenteDeIA({ type: "user" }, "ai_operator")).toBe(true);
    expect(ehAgenteDeIA({ type: "user" }, "manager")).toBe(false);
    expect(ehAgenteDeIA(null, "agent")).toBe(false);
  });
});
