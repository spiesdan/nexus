/**
 * PRODUTOS — F1 de UI (código automático, EAN, ficha enxuta e lista clara).
 *
 * Cobre os critérios de UX do §5 da proposta de Produto contra o contrato do
 * Backend (POST sem codigo → P-000001; PATCH sem codigo; ean 422/409 em
 * details.ean):
 *  - cadastro não tem campo Código; toast mostra o código devolvido;
 *  - edição mostra Código do produto somente leitura e o PATCH não manda codigo;
 *  - EAN valida no cliente e no servidor (inline, sem toast como única prova);
 *  - erros: inline + resumo/foço no primeiro inválido; bloco fechado abre;
 *  - Sheet com descarte em AlertDialog e foco no título;
 *  - vazios honestos, filtros que limpam tudo, cartões em 390 px, menu Ações.
 */
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routerMock = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => routerMock }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/app/app/products/_fotos", () => ({ FotosDoProduto: () => null }));

import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { Produto } from "@/lib/schemas/produtos";
import type { TabelaDePreco } from "@/lib/schemas/precos";

import { CatalogoClient } from "@/app/app/products/_catalogo";
import {
  ProdutosClient,
  validarEan,
  validarRascunho,
} from "@/app/app/products/_client";
import { RASCUNHO_VAZIO } from "@/app/app/products/_ficha";

const EAN_VALIDO = "7891234567895";
const EAN_VALIDO_COM_SEPARADORES = "789-123 4567895";

const TEXTOS = {
  titulo: "Produtos",
  subtitulo: "",
  vazio: "Nenhum produto cadastrado ainda",
  vazioDica:
    "Cadastre o primeiro produto para o atendente de IA saber o preço e responder aos clientes.",
};

function produto(over: Partial<Produto> = {}): Produto {
  return {
    id: "id-2",
    codigo: "2",
    ean: null,
    nome: "AGUA SANITARIA BILL 5 L",
    descricao: null,
    marca: "Bill",
    categoria: "Limpeza",
    preco_cents: 1600,
    moeda: "BRL",
    custo_cents: null,
    controla_estoque: true,
    quantidade: 0,
    ativo: true,
    origem: "manual",
    imagem_url: null,
    ncm: null,
    ncm_origem: null,
    unidade: "GL",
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
    updated_at: "2026-12-23T12:00:00Z",
    ...over,
  };
}

const TABELA: TabelaDePreco = {
  id: "tab-1",
  nome: "Tabela Balcão",
  desconto_pct: 0,
  padrao: false,
  ativo: true,
  updated_at: "2026-12-23T12:00:00Z",
};

function renderProdutos(props: Partial<React.ComponentProps<typeof ProdutosClient>> = {}) {
  return render(
    <ProdutosClient
      inicial={[]}
      podeEditar
      textos={TEXTOS}
      total={0}
      pagina={1}
      porPagina={50}
      {...props}
    />,
  );
}

