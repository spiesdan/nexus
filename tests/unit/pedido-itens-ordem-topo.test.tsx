/**
 * A ORDEM DOS ITENS DO PEDIDO É "MAIS NOVO PRIMEIRO".
 *
 * Regra do dono (18/12/2026): ao adicionar A, B, C nessa ordem, a lista mostra
 * C, B, A de cima para baixo. Produto já existente incrementa a linha sem sair
 * do lugar; remover e readicionar leva ao topo; rascunho preserva a ordem.
 *
 * O payload `itens` sai na mesma ordem visual (topo → base). O servidor grava
 * `posicao = indice` (0 = topo) e as leituras continuam `order("posicao")`
 * ascendente: pedidos novos já nascem assim e pedidos existentes não mudam.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OrderEditor } from "@/app/app/pedidos/novo/_editor";
import { apiClient } from "@/lib/api/client";
import type { Produto } from "@/lib/schemas/produtos";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const ESCOPO = "org-teste:user-teste";
const CHAVE_RASCUNHO = `pedido-rascunho:${ESCOPO}`;

const ALFA = produto({
  id: "prod-a",
  codigo: "A-001",
  nome: "Produto Alfa",
  preco_cents: 1000,
  categoria: "limpeza",
});
const BETA = produto({
  id: "prod-b",
  codigo: "B-001",
  nome: "Produto Beta",
  preco_cents: 2000,
  categoria: "limpeza",
});
const GAMA = produto({
  id: "prod-c",
  codigo: "C-001",
  nome: "Produto Gama",
  preco_cents: 3000,
  categoria: "limpeza",
});
const REMOTO = produto({
  id: "prod-remoto",
  codigo: "R-001",
  nome: "Produto Remoto",
  preco_cents: 4000,
  categoria: "outros",
});
const PRODUTOS = [ALFA, BETA, GAMA];

const BILL = {
  id: "c-bill",
  fantasia: "Bill Higiene",
  display_name: "BILL COMERCIO DE ESTOPAS LTDA",
  name: "BILL COMERCIO DE ESTOPAS LTDA",
  phone_number: "+5531999990000",
  email: "bill@teste.local",
};

const TEXTO = {
  titulo: "Novo pedido",
  subtitulo: "Busque o cliente e finalize.",
  cliente: "Cliente",
  buscarCliente: "Buscar cliente",
  clienteAvulso: "Cliente avulso",
  condicao: "Condição",
  formaPagamento: "Forma de pagamento",
  prazoLivre: "Prazo livre",
  prazoPrecisaNf: "Prazo com NF",
  exigeNf: "Nota fiscal",
  exigeNfOpcao: "Este pedido é com NF",
  observacoes: "Observações",
  informacoesFiscais: "Informações fiscais (NF-e)",
  informacoesFiscaisDica: "Vai no infCpl da nota.",
  obsInterna: "Observação interna",
  endereco: "Endereço",
  enderecoExemplo: "Rua, número",
  transportadora: "Transportadora",
  tabelaPreco: "Tabela",
  semTabela: "Preço base",
  relacionados: "Relacionados",
  adicionar: "Adicionar",
  historico: "Histórico",
  rascunhoRestaurado: "Rascunho anterior restaurado",
  rascunhoDeOutroCliente: "Há um rascunho de outro cliente",
  rascunhoDeOutroClienteDesc: "Escolha qual manter.",
  usarClienteDoLink: "Usar o cliente do link",
  continuarRascunho: "Continuar o rascunho",
  produtos: "Produtos",
  buscarProduto: "Buscar produto",
  subtotal: "Subtotal",
  desconto: "Desconto",
  frete: "Frete",
  total: "Total",
  margem: "Margem",
  comissao: "Comissão",
  aguardandoAprovacao: "Aguardando aprovação",
  salvarRascunho: "Salvar rascunho",
  finalizar: "Gerar pedido",
  revisar: "Revisar",
  pedidoCriado: "Pedido criado",
};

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

function montar(
  props: {
    produtos?: Produto[];
    contatoInicial?: string | null;
    contatos?: (typeof BILL)[];
  } = {},
) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <OrderEditor
        produtos={props.produtos ?? PRODUTOS}
        contatos={props.contatos ?? [BILL]}
        contatoInicial={props.contatoInicial ?? null}
        tabelas={[]}
        verMargem={false}
        comissaoPct={null}
        descontoMaxVendedorPct={5}
        nomeOrganizacao="Org de teste"
        nomeVendedor="Vendedor"
        escopoDoRascunho={ESCOPO}
        textos={TEXTO}
      />
    </QueryClientProvider>,
  );
}

function nomesNaTela(): string[] {
  const lista = screen.queryByTestId("itens-do-pedido");
  if (!lista) return [];
  return within(lista)
    .getAllByRole("listitem")
    .map((item) => item.querySelector("p")?.textContent?.trim() ?? "");
}

async function adicionarPelaBusca(termo: string, nome: string) {
  const campo = screen.getByRole("combobox", { name: "Buscar produto" }) as HTMLInputElement;
  fireEvent.change(campo, { target: { value: termo } });
  const opcoes = await screen.findAllByRole("option");
  const alvo = opcoes.find((opcao) => (opcao.textContent ?? "").includes(nome));
  expect(alvo, `opção de busca para ${nome}`).toBeTruthy();
  fireEvent.click(alvo!);
  await waitFor(() => expect(campo.value).toBe(""));
}

function linhaDoRascunho(p: Produto, quantidade = 1) {
  return {
    key: `${p.id}-1`,
    product_id: p.id,
    codigo: p.codigo,
    nome: p.nome,
    quantidade,
    permite_fracao: false,
    precoTexto: (p.preco_cents / 100).toFixed(2).replace(".", ","),
    descontoPct: 0,
    estoque: null,
    unidade: "un",
    multiplo: 1,
    origemPreco: "base" as const,
  };
}

function semearRascunho(linhas: ReturnType<typeof linhaDoRascunho>[]) {
  window.localStorage.setItem(
    CHAVE_RASCUNHO,
    JSON.stringify({
      salvoEm: Date.now(),
      dados: {
        chavePedido: "chave-fixa",
        contatoId: null,
        clienteNome: "Cliente do rascunho",
        linhas,
        condicao: "",
        formaPagamento: "",
        exigeNf: false,
        observacoes: "",
        informacoesFiscais: "",
        obsInterna: "",
        endereco: "",
        transportadora: "",
        rastreamento: "",
        contatoNoCliente: "",
        tabelaId: "",
        descontoTexto: "",
        descontoPctTexto: "",
        freteTexto: "",
      },
    }),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.get).mockResolvedValue({ data: [] } as never);
  vi.mocked(apiClient.post).mockReset();
  vi.mocked(apiClient.post).mockResolvedValue({
    data: { id: "ped-1", numero: 7, aprovacao_necessaria: false },
  } as never);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("ordem dos itens no criador de pedido — mais novo no topo", () => {
  it("A, B, C entram nessa ordem e aparecem C, B, A no DOM, no rascunho e no payload", async () => {
    montar();
    await adicionarPelaBusca("Alfa", "Produto Alfa");
    await adicionarPelaBusca("Beta", "Produto Beta");
    await adicionarPelaBusca("Gama", "Produto Gama");

    expect(nomesNaTela()).toEqual(["Produto Gama", "Produto Beta", "Produto Alfa"]);

    // O autosave grava a mesma ordem visual (topo -> base), não a de inclusão.
    await waitFor(
      () => {
        const cru = window.localStorage.getItem(CHAVE_RASCUNHO);
        expect(cru).toBeTruthy();
        const salvo = JSON.parse(cru!) as {
          dados: { linhas: { nome: string }[] };
        };
        expect(salvo.dados.linhas.map((l) => l.nome)).toEqual([
          "Produto Gama",
          "Produto Beta",
          "Produto Alfa",
        ]);
      },
      { timeout: 4000 },
    );

    fireEvent.change(document.getElementById("busca-cliente")!, {
      target: { value: "Cliente Teste" },
    });
    fireEvent.click(screen.getByTestId("gerar-pedido"));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));

    const [url, corpo] = vi.mocked(apiClient.post).mock.calls[0] as [
      string,
      { itens: { product_id: string }[] },
    ];
    expect(url).toBe("/api/v1/commercial-orders");
    expect(corpo.itens.map((item) => item.product_id)).toEqual(["prod-c", "prod-b", "prod-a"]);
  });

  it("produto já existente incrementa a linha sem duplicar nem mudar de posição", async () => {
    montar();
    await adicionarPelaBusca("Alfa", "Produto Alfa");
    await adicionarPelaBusca("Beta", "Produto Beta");
    expect(nomesNaTela()).toEqual(["Produto Beta", "Produto Alfa"]);

    await adicionarPelaBusca("Alfa", "Produto Alfa");
    expect(nomesNaTela()).toEqual(["Produto Beta", "Produto Alfa"]);

    const itens = within(screen.getByTestId("itens-do-pedido")).getAllByRole("listitem");
    expect(itens).toHaveLength(2);
    const qtdAlfa = within(itens[1]!).getByRole("spinbutton", {
      name: /Quantidade/,
    }) as HTMLInputElement;
    expect(qtdAlfa.value).toBe("2");
  });

  it("remover e readicionar leva o produto para o topo", async () => {
    montar();
    await adicionarPelaBusca("Alfa", "Produto Alfa");
    await adicionarPelaBusca("Beta", "Produto Beta");
    expect(nomesNaTela()).toEqual(["Produto Beta", "Produto Alfa"]);

    const itemAlfa = within(screen.getByTestId("itens-do-pedido"))
      .getAllByRole("listitem")
      .find((li) => li.textContent?.includes("Produto Alfa"));
    expect(itemAlfa).toBeTruthy();
    fireEvent.click(within(itemAlfa!).getByRole("button", { name: "Remover item" }));
    expect(nomesNaTela()).toEqual(["Produto Beta"]);

    await adicionarPelaBusca("Alfa", "Produto Alfa");
    expect(nomesNaTela()).toEqual(["Produto Alfa", "Produto Beta"]);
  });

  it("rascunho salvo preserva a ordem que está gravada e não a inverte", async () => {
    semearRascunho([linhaDoRascunho(GAMA), linhaDoRascunho(BETA), linhaDoRascunho(ALFA)]);
    montar();
    await waitFor(() =>
      expect(nomesNaTela()).toEqual(["Produto Gama", "Produto Beta", "Produto Alfa"]),
    );

    cleanup();
    window.localStorage.clear();
    semearRascunho([linhaDoRascunho(ALFA), linhaDoRascunho(BETA)]);
    montar();
    await waitFor(() => expect(nomesNaTela()).toEqual(["Produto Alfa", "Produto Beta"]));
  });

  it("busca remota e Enter também colocam o item novo no topo", async () => {
    vi.mocked(apiClient.get).mockImplementation((url: string) => {
      if (url.includes("/api/v1/products?busca=")) {
        return Promise.resolve({ data: [REMOTO] }) as never;
      }
      return Promise.resolve({ data: [] }) as never;
    });
    montar();
    await adicionarPelaBusca("Alfa", "Produto Alfa");

    await adicionarPelaBusca("Remoto", "Produto Remoto");
    expect(nomesNaTela()).toEqual(["Produto Remoto", "Produto Alfa"]);

    const campo = screen.getByRole("combobox", { name: "Buscar produto" });
    fireEvent.change(campo, { target: { value: "Beta" } });
    fireEvent.keyDown(campo, { key: "Enter", code: "Enter" });
    await waitFor(() =>
      expect(nomesNaTela()).toEqual(["Produto Beta", "Produto Remoto", "Produto Alfa"]),
    );
  });

  it("relacionados e afins entram pelo mesmo adicionar e ficam no topo", async () => {
    vi.mocked(apiClient.get).mockImplementation((url: string) => {
      if (url.includes("/api/v1/products/afins?")) {
        return Promise.resolve({
          data: {
            afins: [
              {
                product_id: "prod-c",
                vezes_junto: 3,
                nome: "Produto Gama",
                codigo: "C-001",
                preco_cents: 3000,
              },
            ],
            recorrentes: [],
          },
        }) as never;
      }
      return Promise.resolve({ data: [] }) as never;
    });
    montar();
    await adicionarPelaBusca("Alfa", "Produto Alfa");

    const afim = await screen.findByRole(
      "button",
      { name: /Produto Gama \(3x\)/ },
      { timeout: 2500 },
    );
    fireEvent.click(afim);
    expect(nomesNaTela()).toEqual(["Produto Gama", "Produto Alfa"]);

    fireEvent.click(screen.getByRole("button", { name: /\+ Produto Beta/ }));
    expect(nomesNaTela()).toEqual(["Produto Beta", "Produto Gama", "Produto Alfa"]);
  });

  it("reposição sugerida pelo histórico entra no topo com a quantidade sugerida", async () => {
    const agora = Date.now();
    const diasAtras = (dias: number) => new Date(agora - dias * 86400000).toISOString();
    const pedidos = [
      { id: "ped-1", numero: 1, status: "aprovado", total_cents: 3000, created_at: diasAtras(30) },
      { id: "ped-2", numero: 2, status: "aprovado", total_cents: 3000, created_at: diasAtras(60) },
    ];
    const itemGama = {
      product_id: GAMA.id,
      produto_nome: GAMA.nome,
      quantidade: 2,
      preco_unit_cents: 1500,
      subtotal_cents: 3000,
    };
    vi.mocked(apiClient.get).mockImplementation((url: string) => {
      if (url === "/api/v1/commercial-orders?contact_id=c-bill") {
        return Promise.resolve({ data: pedidos }) as never;
      }
      if (url === "/api/v1/commercial-orders/ped-1" || url === "/api/v1/commercial-orders/ped-2") {
        return Promise.resolve({ data: { itens: [itemGama] } }) as never;
      }
      if (url === "/api/v1/contacts/c-bill") {
        return Promise.resolve({ data: {} }) as never;
      }
      return Promise.resolve({ data: [] }) as never;
    });

    montar({ contatoInicial: BILL.id });
    const botaoReposicao = await screen.findByRole("button", { name: "Adicionar" });
    fireEvent.click(botaoReposicao);

    expect(nomesNaTela()).toEqual(["Produto Gama"]);
    const item = within(screen.getByTestId("itens-do-pedido")).getByRole("listitem");
    expect(
      (within(item).getByRole("spinbutton", { name: /Quantidade/ }) as HTMLInputElement).value,
    ).toBe("2");
  });

  it("Adicionar com IA também usa o mesmo adicionar e põe os novos acima dos existentes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            itens: [
              {
                chave: "ia-1",
                descricao: "Alfa",
                quantidade: 1,
                produto_id: ALFA.id,
                confianca: "alta",
                candidatos: [],
                numeros_ignorados: [],
              },
              {
                chave: "ia-2",
                descricao: "Beta",
                quantidade: 1,
                produto_id: BETA.id,
                confianca: "alta",
                candidatos: [],
                numeros_ignorados: [],
              },
            ],
            total_extraido: 2,
          },
        }),
      }),
    );

    montar();
    await adicionarPelaBusca("Gama", "Produto Gama");
    fireEvent.click(screen.getByTestId("adicionar-com-ia"));
    const texto = await screen.findByLabelText("Ou escreva/cole os itens");
    fireEvent.change(texto, { target: { value: "Alfa e Beta" } });
    fireEvent.click(screen.getByRole("button", { name: "Encontrar produtos" }));
    await screen.findByText("Confira os produtos encontrados");
    fireEvent.click(screen.getByRole("button", { name: /Adicionar ao pedido/ }));

    await waitFor(() =>
      expect(nomesNaTela()).toEqual(["Produto Beta", "Produto Alfa", "Produto Gama"]),
    );
  });
});
