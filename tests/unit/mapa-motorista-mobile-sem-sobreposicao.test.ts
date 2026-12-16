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
 * Medido em 390x844 com o componente real (`ModoMotorista`, `imersivo=false`):
 * o wrapper do mapa era `sticky top-0 z-10` em todos os tamanhos; ao rolar, o
 * mapa (24..362) cobria "Rota de hoje", "0/ 8 entregas" e o endereço da parada.
 * Em `lg+` o sticky continua igual (desktop preservado); abaixo de `lg` o mapa
 * entra no fluxo normal e rola junto com a página (`lg:sticky lg:top-0 lg:z-10`).
 */
function wrapperDoMapaNoPainel(fonte: string): string {
  const m = fonte.match(
    /<div\s+className="([^"]+)"\s*>\s*\{mapa\("40dvh",\s*false\)\}\s*<\/div>/,
  );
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
    expect(classe, "wrapper do mapa no bloco if (!imersivo) não encontrado").not.toBe("");
    expect(stickySoEmLg(classe), `classes do wrapper: ${classe}`).toBe(true);
  });

  it("MUTAÇÃO: o wrapper antigo (`sticky top-0 z-10`) reprova", () => {
    const antigo = wrapperDoMapaNoPainel(
      `      <div className="mx-auto max-w-xl space-y-3.5 pb-8">
        <div className="sticky top-0 z-10">{mapa("40dvh", false)}</div>
        {cartoes}
      </div>`,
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
