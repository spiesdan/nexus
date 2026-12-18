/**
 * EDIÇÃO DE PEDIDO EXISTENTE — novos itens entram no TOPO, existentes ficam
 * exatamente na ordem em que estão.
 *
 * O PATCH `adicionar` sai na ordem visual (topo → base), como o Backend espera:
 * o bloco novo é inserido antes dos existentes, sem reescrever/ordenar os
 * existentes. O que já estava salvo não é migrado nem invertido.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EditorDeItens } from "@/app/app/pedidos/[id]/_editar-itens";
import { apiClient } from "@/lib/api/client";
import type { ItemDoPedido, PedidoComercial } from "@/lib/schemas/pedidos";
import type { Produto } from "@/lib/schemas/produtos";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

function produto(over: Partial<Produto>): Produto {
  return {
    id: "p1",
    codigo: "P1",
    nome: "Produto",
    marca: null,
    categoria: null,
    preco_cents: 1000,
    moeda: "BRL",
    custo_cents: 500,
    controla_estoque: false,
    quantidade: 0,
    ativo: true,
    unidade: "un",
    multiplo: 1,
    ...over,
  } as unknown as Produto;
}

const ALFA = produto({ id: "prod-a", codigo: "A-001", nome: "Produto Alfa", preco_cents: 1000 });
const BETA = produto({ id: "prod-b", codigo: "B-001", nome: "Produto Beta", preco_cents: 2000 });
const GAMA = produto({ id: "prod-c", codigo: "C-001", nome: "Produto Gama", preco_cents: 3000 });
const DELTA = produto({ id: "prod-d", codigo: "D-001", nome: "Produto Delta", preco_cents: 4000 });
const PRODUTOS = [ALFA, BETA, GAMA, DELTA];

const PEDIDO = {
  id: "pedido-1",
  numero: 10,
  status: "rascunho",
  moeda: "BRL",
  desconto_cents: 0,
  frete_cents: 0,
  desconto_pct: null,
  total_cents: 3000,
  price_table_id: null,
} as unknown as PedidoComercial;

function item(over: Partial<ItemDoPedido> & { id: string; produto_nome: string }): ItemDoPedido {
  return {
    product_id: null,
    produto_codigo: "X",
    quantidade: 1,
    preco_unit_cents: 1000,
    desconto_pct: 0,
    subtotal_cents: 1000,
    posicao: 0,
    ...over,
  } as ItemDoPedido;
}

const ITENS_EXISTENTES = [
  // Ordem salva de um pedido ANTIGO (posicao asc): Alfa primeiro, Beta depois.
  item({
    id: "i1",
    product_id: ALFA.id,
    produto_codigo: ALFA.codigo,
    produto_nome: ALFA.nome,
    posicao: 0,
  }),
  item({
    id: "i2",
    product_id: BETA.id,
    produto_codigo: BETA.codigo,
    produto_nome: BETA.nome,
    posicao: 1,
  }),
];

function nomesDasLinhas(): string[] {
  const corpo = screen.getByTestId("itens-do-pedido-edicao");
  return within(corpo)
    .getAllByRole("row")
    .map((linha) => linha.querySelector("td span.block.font-medium")?.textContent?.trim() ?? "");
}

async function adicionarNovo(termo: string, nome: string) {
  const campo = (await screen.findByRole("combobox", {
    name: "Buscar produto…",
  })) as HTMLInputElement;
  fireEvent.change(campo, { target: { value: termo } });
  const opcoes = await screen.findAllByRole("option");
  const alvo = opcoes.find((opcao) => (opcao.textContent ?? "").includes(nome));
  expect(alvo, `opção de busca para ${nome}`).toBeTruthy();
  fireEvent.click(alvo!);
  await waitFor(() => expect(campo.value).toBe(""));
}

beforeEach(() => {
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.get).mockImplementation((url: string) => {
    if (url === "/api/v1/products?limite=2000") {
      return Promise.resolve({ data: PRODUTOS }) as never;
    }
    return Promise.resolve({ data: [] }) as never;
  });
  vi.mocked(apiClient.patch).mockReset();
  vi.mocked(apiClient.patch).mockResolvedValue({ data: { avisos: [] } } as never);
});

afterEach(() => {
  cleanup();
});

describe("edição de itens de pedido existente — novo no topo, existente intacto", () => {
  it("novos itens aparecem acima dos existentes e o PATCH adicionar sai topo → base", async () => {
    render(
      <EditorDeItens
        pedido={PEDIDO}
        itens={ITENS_EXISTENTES}
        aoSalvar={vi.fn()}
        aoCancelar={vi.fn()}
      />,
    );

    expect(nomesDasLinhas()).toEqual(["Produto Alfa", "Produto Beta"]);

    await adicionarNovo("Gama", "Produto Gama");
    expect(nomesDasLinhas()).toEqual(["Produto Gama", "Produto Alfa", "Produto Beta"]);

    await adicionarNovo("Delta", "Produto Delta");
    expect(nomesDasLinhas()).toEqual([
      "Produto Delta",
      "Produto Gama",
      "Produto Alfa",
      "Produto Beta",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Salvar itens" }));
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));

    const [url, corpo] = vi.mocked(apiClient.patch).mock.calls[0] as [
      string,
      { adicionar: { product_id: string }[]; ajustar: unknown[]; remover: string[] },
    ];
    expect(url).toBe("/api/v1/commercial-orders/pedido-1/itens");
    expect(corpo.adicionar.map((i) => i.product_id)).toEqual(["prod-d", "prod-c"]);
    expect(corpo.ajustar).toEqual([]);
    expect(corpo.remover).toEqual([]);
  });

  it("remover existente e adicionar de novo deixa o novo no topo, sem alterar a ordem relativa dos demais", async () => {
    render(
      <EditorDeItens
        pedido={PEDIDO}
        itens={ITENS_EXISTENTES}
        aoSalvar={vi.fn()}
        aoCancelar={vi.fn()}
      />,
    );

    const corpo = screen.getByTestId("itens-do-pedido-edicao");
    const linhaAlfa = within(corpo)
      .getAllByRole("row")
      .find((linha) => linha.textContent?.includes("Produto Alfa"));
    expect(linhaAlfa).toBeTruthy();
    fireEvent.click(within(linhaAlfa!).getByRole("button", { name: "Remover item" }));

    expect(nomesDasLinhas()).toEqual(["Produto Beta"]);

    await adicionarNovo("Alfa", "Produto Alfa");
    expect(nomesDasLinhas()).toEqual(["Produto Alfa", "Produto Beta"]);
  });
});
