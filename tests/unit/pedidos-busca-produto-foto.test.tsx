/**
 * P1 do dono — a busca de produtos do pedido mostra a FOTO de cada resultado.
 *
 * Fonte canônica: `product_images` em UM lote por conjunto visível (`POST
 * /api/v1/products/images`, cache por id, sem N+1), cobrindo pool local e
 * busca remota. Segue a spec de Design (gates/spec-design-fotos-busca-produtos):
 * caixa 40×40 fixa, `alt=""` decorativo, placeholder único (Package) e
 * destaque com anel no item inteiro.
 */
import * as React from "react";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProductSearch } from "@/app/app/pedidos/novo/_produtos";
import { apiClient } from "@/lib/api/client";
import type { Produto } from "@/lib/schemas/produtos";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn() } }));

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const FOTO_P1 = `/api/v1/products/${P1}/images/f1`;
const FOTO_P2 = `/api/v1/products/${P2}/images/f2`;

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.mocked(apiClient.get).mockReset();
  vi.unstubAllGlobals();
});

function respostaFotos(mapa: Record<string, { id: string; url: string; posicao: number }[]>, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ data: mapa }),
  };
}

function idsDoLote(call = 0): string[] {
  const init = fetchMock.mock.calls[call]?.[1] as { body?: string } | undefined;
  return (JSON.parse(String(init?.body)) as { ids: string[] }).ids;
}

function produto(over: Partial<Produto> & { id: string; nome: string }): Produto {
  return {
    codigo: "COD-1",
    marca: null,
    categoria: null,
    preco_cents: 1990,
    moeda: "BRL",
    custo_cents: null,
    controla_estoque: false,
    quantidade: 0,
    ativo: true,
    unidade: "un",
    multiplo: 1,
    imagem_url: null,
    ...over,
  } as unknown as Produto;
}

function montar(produtos: Produto[], aoAdicionar = vi.fn()) {
  render(
    <ProductSearch
      produtos={produtos}
      tabela={null}
      ultimosPrecos={new Map()}
      inputRef={React.createRef<HTMLInputElement>()}
      aoAdicionar={aoAdicionar}
      textos={{ produtos: "Produtos", buscarProduto: "Buscar produto" }}
    />,
  );
  return {
    campo: screen.getByRole("combobox", { name: "Buscar produto" }) as HTMLInputElement,
    aoAdicionar,
  };
}

function digitar(campo: HTMLInputElement, valor: string) {
  fireEvent.change(campo, { target: { value: valor } });
}

function caixa(id: string) {
  return screen.getByTestId(`produto-foto-${id}`);
}

