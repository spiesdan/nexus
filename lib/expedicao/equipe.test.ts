import { describe, expect, it } from "vitest";

import { camposDeEquipeFaltando, mensagemEquipeFaltando } from "./equipe";

describe("equipe mínima para publicar a carga", () => {
  it("sem motorista e sem placa, cobra só o motorista", () => {
    expect(camposDeEquipeFaltando({ motorista_nome: null })).toEqual(["motorista_nome"]);
  });

  it("placa vazia não é pendência", () => {
    expect(camposDeEquipeFaltando({ motorista_nome: "João" })).toEqual([]);
  });

  it("só espaço não é texto: motorista ausente", () => {
    expect(camposDeEquipeFaltando({ motorista_nome: "   " })).toEqual(["motorista_nome"]);
  });

  it("texto legado não vazio passa (não exige formato novo nem UUID)", () => {
    expect(camposDeEquipeFaltando({ motorista_nome: "João" })).toEqual([]);
  });

  it("a mensagem diz o próximo passo e não fala de placa", () => {
    const msg = mensagemEquipeFaltando();
    expect(msg).toContain("motorista");
    expect(msg).not.toContain("placa");
    expect(msg).toContain("publique de novo");
  });
});