function preencherBasico({ nome = "Sabão em pó", preco = "10,00", ean = "" } = {}) {
  fireEvent.change(screen.getByTestId("produto-nome"), { target: { value: nome } });
  fireEvent.change(screen.getByTestId("produto-preco"), { target: { value: preco } });
  if (ean !== "") fireEvent.change(screen.getByTestId("produto-ean"), { target: { value: ean } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue({ data: null } as never);
  vi.mocked(apiClient.post).mockResolvedValue({
    data: { id: "novo", codigo: "P-000001" },
  } as never);
  vi.mocked(apiClient.patch).mockResolvedValue({ data: {} } as never);
  vi.mocked(apiClient.put).mockResolvedValue({ data: {} } as never);
  vi.mocked(apiClient.delete).mockResolvedValue({ data: {} } as never);
});

afterEach(cleanup);

describe("EAN e validação local", () => {
  const t = (s: string) => s;

  it("aceita GTIN-8/12/13/14 válido, normaliza espaços/hífens e recusa dígito errado", () => {
    expect(validarEan("", t)).toEqual({ valor: null });
    expect(validarEan(EAN_VALIDO, t)).toEqual({ valor: EAN_VALIDO });
    expect(validarEan(EAN_VALIDO_COM_SEPARADORES, t)).toEqual({ valor: EAN_VALIDO });
    expect(validarEan("96385074", t)).toEqual({ valor: "96385074" });
    expect(validarEan("036000291452", t)).toEqual({ valor: "036000291452" });
    expect(validarEan("12345678901231", t)).toEqual({ valor: "12345678901231" });
    expect(validarEan("7891234567890", t).erro).toContain("Confira os números digitados");
    expect(validarEan("123", t).erro).toContain("Use 8, 12, 13 ou 14 números");
    expect(validarEan("789123456789A", t).erro).toContain("Use 8, 12, 13 ou 14 números");
  });

  it("o exemplo do placeholder do EAN é um GTIN válido (não reprova na própria régua)", async () => {
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    const ean = await screen.findByTestId("produto-ean");
    const exemplo = ean.getAttribute("placeholder")?.match(/\d{8,14}/)?.[0] ?? "";
    expect(exemplo).not.toBe("");
    expect(validarEan(exemplo, t)).toEqual({ valor: exemplo });
  });

  it("valida custo, estoque, múltiplo, unidade e devolve todos os erros de uma vez", () => {
    const r = {
      ...RASCUNHO_VAZIO,
      nome: "A",
      preco: "10,00",
      custo: "abc",
      quantidade: "-1",
      multiplo: "1,5",
      unidade: "UNIDADE12345",
    };
    const { erros, corpo } = validarRascunho(r, t, null, null);
    expect(corpo).toBeUndefined();
    expect(erros.custo).toContain("Custo inválido");
    expect(erros.quantidade).toContain("Estoque deve ser um número inteiro");
    expect(erros.multiplo).toBe("Use um número inteiro, 1 ou mais.");
    expect(erros.unidade).toBe("Use no máximo 10 caracteres.");
    expect(erros.nome).toContain("2 letras");
  });
});

describe("cadastro e edição sem campo Código", () => {
  it("o cadastro não tem campo Código, foca o título e salva sem codigo mandando o EAN normalizado", async () => {
    renderProdutos({ inicial: [produto()], total: 1 });
    fireEvent.click(screen.getByTestId("novo-produto"));

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 2, name: "Cadastrar produto" })).toHaveFocus(),
    );
    expect(screen.queryByTestId("produto-codigo")).toBeNull();
    expect(screen.getByText("O código do produto é gerado automaticamente ao salvar.")).toBeInTheDocument();

    preencherBasico({ ean: EAN_VALIDO_COM_SEPARADORES });
    fireEvent.click(screen.getByTestId("salvar-produto"));

    await waitFor(() => expect(vi.mocked(apiClient.post)).toHaveBeenCalledTimes(1));
    const corpo = vi.mocked(apiClient.post).mock.calls[0]![1] as Record<string, unknown>;
    expect(corpo).not.toHaveProperty("codigo");
    expect(corpo.ean).toBe(EAN_VALIDO);
    expect(corpo).toMatchObject({ nome: "Sabão em pó", preco_cents: 1000 });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Produto cadastrado com o código P-000001."),
    );
    expect(routerMock.refresh).toHaveBeenCalled();
  });

  it("Salvar e cadastrar outro mantém a ficha aberta, limpa e informa o código", async () => {
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    preencherBasico();
    fireEvent.click(screen.getByTestId("salvar-e-novo"));

    await waitFor(() => expect(vi.mocked(apiClient.post)).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("form-produto")).toBeInTheDocument();
    expect((screen.getByTestId("produto-nome") as HTMLInputElement).value).toBe("");
    expect(toast.success).toHaveBeenCalledWith("Produto cadastrado com o código P-000001.");
  });

  it("a edição mostra Código do produto somente leitura, exibe o EAN e não manda codigo no PATCH", async () => {
    renderProdutos({
      inicial: [produto({ ean: EAN_VALIDO })],
      total: 1,
    });
    fireEvent.click(screen.getByTestId("editar-2"));

    expect(screen.getByTestId("form-editar-produto")).toBeInTheDocument();
    expect(screen.getByText("Editar produto")).toBeInTheDocument();
    expect(screen.getByText("2 — AGUA SANITARIA BILL 5 L")).toBeInTheDocument();
    expect(screen.getByTestId("editar-codigo")).toHaveTextContent("2");
    expect(screen.queryByTestId("editar-codigo-editor")).toBeNull();
    expect((screen.getByTestId("editar-ean") as HTMLInputElement).value).toBe(EAN_VALIDO);

    fireEvent.change(screen.getByTestId("editar-preco"), { target: { value: "18,50" } });
    fireEvent.click(screen.getByTestId("salvar-edicao"));

    await waitFor(() => expect(vi.mocked(apiClient.patch)).toHaveBeenCalledTimes(1));
    const patch = vi.mocked(apiClient.patch).mock.calls[0]![1] as Record<string, unknown>;
    expect(patch).not.toHaveProperty("codigo");
    expect(patch.ean).toBe(EAN_VALIDO);
    expect(patch.preco_cents).toBe(1850);
    expect(toast.success).toHaveBeenCalledWith("Produto atualizado.");
  });

  it("a edição mantém a moeda antiga visível e não mostra Moeda quando é BRL", () => {
    renderProdutos({ inicial: [produto()], total: 1 });
    fireEvent.click(screen.getByTestId("editar-2"));
    fireEvent.click(screen.getByTestId("editar-bloco-comissao"));
    expect(screen.queryByTestId("editar-moeda")).toBeNull();
    cleanup();

    renderProdutos({ inicial: [produto({ moeda: "USD" })], total: 1 });
    fireEvent.click(screen.getByTestId("editar-2"));
    // Bloco com moeda fora do padrão já abre na edição.
    expect((screen.getByTestId("editar-moeda") as HTMLSelectElement).value).toBe("USD");
  });

  it("na edição, Dados fiscais fica fechado quando a prontidão RTC chega completa e não há valor fiscal", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
      if (String(path).includes("/fiscal-rtc/prontidao")) {
        return { data: { produtos_pendentes: [], produtos_ativos: 1 } } as never;
      }
      return { data: null } as never;
    });
    renderProdutos({ inicial: [produto()], total: 1 });
    await waitFor(() =>
      expect(vi.mocked(apiClient.get)).toHaveBeenCalledWith("/api/v1/fiscal-rtc/prontidao"),
    );
    await waitFor(() =>
      expect(vi.mocked(apiClient.get)).toHaveBeenCalledWith("/api/v1/fiscal-settings"),
    );

    fireEvent.click(screen.getByTestId("editar-2"));
    expect(screen.getByTestId("editar-bloco-fiscais")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("editar-ncm")).toBeNull();
  });

  it("na edição, Dados fiscais abre quando a prontidão RTC aponta pendência real do produto", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
      if (String(path).includes("/fiscal-rtc/prontidao")) {
        return {
          data: {
            produtos_pendentes: [
              { id: "id-2", pendencias: [{ campo: "ncm", motivo: "Sem NCM" }] },
            ],
          },
        } as never;
      }
      return { data: null } as never;
    });
    renderProdutos({ inicial: [produto()], total: 1 });
    await waitFor(() =>
      expect(vi.mocked(apiClient.get)).toHaveBeenCalledWith("/api/v1/fiscal-rtc/prontidao"),
    );
    await waitFor(() =>
      expect(vi.mocked(apiClient.get)).toHaveBeenCalledWith("/api/v1/fiscal-settings"),
    );

    fireEvent.click(screen.getByTestId("editar-2"));
    await waitFor(() =>
      expect(screen.getByTestId("editar-bloco-fiscais")).toHaveAttribute("aria-expanded", "true"),
    );
  });

  it("ao fechar a edição aberta pelo menu Ações, o foco volta para o botão Ações", async () => {
    renderProdutos({ inicial: [produto()], total: 1 });
    fireEvent.pointerDown(screen.getByTestId("acoes-2"), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    const editar = await screen.findByRole("menuitem", { name: "Editar produto" });
    fireEvent.click(editar);
    expect(screen.getByTestId("form-editar-produto")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByTestId("form-editar-produto")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("acoes-2")).toHaveFocus());
  });
});

