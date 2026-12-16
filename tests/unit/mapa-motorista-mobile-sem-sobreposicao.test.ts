import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const MOTORISTA = fs.readFileSync(
  path.join(RAIZ, "app/app/expedicao/[id]/_motorista.tsx"),
  "utf8",
);

/**
 * O MAPA DO PAINEL NÃO PODE COBRIR OS TEXTOS NO CELULAR.
 *
 * O redesenho trocou o painel antigo (mapa sticky + cartões rolando) por uma
 * cabine em cartão limitado; o `lg:sticky` fica só no wrapper da cabine não
 * imersiva, nunca no mobile. A varredura extrai a classe do wrapper do mapa no
 * ramo `imersivo ? ... : ...` e exige que qualquer sticky seja prefixado por
 * `lg:`. Em `imersivo` o mapa continua `absolute inset-0` em tela cheia.
 */
function wrapperDoMapaNoPainel(fonte: string): string {
  const m = fonte.match(/\?\s*"h-full w-full"\s*:\s*"([^"]+)"/);
  return m?.[1] ?? "";
}

function tokensDeClasse(classe: string): string[] {
  return classe.split(/\s+/).filter(Boolean);
}

function stickySoEmLg(classe: string): boolean {
  const tokens = tokensDeClasse(classe);
  const temStickySemPrefixo = tokens.some(
    (t) => t === "sticky" || t === "top-0" || t === "z-10",
  );
  return (
    !temStickySemPrefixo &&
    tokens.includes("lg:sticky") &&
    tokens.includes("lg:top-0") &&
    tokens.includes("lg:z-10")
  );
}

describe("modo motorista — mapa do painel não cobre os textos no mobile", () => {
  it("o wrapper do mapa é sticky só a partir de lg", () => {
    const classe = wrapperDoMapaNoPainel(MOTORISTA);
    expect(classe, "wrapper do painel não imersivo não encontrado").not.toBe("");
    expect(stickySoEmLg(classe), `classes do wrapper: ${classe}`).toBe(true);
  });

  it("MUTAÇÃO: o wrapper antigo (`sticky top-0 z-10`) reprova", () => {
    const antigo = wrapperDoMapaNoPainel(
      'const classes = imersivo ? "h-full w-full" : "sticky top-0 z-10";',
    );
    expect(antigo).toBe("sticky top-0 z-10");
    expect(stickySoEmLg(antigo)).toBe(false);
  });

  it("o modo imersivo do entregador continua em tela cheia (mapa 100%, absolute)", () => {
    expect(MOTORISTA).toContain('<div className="absolute inset-0">{mapa("100%", true)}</div>');
    // O mapa preserva o próprio stacking context (MapLibre) no contêiner.
    const mapaRota = fs.readFileSync(
      path.join(RAIZ, "app/app/expedicao/[id]/_mapa-rota.tsx"),
      "utf8",
    );
    expect(mapaRota).toContain("relative isolate z-0 overflow-hidden");
  });
});