describe("Pedidos > Novo > Produtos — foto principal na busca", () => {
  it("resultado local mostra a 1ª foto do lote: caixa 40×40, alt vazio, lazy e sem tocar nome/preço", async () => {
    fetchMock.mockResolvedValue(respostaFotos({
        [P1]: [
          { id: "f1", url: FOTO_P1, posicao: 0 },
          { id: "f1b", url: `${FOTO_P1}-segunda`, posicao: 1 },
        ],
      }));
    const p1 = produto({ id: P1, nome: "Café torrado 500g" });
    const { campo } = montar([p1]);

    digitar(campo, "Café");

    await waitFor(() => expect(caixa(P1).getAttribute("data-estado")).toBe("foto"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/products/images");
    expect(idsDoLote(0)).toEqual([P1]);

    const img = caixa(P1).querySelector("img");
    expect(img).toBeTruthy();
    expect(img?.getAttribute("src")).toBe(FOTO_P1);
    expect(img?.getAttribute("alt")).toBe("");
    expect(img?.getAttribute("loading")).toBe("lazy");
    expect(img?.getAttribute("decoding")).toBe("async");
    expect(img?.getAttribute("width")).toBe("40");
    expect(img?.getAttribute("height")).toBe("40");
    expect(img?.getAttribute("draggable")).toBe("false");
    expect(img?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(img?.className).toContain("object-cover");

    expect(caixa(P1).className).toContain("h-10");
    expect(caixa(P1).className).toContain("w-10");
    expect(caixa(P1).className).toContain("rounded-lg");
    expect(caixa(P1).className).toContain("border");
    expect(caixa(P1).className).toContain("shrink-0");
    // Primeiro resultado fica destacado: fundo bg-background na miniatura.
    expect(caixa(P1).className).toContain("bg-background");

    // Nome, código e preço continuam na linha; acessível por texto (img é decorativa).
    expect(screen.getByText("Café torrado 500g")).toBeTruthy();
    expect(screen.getByText(/COD-1/)).toBeTruthy();
    const preco = screen.getByText("R$ 19,90");
    expect(preco.className).toContain("tabular-nums");
    expect(screen.getByRole("option").className).toContain("min-h-11");
    expect(screen.getByRole("option").className).toContain("w-full");
  });

  it("pendente mostra placeholder Package (40×40) e o resultado já é clicável; depois a foto substitui sem mudar a caixa", async () => {
    let resolver!: (valor: unknown) => void;
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );
    const p1 = produto({ id: P1, nome: "Café torrado 500g" });
    const { campo, aoAdicionar } = montar([p1]);

    digitar(campo, "Café");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(caixa(P1).getAttribute("data-estado")).toBe("carregando");
    expect(caixa(P1).querySelector("img")).toBeNull();
    const icone = caixa(P1).querySelector("svg");
    expect(icone?.getAttribute("aria-hidden")).toBe("true");
    expect(caixa(P1).className).toContain("h-10");
    expect(caixa(P1).className).toContain("w-10");

    resolver(respostaFotos({ [P1]: [{ id: "f1", url: FOTO_P1, posicao: 0 }] }));
    await waitFor(() => expect(caixa(P1).getAttribute("data-estado")).toBe("foto"));
    expect(caixa(P1).className).toContain("h-10");
    expect(caixa(P1).className).toContain("w-10");

    fireEvent.click(screen.getByRole("option"));
    expect(aoAdicionar).toHaveBeenCalledWith(p1, 1);
  });

  it("resultado já responde ao clique enquanto o lote está pendente (não espera a foto)", async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}));
    const p1 = produto({ id: P1, nome: "Café torrado 500g" });
    const { campo, aoAdicionar } = montar([p1]);

    digitar(campo, "Café");
    await waitFor(() => expect(caixa(P1).getAttribute("data-estado")).toBe("carregando"));

    fireEvent.click(screen.getByRole("option"));
    expect(aoAdicionar).toHaveBeenCalledWith(p1, 1);
  });

  it("sem foto no lote (mesmo com imagem_url legado) usa o placeholder único, sem imagem", async () => {
    fetchMock.mockResolvedValue(respostaFotos({}));
    const p2 = produto({
      id: P2,
      nome: "Detergente neutro 5L",
      imagem_url: "https://cdn.exemplo.test/foto-legada.jpg",
    });
    const { campo, aoAdicionar } = montar([p2]);

    digitar(campo, "Detergente");

    await waitFor(() => expect(caixa(P2).getAttribute("data-estado")).toBe("sem-foto"));
    expect(caixa(P2).querySelector("img")).toBeNull();
    expect(caixa(P2).querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    // Único resultado = destacado: fundo bg-background para o placeholder não sumir.
    expect(caixa(P2).className).toContain("bg-background");

    fireEvent.click(screen.getByRole("option"));
    expect(aoAdicionar).toHaveBeenCalledWith(p2, 1);
  });

  it("imagem quebrada vira o mesmo fallback (data-estado=falhou), sem erro na tela e segue clicável", async () => {
    fetchMock.mockResolvedValue(respostaFotos({ [P1]: [{ id: "f1", url: FOTO_P1, posicao: 0 }] }));
    const p1 = produto({ id: P1, nome: "Café torrado 500g" });
    const { campo, aoAdicionar } = montar([p1]);

    digitar(campo, "Café");
    await waitFor(() => expect(caixa(P1).getAttribute("data-estado")).toBe("foto"));
    fireEvent.error(caixa(P1).querySelector("img")!);

    await waitFor(() => expect(caixa(P1).getAttribute("data-estado")).toBe("falhou"));
    expect(caixa(P1).querySelector("img")).toBeNull();
    expect(caixa(P1).querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("option"));
    expect(aoAdicionar).toHaveBeenCalledWith(p1, 1);
  });

  it("falha do lote mantém os resultados com fallback silencioso e não repete a chamada no mesmo conjunto", async () => {
    fetchMock.mockRejectedValue(new Error("rede caiu"));
    const p1 = produto({ id: P1, nome: "Café torrado 500g" });
    const { campo, aoAdicionar } = montar([p1]);

    digitar(campo, "Café");

    await waitFor(() => expect(caixa(P1).getAttribute("data-estado")).toBe("falhou"));
    expect(screen.getByText("Café torrado 500g")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("option"));
    expect(aoAdicionar).toHaveBeenCalledWith(p1, 1);

    // Mesmo conjunto de novo (limpar e repetir a busca): 0 chamadas novas.
    digitar(campo, "");
    digitar(campo, "Café");
    await waitFor(() => expect(screen.getByText("Café torrado 500g")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("busca remota (fora do pool local) também recebe a foto pelo mesmo lote", async () => {
    const remoto = produto({ id: P2, nome: "Verdinha fora do lote" });
    vi.mocked(apiClient.get).mockResolvedValue({ data: [remoto] } as never);
    fetchMock.mockResolvedValue(respostaFotos({ [P2]: [{ id: "f2", url: FOTO_P2, posicao: 0 }] }));
    const { campo } = montar([]);

    digitar(campo, "verdinha");

    await waitFor(() => expect(screen.getByText("Verdinha fora do lote")).toBeTruthy());
    await waitFor(() => expect(caixa(P2).getAttribute("data-estado")).toBe("foto"));
    expect(vi.mocked(apiClient.get).mock.calls[0]?.[0]).toContain("/api/v1/products?busca=");
    expect(idsDoLote(0)).toEqual([P2]);
    expect(caixa(P2).querySelector("img")?.getAttribute("src")).toBe(FOTO_P2);
  });

  it("resposta antiga é ignorada: não cacheia foto do termo anterior e a busca nova pede de novo", async () => {
    let resolverA!: (valor: unknown) => void;
    const pendenteA = new Promise((resolve) => {
      resolverA = resolve;
    });
    fetchMock
      .mockReturnValueOnce(pendenteA)
      .mockResolvedValueOnce(respostaFotos({ [P2]: [{ id: "f2", url: FOTO_P2, posicao: 0 }] }))
      .mockResolvedValueOnce(respostaFotos({ [P1]: [{ id: "f1", url: FOTO_P1, posicao: 0 }] }));
    const p1 = produto({ id: P1, nome: "Café torrado 500g" });
    const p2 = produto({ id: P2, nome: "Detergente neutro 5L" });
    const { campo } = montar([p1, p2]);

    digitar(campo, "Café");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    digitar(campo, "Detergente");
    await waitFor(() => expect(caixa(P2).getAttribute("data-estado")).toBe("foto"));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Resposta atrasada do "Café" chega com "Detergente" na tela: ignorada.
    resolverA(respostaFotos({ [P1]: [{ id: "f1", url: FOTO_P1, posicao: 0 }] }));
    await waitFor(() => expect(screen.getByText("Detergente neutro 5L")).toBeTruthy());
    expect(caixa(P2).getAttribute("data-estado")).toBe("foto");

    // Voltar ao "Café" pede de novo (não havia cache da resposta antiga).
    digitar(campo, "Café");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(idsDoLote(2)).toEqual([P1]);
    await waitFor(() => expect(caixa(P1).getAttribute("data-estado")).toBe("foto"));
  });

  it("não repete a foto de produto já cacheado ao alternar/voltar a busca", async () => {
    fetchMock.mockResolvedValue(respostaFotos({ [P1]: [{ id: "f1", url: FOTO_P1, posicao: 0 }] }));
    const p1 = produto({ id: P1, nome: "Café torrado 500g" });
    const { campo } = montar([p1]);

    digitar(campo, "Café");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    digitar(campo, "");
    digitar(campo, "Café");
    await waitFor(() => expect(screen.getByText("Café torrado 500g")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(caixa(P1).getAttribute("data-estado")).toBe("foto");
  });

  it("destaque ↑↓ usa bg-muted + anel no item inteiro e a miniatura destacada troca para bg-background", async () => {
    fetchMock.mockResolvedValue(respostaFotos({
        [P1]: [{ id: "f1", url: FOTO_P1, posicao: 0 }],
        [P2]: [{ id: "f2", url: FOTO_P2, posicao: 0 }],
      }));
    const p1 = produto({ id: P1, nome: "Café A" });
    const p2 = produto({ id: P2, nome: "Café B" });
    const { campo, aoAdicionar } = montar([p1, p2]);

    digitar(campo, "Café");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    await waitFor(() => expect(caixa(P1).getAttribute("data-estado")).toBe("foto"));

    const opcoes = screen.getAllByRole("option");
    expect(opcoes[0]?.getAttribute("aria-selected")).toBe("true");
    expect(opcoes[0]?.className).toContain("bg-muted");
    expect(opcoes[0]?.className).toContain("ring-1");
    expect(opcoes[0]?.className).toContain("ring-inset");
    expect(opcoes[0]?.className).toContain("ring-ring");
    expect(caixa(P1).className).toContain("bg-background");
    expect(caixa(P2).className).toContain("bg-muted");

    fireEvent.keyDown(campo, { key: "ArrowDown" });
    await waitFor(() =>
      expect(screen.getAllByRole("option")[1]?.getAttribute("aria-selected")).toBe("true"),
    );
    expect(screen.getAllByRole("option")[1]?.className).toContain("ring-1");
    expect(caixa(P2).className).toContain("bg-background");
    expect(caixa(P1).className).toContain("bg-muted");

    // Enter confirma o destacado (navegação explícita) sem esperar foto.
    fireEvent.keyDown(campo, { key: "Enter" });
    expect(aoAdicionar).toHaveBeenCalledWith(p2, 1);
  });
});
