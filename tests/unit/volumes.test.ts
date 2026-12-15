import { describe, expect, it } from "vitest";

import { somarVolumes } from "@/lib/comercial/volumes";

describe("somarVolumes", () => {
  it("soma as quantidades dos itens", () => {
    expect(
      somarVolumes(Array.from({ length: 11 }, () => ({ quantidade: 1 }))),
    ).toBe(11);
    expect(somarVolumes([{ quantidade: 2 }, { quantidade: 3 }])).toBe(5);
  });

  it("pedido sem itens dá zero", () => {
    expect(somarVolumes([])).toBe(0);
  });

  it("ignora nulo, negativo e não numérico sem quebrar a soma", () => {
    expect(
      somarVolumes([
        { quantidade: 4 },
        { quantidade: null },
        { quantidade: undefined },
        {},
        { quantidade: -3 },
        { quantidade: "7" as unknown as number },
        { quantidade: Number.NaN },
        { quantidade: Number.POSITIVE_INFINITY },
        { quantidade: 2 },
      ]),
    ).toBe(6);
  });
});
