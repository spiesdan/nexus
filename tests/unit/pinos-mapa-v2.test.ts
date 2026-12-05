import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  agruparParadas,
  ALVO_TOQUE_PX,
  celulaDoAgrupamento,
  contraste,
  CORES,
  type EstadoDoPino,
  htmlDoAgrupamento,
  htmlDoMotorista,
  htmlDoPino,
  ORDEM_DA_LEGENDA,
  PINOS,
  rumoEntre,
  ZOOM_MAXIMO_AGRUPAMENTO,
} from "@/lib/rotas/pinos";

/**
 * PINOS v2 — os números que o dono pediu, calculados e não olhados.
 *
 * A spec (`Shared/nexus-rotas/pinos-v2.md`) existe porque o pino antigo
 * dependia SÓ de cor: verde e âmbar davam 3,19–3,30:1 com o número branco
 * (abaixo de 4,5 do WCAG AA), o roxo da fila confundia com o azul da próxima,
 * e "sem coordenada" × "aproximado" usavam o mesmo tracejado. O desenho novo
 * é do dono; este arquivo é o gate que impede a próxima edição de desfazê-lo
 * em silêncio.
 *
 * O contraste é CALCULADO por luminância relativa (WCAG 2.x). O valor não sai
 * de CSS, de print nem de olho — sai do mesmo token que o render importa.
 */

const RAIZ = process.cwd();
const MAPA = join(RAIZ, "app/app/expedicao/[id]/_mapa-rota.tsx");
const fonteDoMapa = readFileSync(MAPA, "utf8");

