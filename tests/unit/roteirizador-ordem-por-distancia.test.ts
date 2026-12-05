import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A ORDEM DE ENTREGA SAI POR DISTÂNCIA A PARTIR DA BASE.
 *
 * Decisão do BOSS em 05/12/2026: o botão primário do roteirizador ordena pela
 * distância da base (perto → longe); o TSP/“caminho mais curto” continua
 * existindo como opção explícita em “Outras formas de calcular”.
 *
 * O gate é de CÓDIGO-FONTE de propósito: a ordem em si é calculada no servidor
 * (modo `distancia`, testado nas rotas); aqui o que pode regredir em silêncio é
 * o botão primário voltar a chamar `tsp` — e aí toda carga nova volta a sair em
 * caminho mais curto sem ninguém perceber.
 */
const RAIZ = process.cwd();
const FONTE = readFileSync(join(RAIZ, "app/app/expedicao/[id]/_roteirizador.tsx"), "utf8");

function blocoPrimario(fonte: string): string {
  const inicio = fonte.indexOf("Calcular a ordem");
  const fim = fonte.indexOf("Outras formas de calcular");
  expect(inicio, "o passo 2 do roteirizador sumiu").toBeGreaterThan(-1);
  expect(fim, "o recolhido das outras formas sumiu").toBeGreaterThan(inicio);
  return fonte.slice(inicio, fim);
}

function blocoDasOutrasFormas(fonte: string): string {
  const inicio = fonte.indexOf("Outras formas de calcular");
  const fim = fonte.indexOf("Geocodificar endereços", inicio);
  expect(inicio).toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(inicio);
  return fonte.slice(inicio, fim);
}

describe("roteirizador — ordem por distância a partir da base", () => {
  it("o botão primário chama o modo distancia", () => {
    const primario = blocoPrimario(FONTE);
    expect(primario).toContain('otimizar("distancia")');
    expect(primario).not.toContain('otimizar("tsp")');
  });

  it("o TSP continua explícito em Outras formas de calcular", () => {
    const outras = blocoDasOutrasFormas(FONTE);
    expect(outras).toContain('otimizar("tsp")');
    expect(outras).toContain("Caminho mais curto (TSP)");
  });

  it("o selo do cálculo diz o modo por extenso", () => {
    expect(FONTE).toContain('t("por distância a partir da base")');
    expect(FONTE).toContain('t("caminho mais curto")');
  });

  it("MUTAÇÃO: voltar o primário para tsp reprova", () => {
    const mutado = FONTE.replace(
      'onClick={() => void otimizar("distancia")}',
      'onClick={() => void otimizar("tsp")}',
    );
    const primario = blocoPrimario(mutado);
    expect(primario).not.toContain('otimizar("distancia")');
    expect(primario).toContain('otimizar("tsp")');
  });
});
