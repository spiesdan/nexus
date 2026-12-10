/**
 * O CENÁRIO DO TETO NÃO PODE ENVELHECER EM SILÊNCIO.
 *
 * A spec e2e de `capacidades-do-agente` só roda na suíte critical. Quando o
 * teto subiu de 30 para 31 e o pacote "Atender" ganhou `crm_daily_report`, a
 * conta presa em "8 + 24" deixou de estourar por 1 e passou a estourar por 2 —
 * a recusa continuou correta, mas o texto da tela e o pressuposto de "desligar
 * uma capacidade libera a vaga" quebraram só no push da main.
 *
 * Depois veio o pacote fiscal: com 27 no "Atender", o cenário passou a estourar
 * por 4. O defeito era o número fixo, não o código fiscal.
 *
 * Este gate roda no `verify` (PR) e calcula a MESMA união que o e2e usa contra
 * o catálogo real. Ele não prende seed nem pacote em literal: o seed é o que
 * falta para a união ficar em teto + 1, e a margem tem de ser reequilibrada de
 * propósito quando o catálogo mudar.
 */
import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { TETO_TOOLS_POR_AGENTE } from "@/lib/mcp/tools/selecao-por-pacote";

import {
  CENARIO,
  PACOTE_DO_CENARIO,
  TOOLS_DO_SEED,
  cenarioDoTeto,
  montarCenario,
} from "../e2e/helpers/capacidades-cenario";

describe("cenário do teto de capacidades", () => {
  it("controle positivo: catálogo, seed e pacote existem", () => {
    expect(TOOL_CATALOG.length).toBeGreaterThan(10);
    expect(TOOLS_DO_SEED.length).toBeGreaterThan(0);
    expect(TETO_TOOLS_POR_AGENTE).toBeGreaterThan(0);
    expect(PACOTE_DO_CENARIO).toBe("atender");
  });

  it("as capacidades do seed ficam FORA do pacote do cenário", () => {
    const doPacote = new Set(
      TOOL_CATALOG.filter((t) => t.pacotes.includes(PACOTE_DO_CENARIO)).map((t) => t.name),
    );
    const dentro = TOOLS_DO_SEED.filter((n) => doPacote.has(n));
    expect(
      dentro,
      "se uma capacidade do seed estiver dentro do pacote, a união deixa de ser a soma",
    ).toEqual([]);
  });

  it("o seed é derivado: é exatamente o que falta para a união ficar em teto + 1", () => {
    const c = cenarioDoTeto();
    expect(c.seed, JSON.stringify(c)).toBe(c.teto + 1 - c.pacote);
    expect(new Set(TOOLS_DO_SEED).size, "seed com nome repetido soma menos").toBe(c.seed);
    expect(c.uniao, JSON.stringify(c)).toBe(c.teto + 1);
  });

  it("o cenário estoura o teto por exatamente 1 vaga", () => {
    const c = cenarioDoTeto();
    expect(c.excedente, JSON.stringify(c)).toBe(1);
  });

  it("desligar a capacidade escolhida do seed deixa exatamente no teto", () => {
    const c = cenarioDoTeto();
    expect(c.semUma, JSON.stringify(c)).toBe(c.teto);
    expect(TOOLS_DO_SEED).toContain(c.capacidadeDesligada);
  });

  it("o mesmo cenário montado com o catálogo real não muda entre chamadas", () => {
    expect(cenarioDoTeto()).toEqual(CENARIO);
  });

  it("reprova com mensagem explícita quando não há margem para o seed", () => {
    // Catálogo sintético: o pacote sozinho já passa do teto.
    const catalogo = Array.from({ length: 4 }, (_, i) => ({
      name: `sintetica_${i}`,
      risco: "seguro" as const,
      pacotes: [PACOTE_DO_CENARIO],
    }));
    expect(() => montarCenario(catalogo, PACOTE_DO_CENARIO, 3)).toThrow(/já ocupa 4 de 3/);
  });

  it("reprova com mensagem explícita quando faltam capacidades fora do pacote", () => {
    const catalogo = [
      { name: "sintetica_pacote", risco: "seguro" as const, pacotes: [PACOTE_DO_CENARIO] },
      { name: "sintetica_fora", risco: "seguro" as const, pacotes: [] },
    ];
    // teto 10 exige seed de 10 para união 11, mas só 1 existe fora do pacote.
    expect(() => montarCenario(catalogo, PACOTE_DO_CENARIO, 10)).toThrow(
      /precisa de 10 capacidade\(s\) fora do pacote/,
    );
  });
});
