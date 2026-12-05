import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BancadaRota,
  nomeDoClienteSemRepeticao,
  type ParadaDaBancada,
} from "@/app/app/expedicao/[id]/_bancada-rota";

/**
 * BANCADA DE ROTA — LISTA E MAPA NA MESMA SELEÇÃO.
 *
 * O que este teste prende (e que a integração futura não pode desfazer):
 *
 *   - a lista é a fonte da leitura: sequência, cliente, pedidos, estado,
 *     precisão do pino e ETA no MESMO item;
 *   - clicar numa parada seleciona aquela chave — é o que destaca o pino;
 *   - a precisão é texto ("Pino aproximado", "Sem coordenada"), nunca só cor;
 *   - a fonte do cálculo é uma frase honesta ("pelas ruas" × "aproximada");
 *   - a bancada NÃO decide publicação: nenhum "Publicar" nasce aqui.
 */
function parada(extra: Partial<ParadaDaBancada>): ParadaDaBancada {
  return {
    chave: "p1",
    cliente: "Mercado Central",
    contact_id: "c1",
    endereco: "Rua das Flores, 120",
    fone: null,
    lat: -26.1,
    lng: -50.2,
    ordem: 1,
    estado: "pendente",
    precisao: "confirmada",
    pedidos: [{ order_id: "o1", numero: 101, total_cents: 12_500, status: "na_carga" }],
    ...extra,
  };
}

const PARADAS: ParadaDaBancada[] = [
  parada({ chave: "p1", ordem: 1, cliente: "Mercado Central" }),
  parada({
    chave: "p2",
    ordem: 2,
    cliente: "Padaria do Bairro",
    precisao: "aproximada",
    estado: "proxima",
    endereco: "Rua sem número",
    etaTexto: "14:20",
    distanciaTexto: "12,4 km",
  }),
  parada({
    chave: "p3",
    ordem: 3,
    cliente: "Oficina Silva",
    lat: null,
    lng: null,
    endereco: null,
    semNumero: true,
    campos_faltando: ["numero"],
    estado: "problema",
    // A origem não garante precisão; a tela não pode supor.
    precisao: undefined,
  }),
  parada({
    chave: "p4",
    ordem: 4,
    cliente: "Posto da Serra",
    endereco: "Rodovia BR-116, km 12",
    precisao: undefined,
  }),
];

function montar(selecionada: string | null = "p2", aoMarcarEntrada = vi.fn(), paradas = PARADAS) {
  const aoSelecionar = vi.fn();
  render(
    <BancadaRota
      paradas={paradas}
      selecionada={selecionada}
      aoSelecionar={aoSelecionar}
      aoMarcarEntrada={aoMarcarEntrada}
      resumo={{
        total: paradas.length,
        semCoordenada: paradas.filter((p) => p.lat == null || p.lng == null).length,
        aproximadas: 1,
        fonte: "aproximada",
        distanciaTexto: "34,7 km",
        duracaoTexto: "1 h 10",
        atualizadoEmTexto: "calculado há 5 min",
      }}
      mapa={<div data-testid="mapa-slot" />}
    />,
  );
  return { aoSelecionar };
}

afterEach(cleanup);

