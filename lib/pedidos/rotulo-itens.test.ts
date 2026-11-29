import { describe, expect, it } from "vitest";

import { rotuloDeItens, rotuloItensEUnidades } from "./rotulo-itens";

const t = (texto: string) => texto;

describe("rótulo de itens do pedido", () => {
  it("um item é singular", () => {
    expect(rotuloDeItens(1, t)).toBe("1 item");
  });

  it("zero e dois são plural", () => {
    expect(rotuloDeItens(0, t)).toBe("0 itens");
    expect(rotuloDeItens(2, t)).toBe("2 itens");
  });

  it("o rodapé mostra item no singular e mantém as unidades", () => {
    expect(rotuloItensEUnidades(1, 2, t)).toBe("1 item · 2 un");
    expect(rotuloItensEUnidades(3, 5, t)).toBe("3 itens · 5 un");
  });

  it("quantidade negativa não vira rótulo negativo", () => {
    expect(rotuloItensEUnidades(-1, -2, t)).toBe("0 itens · 0 un");
  });
});
