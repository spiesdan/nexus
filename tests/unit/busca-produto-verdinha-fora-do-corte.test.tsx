/**
 * CASO VERDINHA — a busca do criador de pedido acha o produto FORA do primeiro
 * corte de 1.000 linhas.
 *
 * Medido em produção (v5.3.0): a instalação tem 1.132 produtos ativos e os 3
 * VERDINHA (códigos 720, 721, 463) estão nas posições 1.128–1.130 na ordem por
 * nome. O PostgREST corta cada leitura em 1.000 linhas; a tela filtrava esse
 * pool em memória e dizia "Nenhum produto encontrado" para quem digitava
 * "verdinha".
 *
 * O seletor passa a ter a busca remota por palavra-chave como FONTE do
 * resultado: o servidor filtra no banco antes do limite e devolve já
 * ranqueado; a lista exibida é a resposta (sem re-filtrar/re-ordenar em
 * memória). O pool local truncado só cobre o intervalo antes da resposta,
 * falha de rede e ids que o servidor não trouxe.
 *
 * Os preços/nomes aqui são a massa do teste; a regra de preço é a existente
 * (preço base + preço efetivo de tabela + último preço do cliente).
 */
import * as React from "react";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProductSearch } from "@/app/app/pedidos/novo/_produtos";
import type { Produto } from "@/lib/schemas/produtos";
import { apiClient } from "@/lib/api/client";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.mocked(apiClient.get).mockReset();
});

function produto(over: Partial<Produto>): Produto {
  return {
    id: "p-1",
    codigo: "1",
    nome: "Produto",
    marca: null,
    categoria: null,
    preco_cents: 1000,
    moeda: "BRL",
    custo_cents: null,
    controla_estoque: false,
    quantidade: 0,
    ativo: true,
    unidade: "un",
    multiplo: 1,
    ...over,
  } as unknown as Produto;
}

const VERDINHAS = [
  produto({ id: "p-720", codigo: "720", nome: "VERDINHA 2,6KG", preco_cents: 8000 }),
  produto({ id: "p-721", codigo: "721", nome: "VERDINHA 750G", preco_cents: 3000 }),
  produto({ id: "p-463", codigo: "463", nome: "VERDINHA 750G", preco_cents: 3500 }),
];

/** 1.000 produtos "AAA …" que ocupam todo o primeiro corte do PostgREST. */
function primeiroCorte(): Produto[] {
  return Array.from({ length: 1000 }, (_, i) =>
    produto({
      id: `ruido-${i}`,
      codigo: `R${i}`,
      nome: `AAA PRODUTO ${String(i).padStart(4, "0")}`,
      preco_cents: 100,
    }),
  );
}

function termoDaUrl(url: string): string | null {
  try {
    return new URL(url, "http://x").searchParams.get("busca");
  } catch {
    return null;
  }
}

function montar(
  produtos: Produto[],
  opcoes: {
    aoAdicionar?: (p: Produto, q: number) => void;
    ultimosPrecos?: Map<string, { preco_cents: number; em: string }>;
  } = {},
) {
  render(
    <ProductSearch
      produtos={produtos}
      tabela={null}
      ultimosPrecos={opcoes.ultimosPrecos ?? new Map()}
      inputRef={React.createRef<HTMLInputElement>()}
      aoAdicionar={opcoes.aoAdicionar ?? vi.fn()}
      textos={{ produtos: "Produtos", buscarProduto: "Buscar produto" }}
    />,
  );
  return screen.getByRole("combobox", { name: "Buscar produto" }) as HTMLInputElement;
}

