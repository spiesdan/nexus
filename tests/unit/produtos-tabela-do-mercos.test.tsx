/**
 * A TABELA DE PRODUTOS FICOU SIMPLES: Produto · Código do produto · Preço ·
 * Estoque · Situação · Ações.
 *
 * O que este arquivo cerca:
 *
 *  1. As colunas essenciais aparecem, sem IPI/Unidade/Comissão/Fotos soltas.
 *  2. Situação usa texto (Ativo/Inativo) e o menu Ações substitui olho/estrela/+.
 *  3. O rodapé diz "Resultados 1 - 2 de 2" sempre que há produtos.
 *  4. O nome abre a ficha em Sheet, sem salto para o fim da página.
 */
import * as React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/app/app/products/_fotos", () => ({ FotosDoProduto: () => null }));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => async () => true,
}));

import type { Produto } from "@/lib/schemas/produtos";

import { ProdutosClient } from "@/app/app/products/_client";

function produto(over: Partial<Produto>): Produto {
  return {
    id: `id-${over.codigo ?? "x"}`,
    codigo: "X",
    nome: "Produto",
    descricao: null,
    marca: null,
    categoria: null,
    preco_cents: 0,
    moeda: "BRL",
    custo_cents: null,
    controla_estoque: true,
    quantidade: 0,
    ativo: true,
    origem: "manual",
    imagem_url: null,
    ncm: null,
    ncm_origem: null,
    unidade: null,
    cfop: null,
    destaque: false,
    preco_promocional_cents: null,
    promocao_ate: null,
    ipi_pct: null,
    comissao_pct: null,
    multiplo: 1,
    observacoes: null,
    peso_bruto_kg: null,
    largura_cm: null,
    altura_cm: null,
    comprimento_cm: null,
    caixa_peso_bruto_kg: null,
    caixa_largura_cm: null,
    caixa_altura_cm: null,
    caixa_comprimento_cm: null,
    variacoes: null,
    updated_at: "2026-10-19T12:00:00Z",
    ...over,
    ean: over.ean ?? null,
  };
}

function montar(inicial: Produto[], total = inicial.length) {
  return render(
    <ProdutosClient
      inicial={inicial}
      podeEditar
      textos={{ titulo: "Produtos", subtitulo: "", vazio: "Vazio", vazioDica: "" }}
      total={total}
      pagina={1}
      porPagina={50}
      tabelas={[]}
      categorias={[]}
    />,
  );
}

describe("a grade de produtos", () => {
  const agua = produto({
    codigo: "2",
    nome: "AGUA SANITARIA BILL 5 L",
    preco_cents: 1600,
    unidade: "GL",
  });
  const alcool = produto({
    codigo: "7",
    nome: "ALCOOL 70",
    preco_cents: 890,
    unidade: "UN",
    ipi_pct: 5,
    comissao_pct: 70,
  });

  it("tem as colunas essenciais, sem IPI, Unidade, Comissão, Fotos nem o olho/+", () => {
    montar([agua, alcool]);
    const tabela = screen.getByTestId("lista-produtos");
    for (const coluna of [
      "Produto",
      "Código do produto",
      "Preço",
      "Estoque",
      "Situação",
      "Ações",
    ]) {
      expect(within(tabela).getByRole("columnheader", { name: coluna })).toBeInTheDocument();
    }
    for (const antiga of ["Fotos", "IPI", "Unidade", "Comissão", "Nome"]) {
      expect(within(tabela).queryByRole("columnheader", { name: antiga })).toBeNull();
    }
  });

  it("o preço é o de tabela e a situação é texto (Ativo/Inativo)", () => {
    montar([agua, { ...alcool, ativo: false }]);
    const linhaDaAgua = screen.getByTestId("produto-2");
    expect(within(linhaDaAgua).getByText("R$ 16,00")).toBeInTheDocument();
    expect(within(linhaDaAgua).getByText("Ativo")).toBeInTheDocument();
    expect(within(linhaDaAgua).getByText("0 em estoque")).toBeInTheDocument();

    const linhaDoAlcool = screen.getByTestId("produto-7");
    expect(within(linhaDoAlcool).getByText("Inativo")).toBeInTheDocument();
    expect(within(linhaDoAlcool).getByText("R$ 8,90")).toBeInTheDocument();
  });

  it("o rodapé mostra o total do catálogo, não o da página", () => {
    montar([agua, alcool], 1141);
    expect(screen.getByTestId("resultados")).toHaveTextContent("Resultados 1 - 2 de 1141");
  });

  it("o nome abre a ficha em Sheet e o menu Ações tem texto; nada de olho/estrela soltos", () => {
    montar([agua]);
    expect(screen.getByTestId("editar-2")).toHaveTextContent("AGUA SANITARIA BILL 5 L");
    expect(screen.getByTestId("acoes-2")).toHaveTextContent("Ações");
    expect(screen.queryByTestId("alternar-2")).toBeNull();
    expect(screen.queryByTestId("destaque-2")).toBeNull();

    fireEvent.click(screen.getByTestId("editar-2"));
    expect(screen.getByTestId("form-editar-produto")).toBeInTheDocument();
    expect(screen.getByText("Editar produto")).toBeInTheDocument();
    expect(screen.getByTestId("editar-codigo")).toHaveTextContent("2");
  });

  it("mostra um cartão acessível no celular com as mesmas informações e ações", () => {
    montar([agua]);
    const cartao = screen.getByTestId("cartao-produto-2");
    expect(within(cartao).getByText("AGUA SANITARIA BILL 5 L")).toBeInTheDocument();
    expect(within(cartao).getByText("R$ 16,00")).toBeInTheDocument();
    expect(within(cartao).getByText("Código do produto")).toBeInTheDocument();
    expect(within(cartao).getByText("Ativo")).toBeInTheDocument();
    expect(within(cartao).getByTestId("acoes-cartao-2")).toHaveTextContent("Ações");
  });
});
