import { describe, expect, it } from "vitest";

import { chaveDaGrafia, grafiaDeExibicao } from "./grafia";

/**
 * A chave que a tela e o SQL usam para agrupar. Estes casos são os da spec e
 * da auditoria (14 grafias para 3 motoristas); o teste de banco compara o
 * resultado com `fn_frota_chave_grafia` para as duas implementações não
 * divergirem em silêncio.
 */
describe("chaveDaGrafia", () => {
  it("caixa e espaços não criam pessoas diferentes", () => {
    expect(chaveDaGrafia("Bill")).toBe("bill");
    expect(chaveDaGrafia("BILL")).toBe("bill");
    expect(chaveDaGrafia("  bill  ")).toBe("bill");
  });

  it("pontuação vira separador, não cola palavras", () => {
    expect(chaveDaGrafia("GABRIEL -JB")).toBe("gabriel jb");
    expect(chaveDaGrafia("GABRIEL JB")).toBe("gabriel jb");
  });

  it("acento não separa João de Joao", () => {
    expect(chaveDaGrafia("João")).toBe("joao");
    expect(chaveDaGrafia("Joao")).toBe("joao");
  });

  it("grafias diferentes continuam diferentes — a decisão é humana", () => {
    expect(chaveDaGrafia("canoinhas")).not.toBe(chaveDaGrafia("CANOINHAS JB"));
  });

  it("vazio, só pontuação e nulo não têm chave", () => {
    expect(chaveDaGrafia(null)).toBeNull();
    expect(chaveDaGrafia("   ")).toBeNull();
    expect(chaveDaGrafia("---")).toBeNull();
  });

  it("a exibição preserva o nome do cadastro", () => {
    expect(grafiaDeExibicao("  João   Silva ")).toBe("João Silva");
  });
});
