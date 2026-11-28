import { describe, expect, it } from "vitest";

import { camposDeEquipeFaltando, mensagemEquipeFaltando } from "./equipe";

describe("equipe mínima para publicar a carga", () => {
  it("sem motorista e sem placa, nomeia os dois", () => {
    expect(camposDeEquipeFaltando({ motorista_nome: null, placa: "" })).toEqual([
      "motorista_nome",
      "placa",
    ]);
  });

  it("só espaço não é texto: motorista ausente", () => {
    expect(camposDeEquipeFaltando({ motorista_nome: "   ", placa: "ABC1234" })).toEqual([
      "motorista_nome",
    ]);
  });

  it("texto legado não vazio passa (não exige formato novo nem UUID)", () => {
    expect(camposDeEquipeFaltando({ motorista_nome: "João", placa: "ABC-1234" })).toEqual([]);
  });

  it("a mensagem diz o próximo passo", () => {
    const msg = mensagemEquipeFaltando(["motorista_nome", "placa"]);
    expect(msg).toContain("motorista");
    expect(msg).toContain("placa");
    expect(msg).toContain("publique de novo");
  });
});