describe("BancadaRota", () => {
  it("deduplica o nome repetido e preserva o original no title", () => {
    expect(nomeDoClienteSemRepeticao("COMPENSADOS FUCK LTDA - COMPENSADOS FUCK LTDA.")).toBe(
      "COMPENSADOS FUCK LTDA",
    );
    expect(nomeDoClienteSemRepeticao("Mercado Central - Filial Centro")).toBe(
      "Mercado Central - Filial Centro",
    );
  });

  it("mostra parada, pedidos, valor, ETA e distância no mesmo item", () => {
    montar();
    expect(screen.getByTestId("bancada-resumo")).toHaveTextContent(
      "4 paradas · 1 fora do mapa · 1 com pino aproximado",
    );
    expect(screen.getByText("Padaria do Bairro")).toBeInTheDocument();
    expect(screen.getByText("Rua das Flores, 120")).toBeInTheDocument();
    const linha2 = screen.getByText("Padaria do Bairro").closest("button")!;
    expect(within(linha2).getByText(/ETA/)).toHaveTextContent("14:20");
    expect(screen.getByText(/12,4 km/)).toBeInTheDocument();
    const linha1 = screen.getByText("Mercado Central").closest("button")!;
    expect(within(linha1).getByText("R$ 125,00")).toBeInTheDocument();
  });

  it("marca a precisão e a falta de coordenada com texto, não só cor", () => {
    montar();
    expect(screen.getByText("Pino aproximado")).toBeInTheDocument();
    expect(screen.getByText("Sem coordenada")).toBeInTheDocument();
    expect(screen.getByText("Pino confirmado")).toBeInTheDocument();
    expect(screen.getAllByText(/Endereço não informado/).length).toBeGreaterThan(0);
    // A frase que a spec `entrada-do-endereco` cobra: o selo é do CADASTRO.
    expect(screen.getAllByText(/sem número no cadastro/).length).toBeGreaterThan(0);
  });

  it("endereço incompleto no 'Fora do mapa' leva ao pedido, sem Resolver", () => {
    const aoMarcar = vi.fn();
    montar("p2", aoMarcar);
    const bloco = screen.getByRole("region", { name: "Fora do mapa" });
    expect(within(bloco).getByText("Fora do mapa (1)")).toBeInTheDocument();
    expect(within(bloco).getByText("Oficina Silva")).toBeInTheDocument();
    expect(within(bloco).getByText(/Falta no endereço/)).toHaveTextContent("numero");
    const link = within(bloco).getByRole("link", { name: "Corrigir no pedido" });
    expect(link).toHaveAttribute("href", "/app/pedidos/o1");
    expect(within(bloco).queryByRole("button", { name: "Resolver" })).toBeNull();
    expect(aoMarcar).not.toHaveBeenCalled();
  });

  it("endereço completo sem pino mostra motivo e Marcar no mapa", () => {
    const aoMarcar = vi.fn();
    const semPino = parada({
      chave: "p5",
      ordem: 5,
      cliente: "Sem pino",
      lat: null,
      lng: null,
      endereco: "Rua das Flores, 120",
      campos_faltando: [],
      geo_motivo: "imóvel não localizado",
      precisao: undefined,
    });
    montar("p2", aoMarcar, [...PARADAS, semPino]);
    const bloco = screen.getByRole("region", { name: "Fora do mapa" });
    expect(within(bloco).getByText("imóvel não localizado")).toBeInTheDocument();
    fireEvent.click(within(bloco).getByRole("button", { name: "Marcar no mapa" }));
    expect(aoMarcar).toHaveBeenCalledWith("p5");
  });

  it("mostra Porta e a precisão na linha da parada", () => {
    const porta = parada({
      chave: "p6",
      ordem: 6,
      cliente: "Carga 062 — pedido 2",
      geo_fonte: "entrada",
      geo_precisao_m: 6,
    });
    montar("p6", vi.fn(), [...PARADAS, porta]);
    const linha = screen.getByText("Carga 062 — pedido 2").closest("button")!;
    expect(within(linha).getByText("Porta")).toBeInTheDocument();
    expect(within(linha).getByText("6 m")).toBeInTheDocument();
  });

  it('precisão ausente não vira "Pino confirmado"', () => {
    montar();
    // p3 não tem coordenada; some uma parada sem precisão informada.
    expect(screen.getAllByText("Pino confirmado")).toHaveLength(1);
    expect(screen.getByText("Precisão não informada")).toBeInTheDocument();
  });

  it("sem ETA na origem não vira traço exibido como hora", () => {
    montar();
    // p1 e p4 não têm ETA; p3 está em problema (terminal) e não pede ETA.
    expect(screen.queryByText(/ETA —/)).toBeNull();
    const linha1 = screen.getByText("Mercado Central").closest("button")!;
    expect(within(linha1).getByText(/Sem ETA/)).toBeInTheDocument();
  });

  it("diz de onde veio o cálculo, sem fingir precisão", () => {
    montar();
    const fonte = screen.getByTestId("bancada-fonte");
    expect(fonte).toHaveTextContent("Ordem aproximada (linha reta)");
    expect(fonte).toHaveTextContent("distância e tempo são estimativas");
    expect(fonte).toHaveTextContent("34,7 km");
    expect(fonte).toHaveTextContent("1 h 10");
  });

  it("clicar na parada seleciona aquela chave", () => {
    const { aoSelecionar } = montar();
    fireEvent.click(screen.getByText("Mercado Central"));
    expect(aoSelecionar).toHaveBeenCalledWith("p1");
  });

  it("a selecionada é a linha marcada para leitor de tela", () => {
    montar("p2");
    const linha = screen.getByText("Padaria do Bairro").closest("button");
    expect(linha).toHaveAttribute("aria-current", "true");
    expect(screen.getByText(/Parada selecionada/)).toHaveTextContent("2 Padaria do Bairro");
  });

  it("a lista recolhe no desktop e o botão anuncia o estado", () => {
    montar();
    const recolher = screen.getByRole("button", { name: /Recolher lista/ });
    expect(recolher).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(recolher);
    expect(screen.getByRole("button", { name: /Mostrar lista/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(document.querySelector("#bancada-lista")).toHaveClass("lg:hidden");
  });

  it("no celular alterna Lista/Mapa sem desmontar o mapa", () => {
    montar();
    expect(screen.getByTestId("mapa-slot")).toBeInTheDocument();
    const mapa = screen.getByRole("button", { name: "Mapa" });
    fireEvent.click(mapa);
    expect(mapa).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("mapa-slot")).toBeInTheDocument();
  });

  it("não rola no primeiro render; uma seleção posterior rola a linha", () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll as unknown as typeof Element.prototype.scrollIntoView;
    const resumo = {
      total: 4,
      semCoordenada: 1,
      aproximadas: 1,
      fonte: "aproximada" as const,
    };
    try {
      const { rerender } = render(
        <BancadaRota
          paradas={PARADAS}
          selecionada="p2"
          aoSelecionar={() => {}}
          resumo={resumo}
          mapa={<div data-testid="mapa-slot" />}
        />,
      );
      expect(scroll, "a seleção inicial não pode mover a tela").not.toHaveBeenCalled();
      rerender(
        <BancadaRota
          paradas={PARADAS}
          selecionada="p1"
          aoSelecionar={() => {}}
          resumo={resumo}
          mapa={<div data-testid="mapa-slot" />}
        />,
      );
      expect(scroll, "seleção do usuário leva a linha à vista").toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("não decide publicação: nenhum botão de publicar nasce na bancada", () => {
    montar();
    expect(screen.queryByText(/Publicar/)).toBeNull();
  });
});