describe("ProductSearch — 'verdinha' fora do primeiro corte de 1000", () => {
  it("acha os 3 VERDINHA pela busca remota, na ordem do servidor, com preço e último preço", async () => {
    const pool = primeiroCorte();
    expect(pool.some((p) => p.nome.includes("VERDINHA"))).toBe(false);
    const get = vi.mocked(apiClient.get);
    get.mockImplementation(
      (url: string) =>
        Promise.resolve({
          data: termoDaUrl(String(url)) === "verdinha" ? VERDINHAS : [],
        }) as never,
    );
    const ultimosPrecos = new Map([["p-720", { preco_cents: 7500, em: "2026-12-01" }]]);
    const aoAdicionar = vi.fn();

    const campo = montar(pool, { aoAdicionar, ultimosPrecos });
    fireEvent.change(campo, { target: { value: "verdinha" } });

    await waitFor(
      () => {
        expect(screen.getAllByRole("option")).toHaveLength(3);
      },
      { timeout: 3000 },
    );

    // A consulta é por palavra-chave no servidor, com o debounce e o teto 100.
    const chamadas = get.mock.calls.map((c) => String(c[0]));
    expect(chamadas.some((u) => u === "/api/v1/products?busca=verdinha&limite=100")).toBe(true);

    const opcoes = screen.getAllByRole("option");
    const textos = opcoes.map((o) => o.textContent ?? "");
    // Ordem do servidor, sem re-ranquear em memória: 720, 721, 463.
    expect(textos[0]).toContain("720");
    expect(textos[0]).toContain("VERDINHA 2,6KG");
    expect(textos[0]).toContain("80,00");
    expect(textos[0]).toContain("Último");
    expect(textos[0]).toContain("75,00");
    expect(textos[1]).toContain("721");
    expect(textos[1]).toContain("30,00");
    expect(textos[2]).toContain("463");
    expect(textos[2]).toContain("35,00");

    // Caminho de adicionar: clique lança o produto do servidor (fora do pool).
    fireEvent.click(opcoes[2]!);
    expect(aoAdicionar).toHaveBeenCalledTimes(1);
    expect(aoAdicionar).toHaveBeenCalledWith(VERDINHAS[2], 1);
    expect(campo.value).toBe("");
  });

  it("código exato 720 + Enter lança o produto mesmo antes da resposta do debounce", async () => {
    const get = vi.mocked(apiClient.get);
    get.mockImplementation(
      (url: string) =>
        Promise.resolve({
          data: termoDaUrl(String(url)) === "720" ? [VERDINHAS[0]] : [],
        }) as never,
    );
    const aoAdicionar = vi.fn();
    const campo = montar(primeiroCorte(), { aoAdicionar });

    fireEvent.change(campo, { target: { value: "720" } });
    fireEvent.keyDown(campo, { key: "Enter" });

    await waitFor(() => {
      expect(aoAdicionar).toHaveBeenCalledWith(VERDINHAS[0], 1);
    });
    expect(aoAdicionar).toHaveBeenCalledTimes(1);
  });

  it("o resultado do servidor é a fonte: não é re-filtrado por nome em memória", async () => {
    // O servidor pode casar por marca/categoria/sinônimo que o nome não mostra.
    // Re-filtrar a resposta em memória esconderia o produto que o banco achou.
    const casadoNoServidor = produto({
      id: "p-marca",
      codigo: "999",
      nome: "SABONETE NEUTRO 1KG",
      marca: "VERDINHA",
      preco_cents: 1990,
    });
    vi.mocked(apiClient.get).mockResolvedValue({ data: [casadoNoServidor] } as never);
    const aoAdicionar = vi.fn();
    const campo = montar(primeiroCorte(), { aoAdicionar });

    fireEvent.change(campo, { target: { value: "verdinha" } });
    await waitFor(() => {
      expect(screen.getByText("SABONETE NEUTRO 1KG")).toBeTruthy();
    });
    fireEvent.click(screen.getAllByRole("option")[0]!);
    expect(aoAdicionar).toHaveBeenCalledWith(casadoNoServidor, 1);
  });

  it("resposta atrasada de um termo antigo não aparece no termo novo", async () => {
    let resolverVerdinha: (v: unknown) => void = () => {};
    const get = vi.mocked(apiClient.get);
    get.mockImplementation((url: string) => {
      if (termoDaUrl(String(url)) === "verdinha") {
        return new Promise((resolve) => {
          resolverVerdinha = resolve;
        }) as never;
      }
      return Promise.resolve({ data: [] }) as never;
    });
    const campo = montar(primeiroCorte());

    fireEvent.change(campo, { target: { value: "verdinha" } });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1), { timeout: 3000 });

    fireEvent.change(campo, { target: { value: "outro" } });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2), { timeout: 3000 });
    resolverVerdinha({ data: VERDINHAS });
    await new Promise((r) => setTimeout(r, 30));

    expect(screen.queryByText("VERDINHA 2,6KG")).toBeNull();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("falha da busca remota avisa e mantém o pool local como fallback", async () => {
    const local = produto({ id: "p-local", codigo: "L1", nome: "VERDINHA LOCAL" });
    vi.mocked(apiClient.get).mockRejectedValue(new Error("rede fora"));
    const campo = montar([local]);

    fireEvent.change(campo, { target: { value: "verdinha" } });
    await waitFor(
      () => {
        expect(
          screen.getByText(
            "Não foi possível buscar no catálogo inteiro; mostrando os produtos já carregados.",
          ),
        ).toBeTruthy();
      },
      { timeout: 3000 },
    );
    expect(screen.getByText("VERDINHA LOCAL")).toBeTruthy();
  });

  it("quando o servidor devolve o teto de 100, a tela avisa que a lista cortou", async () => {
    const cem = Array.from({ length: 100 }, (_, i) =>
      produto({ id: `p-saco-${i}`, codigo: `S${i}`, nome: `SACO DE LIXO ${i}L` }),
    );
    vi.mocked(apiClient.get).mockResolvedValue({ data: cem } as never);
    const campo = montar(primeiroCorte());

    fireEvent.change(campo, { target: { value: "saco" } });
    await waitFor(
      () => {
        expect(screen.getAllByRole("option")).toHaveLength(100);
      },
      { timeout: 3000 },
    );
    const aviso = screen.getByTestId("produto-busca-cortada");
    expect(aviso.textContent).toContain("Mostrando os 100");
    expect(aviso.textContent).toContain("refine a busca");
  });
});
