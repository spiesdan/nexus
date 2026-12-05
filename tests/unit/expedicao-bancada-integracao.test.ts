import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  BancadaRota,
  type ParadaDaBancada,
} from "@/app/app/expedicao/[id]/_bancada-rota";

/**
 * A BANCADA ENTROU NA PÁGINA DE ROTA — e a página não voltou a ser uma coluna.
 *
 * O componente `_bancada-rota.tsx` já nasceu testado (lista↔mapa, precisão,
 * fonte do cálculo, recolher e Lista/Mapa no celular). O que este arquivo
 * prende é a INTEGRAÇÃO: a página usa a bancada com a mesma seleção, o mapa
 * vive dentro do slot (não é desmontado ao esconder), os botões da página
 * entram por `acoes` e a reordenação continua existindo.
 *
 * É estático de propósito: o comportamento do componente é medido no teste
 * dele (`bancada-rota.test.tsx`); aqui o risco é a fiação — alguém reintroduzir
 * a lista antiga, duplicar a seleção ou envolver o mapa num grid de coluna.
 */
const RAIZ = process.cwd();
const ROTEIRIZADOR = readFileSync(
  join(RAIZ, "app/app/expedicao/[id]/_roteirizador.tsx"),
  "utf8",
);
const BANCADA = readFileSync(join(RAIZ, "app/app/expedicao/[id]/_bancada-rota.tsx"), "utf8");

describe("integração da bancada na página de rota", () => {
  it("a página importa e usa a bancada com a MESMA seleção do mapa", () => {
    expect(ROTEIRIZADOR).toMatch(/import \{[^}]*BancadaRota[^}]*\} from "\.\/_bancada-rota"/);
    const uso = ROTEIRIZADOR.slice(ROTEIRIZADOR.indexOf("<BancadaRota"), ROTEIRIZADOR.indexOf("<BancadaRota") + 8000);
    expect(uso).toMatch(/paradas=\{pontosMapa\}/);
    expect(uso).toMatch(/selecionada=\{paradaEfetiva\}/);
    expect(uso).toMatch(/aoSelecionar=\{setParadaSelecionada\}/);
    expect(uso).toMatch(/acoes=\{/);
  });

  it("o mapa vive dentro do slot e não é desmontado ao esconder", () => {
    expect(ROTEIRIZADOR).toMatch(/<BancadaRota[\s\S]{0,600}mapa=\{/);
    expect(ROTEIRIZADOR).toMatch(/<MapaRota/);
    // O estado antigo do mapa (montar/desmontar por botão da página) saiu: a
    // bancada alterna por CSS, mantendo o MapLibre montado e o enquadramento.
    expect(ROTEIRIZADOR).not.toMatch(/mapaAberto/);
    const altura = /altura="([^"]+)"/.exec(ROTEIRIZADOR)?.[1] ?? "";
    expect(Number(/(\d+)vh/.exec(altura)?.[1] ?? 0)).toBeGreaterThanOrEqual(50);
  });

  it("a lista fica entre 320 e 416 px no desktop e é recolhível", () => {
    expect(BANCADA).toMatch(/lg:grid-cols-\[minmax\(20rem,26rem\)_minmax\(0,1fr\)\]/);
    expect(BANCADA).toMatch(/aria-expanded=\{!recolhida\}/);
    expect(BANCADA).toMatch(/aria-controls="bancada-lista"/);
    expect(BANCADA).toMatch(/Recolher lista/);
    expect(BANCADA).toMatch(/Mostrar lista/);
  });

  it("no celular a alternância é por botão e o mapa continua montado", () => {
    expect(BANCADA).toMatch(/lg:hidden/);
    expect(BANCADA).toMatch(/Lista/);
    expect(BANCADA).toMatch(/Mapa/);
    // A vista é estado de CSS (`hidden lg:flex` no mapa), não renderização condicional
    // do slot: o mapa continua montado ao voltar para a lista.
    expect(BANCADA).toMatch(/vista === "lista" && "hidden lg:flex"/);
  });

  it("a primeira parada nasce selecionada: as ações não dependem de clique", () => {
    expect(ROTEIRIZADOR).toMatch(/paradaSelecionada \?\? paradasOrdenadas\[0\]\?\.chave/);
    expect(ROTEIRIZADOR).toMatch(/selecionada=\{paradaEfetiva\}/);
  });

  it("reordenar continua na página (o slot de ações carrega o gesto)", () => {
    expect(ROTEIRIZADOR).toMatch(/mover\(paradaDaVez\.chave, -1\)/);
    expect(ROTEIRIZADOR).toMatch(/mover\(paradaDaVez\.chave, 1\)/);
    expect(ROTEIRIZADOR).toMatch(/Veículo da parada/);
  });

  it("a lista antiga não voltou em paralelo", () => {
    expect(ROTEIRIZADOR).not.toMatch(/id="etapa-ordem"/);
    expect(ROTEIRIZADOR).toMatch(/id="etapa-mapa"/);
  });
});

afterEach(cleanup);

function paradaDaBancada(extra: Partial<ParadaDaBancada>): ParadaDaBancada {
  return {
    chave: "p1",
    cliente: "Cliente Rota",
    contact_id: null,
    endereco: "Rua Um, 10",
    fone: null,
    lat: -26.1,
    lng: -50.2,
    ordem: 1,
    estado: "pendente",
    pedidos: [],
    ...extra,
  };
}

function renderizarComEta(etaTexto: string | null) {
  render(
    React.createElement(BancadaRota, {
      paradas: [paradaDaBancada({ etaTexto })],
      selecionada: null,
      aoSelecionar: () => {},
      resumo: {
        total: 1,
        semCoordenada: 0,
        aproximadas: 0,
        fonte: "ruas",
      },
      mapa: React.createElement("div", { "data-testid": "mapa" }),
    }),
  );
}

describe("hora de chegada na bancada (a lista antiga mostrava, não pode sumir)", () => {
  it("a página preenche etaTexto com a chegada calculada, um por ponto", () => {
    expect(ROTEIRIZADOR).toMatch(/etaTexto: horaDeChegada\(p\.chave\) \?\? "—"/);
    expect(ROTEIRIZADOR).toMatch(/const pontosMapa: ParadaDaBancada\[\]/);
  });

  it("com rota calculável, a linha mostra a hora de chegada", () => {
    renderizarComEta("14:20");
    expect(screen.getByText(/ETA 14:20/)).toBeInTheDocument();
  });

  it("sem cálculo, diz \"Sem ETA\" — o traço da origem não vira hora, e nunca 0 min", () => {
    renderizarComEta("—");
    expect(screen.getByText(/Sem ETA/)).toBeInTheDocument();
    expect(screen.queryByText(/ETA —/)).toBeNull();
    expect(screen.queryByText(/0 min/)).toBeNull();
  });

  it("ausência (null) também diz \"Sem ETA\", sem traço", () => {
    renderizarComEta(null);
    expect(screen.getByText(/Sem ETA/)).toBeInTheDocument();
    expect(screen.queryByText(/ETA —/)).toBeNull();
  });
});
