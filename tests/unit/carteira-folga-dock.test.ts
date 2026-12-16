import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const componente = fs.readFileSync(
  path.join(RAIZ, "components/contacts/CarteiraClientes.tsx"),
  "utf8",
);

/**
 * A FOLGA DO DOCK NA CARTEIRA (F2a).
 *
 * Medido em 390×844 com 26 clientes (`has_more=true`): no scroll máximo o
 * botão "Carregar mais" ficava 100% atrás do dock fixo (800..844 contra dock
 * 787..844; `elementFromPoint` no centro devolvia o dock) e o "Abrir ficha"
 * do último card também. O espaçador precisa ficar DENTRO do fluxo rolável,
 * depois do botão, e cobrir a altura do dock + `safe-area-inset-bottom`.
 */
describe("carteira — folga para o dock no mobile", () => {
  it("o espaçador entra no fluxo de rolagem depois da lista/botão", () => {
    expect(componente).toContain('data-testid="carteira-folga-dock"');
    expect(componente).toContain('className="h-24 lg:hidden"');
    expect(componente).toContain('height: "calc(6rem + env(safe-area-inset-bottom))"');
    // O espaçador acompanha o breakpoint do dock (`MobileDock` é lg:hidden).
    const dock = fs.readFileSync(
      path.join(RAIZ, "components/shell/MobileDock.tsx"),
      "utf8",
    );
    expect(dock).toContain("lg:hidden");
  });

  it("a folga vem depois do botão Carregar mais no JSX", () => {
    const posBotao = componente.indexOf('t("Carregar mais")');
    const posFolga = componente.indexOf('data-testid="carteira-folga-dock"');
    expect(posBotao).toBeGreaterThan(0);
    expect(posFolga).toBeGreaterThan(posBotao);
  });
});
