import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const DASHBOARD = fs.readFileSync(
  path.join(RAIZ, "app", "app", "indicadores", "_dashboard.tsx"),
  "utf8",
);

/**
 * Regressão do achado da auditoria de aceite (§100): o widget de Positivação
 * pintava a legenda com hex literal em `style` inline, reprovando a varredura
 * de rotas em /app, /app/indicadores e /app/metrics. As séries devem consumir
 * os tokens oficiais de gráfico (`--color-chart-1..4`), nunca um literal.
 */
describe("Indicadores — cores do widget de Positivação usam tokens", () => {
  it("nenhum hex literal em style inline no painel", () => {
    const estilosInline = [...DASHBOARD.matchAll(/style=\{\{([\s\S]*?)\}\}/g)];
    expect(estilosInline.length).toBeGreaterThan(0);
    for (const [, corpo] of estilosInline) {
      expect(corpo, `style inline com hex: ${corpo?.slice(0, 80)}`).not.toMatch(
        /#[0-9a-f]{3,8}\b/i,
      );
    }
  });

  it("as quatro séries de Positivação apontam para os tokens --color-chart-1..4", () => {
    const bloco = /const CORES_POSITIVACAO = \[([\s\S]*?)\];/.exec(DASHBOARD)?.[1] ?? "";
    expect(bloco.match(/var\(--color-chart-\d\)/g)).toEqual([
      "var(--color-chart-1)",
      "var(--color-chart-2)",
      "var(--color-chart-3)",
      "var(--color-chart-4)",
    ]);
    expect(bloco).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