describe("erros inline, resumo e foco", () => {
  it("ficha vazia mostra resumo, erros por campo, aria-invalid e foco no primeiro inválido", async () => {
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    fireEvent.click(screen.getByTestId("salvar-produto"));

    const resumo = screen.getByTestId("produto-form-error-summary");
    expect(resumo).toHaveTextContent("Corrija os campos destacados para salvar o produto.");
    expect(resumo).toHaveTextContent("Nome do produto: Informe o nome do produto.");
    expect(resumo).toHaveTextContent("Preço de venda: Informe o preço de venda.");

    const nome = screen.getByTestId("produto-nome");
    expect(nome).toHaveAttribute("aria-invalid", "true");
    expect(nome).toHaveAttribute("aria-describedby", "produto-nome-error");
    expect(screen.getByTestId("produto-preco")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Informe o nome do produto.")).toHaveAttribute("role", "alert");
    await waitFor(() => expect(nome).toHaveFocus());
    expect(vi.mocked(apiClient.post)).not.toHaveBeenCalled();
  });

  it("EAN inválido vira erro inline só do campo EAN (sem resumo quando é o único)", async () => {
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    preencherBasico({ ean: "7891234567890" });
    fireEvent.click(screen.getByTestId("salvar-produto"));

    const ean = screen.getByTestId("produto-ean");
    expect(ean).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Código de barras inválido. Confira os números digitados.")).toBeInTheDocument();
    expect(screen.queryByTestId("produto-form-error-summary")).toBeNull();
    await waitFor(() => expect(ean).toHaveFocus());
    expect(vi.mocked(apiClient.post)).not.toHaveBeenCalled();
  });

  it("erro em bloco recolhido abre Dados fiscais e foca o campo inválido", async () => {
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    preencherBasico();

    fireEvent.click(screen.getByTestId("produto-bloco-fiscais"));
    fireEvent.change(screen.getByTestId("produto-ncm"), { target: { value: "123" } });
    fireEvent.click(screen.getByTestId("produto-bloco-fiscais"));
    expect(screen.queryByTestId("produto-ncm")).toBeNull();

    fireEvent.click(screen.getByTestId("salvar-produto"));
    await waitFor(() => expect(screen.getByTestId("produto-ncm")).toBeInTheDocument());
    expect(screen.getByTestId("produto-bloco-fiscais")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("produto-ncm")).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(screen.getByTestId("produto-ncm")).toHaveFocus());
    expect(vi.mocked(apiClient.post)).not.toHaveBeenCalled();
  });

  it("EAN duplicado no servidor (409 details.ean) vira erro inline com a cópia do Produto", async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(
      new ApiError(
        409,
        "conflict",
        { ean: ["Já existe um produto com esse EAN."] },
        "r",
        "Já existe um produto com esse EAN.",
      ) as never,
    );
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    preencherBasico({ ean: EAN_VALIDO });
    fireEvent.click(screen.getByTestId("salvar-produto"));

    await waitFor(() =>
      expect(screen.getByText("Já existe um produto com este código de barras.")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("produto-ean")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByTestId("form-produto")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("EAN inválido no servidor (422 details.ean) vira erro inline no campo", async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(
      new ApiError(
        422,
        "validation_failed",
        { ean: ["EAN/GTIN inválido: informe 8, 12, 13 ou 14 dígitos com dígito verificador"] },
        "r",
        "Dados inválidos.",
      ) as never,
    );
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    preencherBasico({ ean: EAN_VALIDO });
    fireEvent.click(screen.getByTestId("salvar-produto"));

    await waitFor(() =>
      expect(screen.getByText("Código de barras inválido. Confira os números digitados.")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("produto-ean")).toHaveAttribute("aria-invalid", "true");
  });

  it("falha geral do servidor fica persistente no topo, preserva o conteúdo e oferece Tentar de novo", async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(
      new ApiError(500, "internal_error", undefined, "r", "boom") as never,
    );
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    preencherBasico({ nome: "Produto preservado" });
    fireEvent.click(screen.getByTestId("salvar-produto"));

    const alerta = await screen.findByTestId("erro-servidor-produto");
    expect(alerta).toHaveAttribute("role", "alert");
    expect(alerta).toHaveTextContent("Não foi possível salvar o produto. Tente de novo.");
    expect((screen.getByTestId("produto-nome") as HTMLInputElement).value).toBe("Produto preservado");
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(within(alerta).getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(vi.mocked(apiClient.post)).toHaveBeenCalledTimes(2));
  });
});

describe("descarte de alterações e exclusão", () => {
  it("fechar a ficha com alteração digitada pede confirmação em AlertDialog", async () => {
    renderProdutos();
    fireEvent.click(screen.getByTestId("novo-produto"));
    fireEvent.change(screen.getByTestId("produto-nome"), { target: { value: "Rascunho" } });

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    const dialogo = await screen.findByRole("alertdialog");
    expect(dialogo).toHaveTextContent("Descartar alterações?");
    fireEvent.click(within(dialogo).getByRole("button", { name: "Continuar editando" }));
    expect(screen.getByTestId("form-produto")).toBeInTheDocument();
    expect((screen.getByTestId("produto-nome") as HTMLInputElement).value).toBe("Rascunho");

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Descartar" }),
    );
    await waitFor(() => expect(screen.queryByTestId("form-produto")).toBeNull());
  });

  it("excluir na edição abre AlertDialog com consequência e botão destrutivo", async () => {
    renderProdutos({ inicial: [produto()], total: 1 });
    fireEvent.click(screen.getByTestId("editar-2"));
    fireEvent.click(screen.getByTestId("excluir-produto"));

    const dialogo = await screen.findByRole("alertdialog");
    expect(dialogo).toHaveTextContent("Excluir este produto?");
    expect(dialogo).toHaveTextContent("AGUA SANITARIA BILL 5 L sai do catálogo. Isso não pode ser desfeito.");
    fireEvent.click(within(dialogo).getByRole("button", { name: "Excluir produto" }));
    await waitFor(() =>
      expect(vi.mocked(apiClient.delete)).toHaveBeenCalledWith("/api/v1/products/id-2"),
    );
  });
});

describe("vazios honestos e filtros", () => {
  it("catálogo vazio mostra o texto novo e CTA que abre o cadastro", () => {
    renderProdutos({ catalogoVazio: true });
    const vazio = screen.getByTestId("produtos-vazio");
    expect(within(vazio).getByText("Nenhum produto cadastrado ainda")).toBeInTheDocument();
    expect(
      within(vazio).getByText(
        "Cadastre o primeiro produto para o atendente de IA saber o preço e responder aos clientes.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(vazio).getByRole("button", { name: "Cadastrar produto" }));
    expect(screen.getByTestId("form-produto")).toBeInTheDocument();
  });

  it("filtro sem resultado mostra Nenhum produto encontrado e Limpar filtros limpa a URL inteira", () => {
    renderProdutos({
      categoriaInicial: "Limpeza",
      statusInicial: "ativos",
      catalogoVazio: false,
    });
    const vazio = screen.getByTestId("produtos-sem-resultado");
    expect(within(vazio).getByText("Nenhum produto encontrado")).toBeInTheDocument();
    expect(
      within(vazio).getByText("Tente outro termo ou limpe os filtros para ver o catálogo inteiro."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Nenhum produto cadastrado ainda")).toBeNull();

    fireEvent.click(within(vazio).getByRole("button", { name: "Limpar filtros" }));
    expect(routerMock.replace).toHaveBeenCalledWith("/app/products");
  });

  it("Sem foto vazio diz que todo o catálogo tem foto, não que o catálogo está vazio", () => {
    renderProdutos({
      semFotoInicial: true,
      semFotoTotal: 0,
      catalogoVazio: false,
    });
    const vazio = screen.getByTestId("sem-fotos-vazio");
    expect(within(vazio).getByText("Todo o catálogo tem foto")).toBeInTheDocument();
    expect(within(vazio).getByText("Nenhum produto está sem imagem agora.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum produto cadastrado ainda")).toBeNull();
  });
});

describe("navegação, lista e ações", () => {
  it("fileira interna tem Todos, Sem foto (N) e Gerenciar estoque; busca e filtros têm rótulo visível", () => {
    renderProdutos({ inicial: [produto()], total: 1, semFotoTotal: 3 });

    expect(screen.getByTestId("aba-todos")).toHaveTextContent("Todos");
    expect(screen.getByTestId("aba-todos")).toHaveAttribute("aria-current", "page");
    expect(screen.getByTestId("aba-sem-fotos")).toHaveTextContent("Sem foto (3)");
    expect(screen.getByRole("link", { name: "Gerenciar estoque" })).toHaveAttribute("href", "/app/estoque");
    expect(screen.queryByText("Importar fotos")).toBeNull();
    expect(screen.queryByText("Produtos e tabelas")).toBeNull();
    expect(screen.queryByText("Importar fotos")).toBeNull();

    expect(screen.getByPlaceholderText("Buscar por nome, código, marca ou EAN")).toBeInTheDocument();
    expect(screen.getByLabelText("Categoria")).toBeInTheDocument();
    expect(screen.getByLabelText("Situação")).toBeInTheDocument();
    const status = screen.getByLabelText("Situação") as HTMLSelectElement;
    expect([...status.options].map((o) => o.textContent)).toEqual(["Todos", "Ativos", "Inativos"]);
  });

  it("menu Ações tem itens com texto e, sem tabelas, explica e oferece o caminho", async () => {
    renderProdutos({ inicial: [produto()], total: 1, tabelas: [] });
    const gatilho = screen.getByTestId("acoes-2");
    expect(gatilho).toHaveTextContent("Ações");
    fireEvent.pointerDown(gatilho, { button: 0, ctrlKey: false, pointerType: "mouse" });

    const itemEditar = await screen.findByRole("menuitem", { name: "Editar produto" });
    expect(itemEditar).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Inativar produto" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Destacar" })).toBeInTheDocument();
    expect(screen.getByText("Nenhuma tabela de preço cadastrada")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Criar em Categorias e tabelas" })).toHaveAttribute(
      "href",
      "/app/products?config=tabelas",
    );
  });

  it("menu Ações com tabelas lista os nomes e adiciona o produto à tabela escolhida", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
      if (String(path).includes("/price-tables/tab-1")) {
        return { data: { itens: [] } } as never;
      }
      return { data: null } as never;
    });
    renderProdutos({ inicial: [produto()], total: 1, tabelas: [TABELA] });
    const gatilho = screen.getByTestId("acoes-2");
    fireEvent.pointerDown(gatilho, { button: 0, ctrlKey: false, pointerType: "mouse" });
    const item = await screen.findByRole("menuitem", { name: "Tabela Balcão" });
    fireEvent.click(item);

    await waitFor(() =>
      expect(vi.mocked(apiClient.put)).toHaveBeenCalledWith("/api/v1/price-tables/tab-1/items", {
        itens: [{ product_id: "id-2", preco_cents: null }],
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Adicionado em Tabela Balcão");
  });

  it("mostra selos com palavra, preço promocional e cartão mobile com as mesmas informações", () => {
    const p = produto({
      preco_promocional_cents: 1290,
      destaque: true,
      codigo: "P-000123",
    });
    renderProdutos({ inicial: [p], total: 1 });
    const linha = screen.getByTestId("produto-P-000123");
    expect(within(linha).getByText("Promoção")).toBeInTheDocument();
    expect(within(linha).getByText("Destaque")).toBeInTheDocument();
    expect(within(linha).getByText("R$ 16,00")).toBeInTheDocument();
    expect(within(linha).getByText("R$ 12,90")).toBeInTheDocument();
    expect(within(linha).getByText("Ativo")).toBeInTheDocument();

    const cartao = screen.getByTestId("cartao-produto-P-000123");
    expect(within(cartao).getByText("Código do produto")).toBeInTheDocument();
    expect(within(cartao).getByText("P-000123")).toBeInTheDocument();
    expect(within(cartao).getByText("R$ 12,90")).toBeInTheDocument();
    expect(within(cartao).getByRole("button", { name: "Ações de AGUA SANITARIA BILL 5 L" })).toBeInTheDocument();
  });

  it("a aba do topo se chama Categorias e tabelas, não Configurações", () => {
    render(
      <CatalogoClient
        produtos={[]}
        fotosPorProduto={{}}
        categorias={[]}
        tabelas={[]}
        podeEditar
        textosProdutos={TEXTOS}
        total={0}
        pagina={1}
        porPagina={50}
      />,
    );
    expect(screen.getByRole("tab", { name: "Categorias e tabelas" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Configurações" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Produtos" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Promoções" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Destaques" })).toBeInTheDocument();
  });
});