function semComentario(texto: string): string {
  return texto
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const CODIGO = semComentario(fonteDoMapa);

describe("pinos v2 — contraste medido por luminância", () => {
  it("todo estado passa 4,5:1 com o texto do pino", () => {
    const medidas: string[] = [];
    for (const estado of Object.keys(PINOS) as EstadoDoPino[]) {
      const valor = contraste(PINOS[estado].cor, CORES.textoDoPino);
      medidas.push(`${estado}=${valor.toFixed(2)}`);
      expect(
        valor,
        `${estado} (${PINOS[estado].cor}) tem ${valor.toFixed(2)}:1 com o texto — abaixo de 4,5`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    // A saída vai para o relato do PR: número medido, não adjetivo.
    expect(medidas.join(" · ")).toMatch(/pendente=7\.|proxima=5\.|atendimento=5\./);
  });

  it("o selo '~' e o pino vazado também têm texto legível", () => {
    expect(contraste(CORES.aproximadoTexto, CORES.aproximadoFundo)).toBeGreaterThanOrEqual(4.5);
    expect(contraste(CORES.semCoordenadaTexto, CORES.semCoordenadaFundo)).toBeGreaterThanOrEqual(
      4.5,
    );
    // Branco no fundo do selo é o número (entregue/problema), não texto de 13px.
    expect(contraste(CORES.seloTexto, CORES.seloFundo)).toBeGreaterThanOrEqual(4.5);
  });

  it("a cor sai de UM lugar: o render importa os tokens e não tem hex solto", () => {
    expect(fonteDoMapa).toContain('from "@/lib/rotas/pinos"');
    expect(CODIGO).not.toMatch(/COR_ESTADO/);
    expect(CODIGO, "nenhum #hex no JSX/render — só em lib/rotas/pinos.ts").not.toMatch(
      /#[0-9a-fA-F]{3,8}\b/,
    );
  });
});

describe("pinos v2 — estado sem depender de cor", () => {
  it("cada estado tem o seu símbolo", () => {
    expect(PINOS.entregue.simbolo).toBe("✓");
    expect(PINOS.problema.simbolo).toBe("!");
    expect(PINOS.pendente.simbolo).not.toBe("✓");
    expect(PINOS.proxima.simbolo).not.toBe("!");
    // A ordem da legenda apresenta os cinco, do que manda ao que passou.
    expect(new Set(ORDEM_DA_LEGENDA)).toEqual(new Set(Object.keys(PINOS)));
  });

  it("a próxima é a MAIOR e a primeira no empilhamento", () => {
    expect(PINOS.proxima.tamanho).toBe(40);
    for (const estado of Object.keys(PINOS) as EstadoDoPino[]) {
      if (estado === "proxima") continue;
      expect(PINOS.proxima.tamanho).toBeGreaterThan(PINOS[estado].tamanho);
      expect(PINOS.proxima.prioridade).toBeGreaterThan(PINOS[estado].prioridade);
    }
    expect(PINOS.proxima.pulso).toBe(true);
    expect(PINOS.atendimento.anelDuplo).toBe(true);
    // O selecionado por clique vem à frente até da próxima.
    expect(
      htmlDoPino({ estado: "proxima", numero: 8, titulo: "Próxima", destaque: true }),
    ).toContain("z-index:90");
    expect(
      htmlDoPino({ estado: "pendente", numero: 4, titulo: "Selecionada", selecionado: true }),
    ).toContain("z-index:100");
  });

  it("entregue e problema levam o número no selo; o ✓/! fica no pino", () => {
    const entregue = htmlDoPino({ estado: "entregue", numero: 10, titulo: "Parada 10" });
    expect(entregue).toContain("✓");
    expect(entregue).toContain(">10</span>");
    const problema = htmlDoPino({ estado: "problema", numero: 11, titulo: "Parada 11" });
    expect(problema).toContain("!");
    expect(problema).toContain(">11</span>");
  });

  it("'sem coordenada' e 'aproximado' diferem em FORMA e em texto", () => {
    const sem = htmlDoPino({
      estado: "pendente",
      numero: 3,
      titulo: "Sem coordenada",
      semCoordenada: { municipio: "Canoinhas" },
    });
    const aproximado = htmlDoPino({
      estado: "pendente",
      numero: 17,
      titulo: "Pino aproximado",
      precisao: "aproximada",
    });
    // Forma: vazado tracejado com "?" × pino cheio com selo "~".
    expect(sem).toContain("dashed");
    expect(sem).toContain(">?</span>");
    expect(sem).toContain("Canoinhas");
    expect(aproximado).not.toContain("dashed");
    expect(aproximado).not.toContain(">?</span>");
    expect(aproximado).toContain("~");
    // Texto: a tela diz "Sem coordenada" × "Pino aproximado" (legenda e lista).
    expect(fonteDoMapa).toContain('t("Pino aproximado")');
    expect(fonteDoMapa).toContain('t("Sem coordenada")');
  });
});

describe("pinos v2 — alvo de toque e pulso", () => {
  it("o marcador reserva 44×44 no DOM, com a ponta no rodapé", () => {
    for (const estado of Object.keys(PINOS) as EstadoDoPino[]) {
      const html = htmlDoPino({ estado, numero: 1, titulo: "Parada 1" });
      expect(html, `${estado} não reserva 44px de largura`).toContain(`width:${ALVO_TOQUE_PX}px`);
      expect(html).toContain(`data-alvo="${ALVO_TOQUE_PX}"`);
      // A gota é ancorada embaixo: a ponta é o endereço.
      expect(html).toContain("bottom:0");
    }
    const motorista = htmlDoMotorista("Você está aqui", 90);
    expect(motorista).toContain(`width:${ALVO_TOQUE_PX}px`);
    expect(motorista).toContain("rotate(90deg)");
  });

  it("o pulso respeita prefers-reduced-motion: reduce", () => {
    const css = readFileSync(join(RAIZ, "lib/rotas/pinos.ts"), "utf8");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toMatch(/prefers-reduced-motion[\s\S]{0,120}animation:\s*none/);
  });

  it("o motorista é círculo branco com seta, não pino da rota", () => {
    const html = htmlDoMotorista("Você está aqui", 0);
    expect(html).toContain(CORES.motoristaFundo);
    expect(html).toContain(CORES.motoristaBorda);
    expect(html).toContain("border-bottom:12px solid");
    expect(html).not.toContain("data-pino");
  });
});

describe("pinos v2 — agrupamento", () => {
  const paradas = Array.from({ length: 28 }, (_, i) => ({
    chave: `p${i + 1}`,
    // Célula pequena: todas no mesmo quarteirão para o grupo existir.
    lat: -26.177 + i * 0.00005,
    lng: -50.39 + i * 0.00005,
    estado: (i === 0 ? "proxima" : i % 5 === 0 ? "entregue" : "pendente") as EstadoDoPino,
  }));

  it("agrupa só em zoom ≤ 10", () => {
    expect(ZOOM_MAXIMO_AGRUPAMENTO).toBe(10);
    expect(celulaDoAgrupamento(10)).toBeGreaterThan(0);
    const longe = agruparParadas(paradas, 10);
    expect(longe.grupos.reduce((s, g) => s + g.quantidade, 0)).toBeGreaterThan(1);
    const perto = agruparParadas(paradas, 11);
    expect(perto.grupos).toEqual([]);
    expect(perto.soltas).toHaveLength(paradas.length);
  });

  it("nunca engole a próxima", () => {
    const { soltas, grupos } = agruparParadas(paradas, 8);
    expect(soltas.map((p) => p.chave)).toContain("p1");
    expect(grupos.some((g) => g.chave === "p1")).toBe(false);
    // E a selecionada também não some dentro de um grupo.
    const comSelecionada = agruparParadas(paradas, 8, new Set(), "p7");
    expect(comSelecionada.soltas.map((p) => p.chave)).toContain("p7");
  });

  it("estado filtrado não entra no desenho", () => {
    const { soltas, grupos } = agruparParadas(paradas, 8, new Set<EstadoDoPino>(["pendente"]));
    expect(soltas.every((p) => p.estado !== "pendente")).toBe(true);
    expect(grupos.every((g) => g.piorEstado !== "pendente")).toBe(true);
    // 1 próxima + 5 entregues = 6 paradas visíveis; o resto fica fora.
    const agrupadas = grupos.reduce((s, g) => s + g.quantidade, 0);
    expect(soltas.length + agrupadas).toBe(6);
  });

  it("o grupo mostra a contagem e a cor do pior estado", () => {
    const html = htmlDoAgrupamento(28, PINOS.problema.cor, "28 paradas nesta área");
    expect(html).toContain(">28</span>");
    expect(html).toContain(PINOS.problema.cor);
    expect(html).toContain(`data-alvo="${ALVO_TOQUE_PX}"`);
  });
});

describe("pinos v2 — rumo do motorista", () => {
  it("calcula o rumo do deslocamento e não inventa direção parado", () => {
    expect(rumoEntre({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(0);
    expect(rumoEntre({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(90);
    expect(rumoEntre({ lat: -1, lng: 0 }, { lat: 0, lng: 0 })).toBeCloseTo(0);
    expect(rumoEntre({ lat: -26.1, lng: -50.2 }, { lat: -26.1, lng: -50.2 })).toBeNull();
  });
});
