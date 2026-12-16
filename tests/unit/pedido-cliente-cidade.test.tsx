/**
 * A CIDADE NA BUSCA DE CLIENTE DO PEDIDO.
 *
 * Nome e telefone não distinguem duas lojas homônimas de cidades diferentes —
 * o vendedor escolhia no chute. A segunda linha mostra "telefone · Cidade/UF"
 * quando o cadastro tem, e nada de "null" quando não tem.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CustomerSelector,
  cnpjFormatadoDoContato,
  filtrarContatos,
  type ContatoOpcao,
} from "@/app/app/pedidos/novo/_cliente";
import { OrderEditor } from "@/app/app/pedidos/novo/_editor";
import { apiClient } from "@/lib/api/client";
import type { Produto } from "@/lib/schemas/produtos";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
}));

// A busca remota é reforço: a lista local responde primeiro. Aqui ela é
// neutralizada por padrão para o teste provar o que vem do cadastro, não o
// que a rede traz; quem testa o caminho remoto troca a resposta do mock.
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async () => ({ data: [], meta: {} })),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.get).mockResolvedValue({ data: [], meta: {} } as never);
  vi.mocked(apiClient.post).mockReset();
  window.localStorage.clear();
});
beforeEach(() => {
  window.localStorage.clear();
});

const textos = {
  cliente: "Cliente",
  buscarCliente: "Buscar cliente…",
  clienteAvulso: "Cliente avulso",
};

function renderizar(contatos: ContatoOpcao[]) {
  return render(
    <CustomerSelector
      contatos={contatos}
      contatoId={null}
      clienteNome=""
      aoEscolher={() => {}}
      textos={textos}
    />,
  );
}

function contato(parcial: Partial<ContatoOpcao> & { id: string; display_name: string }): ContatoOpcao {
  return {
    fantasia: null,
    name: null,
    phone_number: null,
    email: null,
    ...parcial,
  };
}

describe("seletor de cliente do pedido — cidade na lista", () => {
  it("mostra nome na primeira linha e telefone + cidade/UF na segunda", () => {
    renderizar([
      contato({
        id: "c1",
        display_name: "Mercado São José",
        phone_number: "+5547999999999",
        cidade: "Canoinhas",
        uf: "sc",
      }),
    ]);

    // Uma letra basta para a lista local filtrar — não dispara a busca remota.
    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "M" } });

    const opcao = screen.getByRole("button", { name: /Mercado São José/ });
    expect(opcao).toHaveTextContent("Canoinhas/SC");
    // O e2e escolhe pelo nome: a cidade não pode virar o começo do rótulo.
    expect(opcao.textContent?.trim()).toMatch(/^Mercado São José/);
  });

  it("sem cidade, a segunda linha fica só com o telefone — nada de 'null'", () => {
    renderizar([
      contato({
        id: "c2",
        display_name: "Mercado Sem Endereço",
        phone_number: "+5547988887777",
        cidade: null,
        uf: null,
      }),
    ]);

    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "M" } });

    const opcao = screen.getByRole("button", { name: /Mercado Sem Endereço/ });
    expect(opcao).not.toHaveTextContent("null");
    expect(opcao).toHaveTextContent("+5547988887777");
  });

  it("cidade sozinha (sem UF) aparece sem barra solta", () => {
    renderizar([
      contato({ id: "c3", display_name: "Mercado de Irati", cidade: "Irati", uf: null }),
    ]);

    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "M" } });

    const opcao = screen.getByRole("button", { name: /Mercado de Irati/ });
    expect(opcao).toHaveTextContent("Irati");
    expect(opcao).not.toHaveTextContent("Irati/");
  });
});

describe("seletor de cliente do pedido — CNPJ na sugestão e na busca", () => {
  const CNPJ = "11222333000181";
  const CNPJ_FORMATADO = "11.222.333/0001-81";

  it("mostra nome na 1ª linha e CNPJ formatado · telefone · Cidade/UF na 2ª", () => {
    renderizar([
      contato({
        id: "c-cnpj",
        display_name: "Mercado São José",
        phone_number: "+5547999999999",
        cidade: "Canoinhas",
        uf: "sc",
        cnpj: CNPJ,
      }),
    ]);

    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "M" } });

    const opcao = screen.getByRole("button", { name: /Mercado São José/ });
    expect(opcao.textContent?.trim()).toMatch(/^Mercado São José/);
    expect(opcao).toHaveTextContent(
      `CNPJ ${CNPJ_FORMATADO} · +5547999999999 · Canoinhas/SC`,
    );
    // O nome acessível leva nome, CNPJ formatado, telefone e Cidade/UF.
    const rotulo = opcao.getAttribute("aria-label") ?? "";
    expect(rotulo).toContain("Mercado São José");
    expect(rotulo).toContain(`CNPJ ${CNPJ_FORMATADO}`);
    expect(rotulo).toContain("+5547999999999");
    expect(rotulo).toContain("Canoinhas/SC");
  });

  it("sem CNPJ (nulo, vazio, inválido ou 11 dígitos) não mostra CNPJ, 'null' nem separador solto", () => {
    const semCnpj = [
      contato({ id: "c-nulo", display_name: "Cliente Nulo", cnpj: null }),
      contato({ id: "c-vazio", display_name: "Cliente Vazio", cnpj: "   " }),
      contato({ id: "c-curto", display_name: "Cliente Curto", cnpj: "123" }),
      contato({ id: "c-cpf", display_name: "Cliente Onze", cnpj: "42040906991" }),
      contato({ id: "c-lixo", display_name: "Cliente Lixo", cnpj: "lixo" }),
      contato({
        id: "c-meta-cpf",
        display_name: "Cliente Meta CPF",
        cnpj: null,
        tipo_pessoa: "F",
        source_metadata: { mercos: { documento: "420.409.069-91" } },
      }),
    ];
    renderizar(semCnpj);

    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "Cliente" } });

    for (const nome of [
      "Cliente Nulo",
      "Cliente Vazio",
      "Cliente Curto",
      "Cliente Onze",
      "Cliente Lixo",
      "Cliente Meta CPF",
    ]) {
      const opcao = screen.getByRole("button", { name: new RegExp(nome) });
      expect(opcao).not.toHaveTextContent("CNPJ");
      expect(opcao).not.toHaveTextContent("420.409.069-91");
      expect(opcao).not.toHaveTextContent("42040906991");
      expect(opcao).not.toHaveTextContent("null");
      expect(opcao.textContent?.trim()).not.toMatch(/[·—]$/);
    }
    expect(cnpjFormatadoDoContato(semCnpj[3])).toBeNull();
    expect(cnpjFormatadoDoContato(semCnpj[4])).toBeNull();
    expect(cnpjFormatadoDoContato(semCnpj[5])).toBeNull();
  });

  it("CNPJ sozinho, sem telefone nem cidade, sai sem separador solto", () => {
    renderizar([
      contato({
        id: "c-so-cnpj",
        display_name: "Empresa Só CNPJ",
        cnpj: CNPJ,
        phone_number: null,
        cidade: null,
        uf: null,
      }),
    ]);

    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "Empresa" } });
    const opcao = screen.getByRole("button", { name: /Empresa Só CNPJ/ });
    expect(opcao).toHaveTextContent(`CNPJ ${CNPJ_FORMATADO}`);
    expect(opcao).not.toHaveTextContent("·");
    expect(opcao.getAttribute("aria-label")).toBe(`Empresa Só CNPJ — CNPJ ${CNPJ_FORMATADO}`);
  });

  it("lote local: acha por CNPJ formatado, só dígitos e trecho de 8 dígitos", () => {
    const contatoCnpj = contato({
      id: "c-local",
      display_name: "Mercado Local",
      cnpj: CNPJ,
      cidade: "Mafra",
      uf: "SC",
    });
    for (const termo of [CNPJ_FORMATADO, CNPJ, "11.222.333", "11222333"]) {
      expect(filtrarContatos([contatoCnpj], [], termo).map((c) => c.id), termo).toEqual([
        "c-local",
      ]);
    }
  });

  it("lote local: metadado de 14 dígitos acha; metadado CPF e 11 dígitos puros não", () => {
    const doMercos = contato({
      id: "c-meta",
      display_name: "Empresa Mercos",
      cnpj: null,
      source_metadata: { mercos: { documento: CNPJ_FORMATADO } },
    });
    expect(filtrarContatos([doMercos], [], CNPJ).map((c) => c.id)).toEqual(["c-meta"]);
    expect(filtrarContatos([doMercos], [], CNPJ_FORMATADO).map((c) => c.id)).toEqual(["c-meta"]);

    const comOnzeDentro = contato({
      id: "c-onze",
      display_name: "Empresa Onze",
      cnpj: "12345678901123",
    });
    expect(filtrarContatos([comOnzeDentro], [], "12345678901")).toEqual([]);
    expect(filtrarContatos([comOnzeDentro], [], "12345678901").length).toBe(0);
    // CPF guardado por engano em `cnpj` (11 dígitos) nunca vira CNPJ.
    const cpfNaColuna = contato({
      id: "c-cpf-coluna",
      display_name: "Cliente CPF",
      cnpj: "42040906991",
    });
    expect(filtrarContatos([cpfNaColuna], [], "42040906991")).toEqual([]);
    expect(cnpjFormatadoDoContato(cpfNaColuna)).toBeNull();
  });

  it("busca remota: manda o texto cru em ?search= e mostra CNPJ de metadado", async () => {
    const remoto = contato({
      id: "c-remoto",
      display_name: "Empresa Remota",
      cnpj: null,
      tipo_pessoa: "J",
      cidade: "Canoinhas",
      uf: "SC",
      source_metadata: { mercos: { documento: CNPJ_FORMATADO } },
    });
    vi.mocked(apiClient.get).mockImplementation((url: string) =>
      Promise.resolve(
        String(url).includes("/api/v1/contacts?search=") ? { data: [remoto], meta: {} } : { data: [] },
      ) as never,
    );

    renderizar([]);
    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: CNPJ_FORMATADO } });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Empresa Remota/ })).toBeTruthy(),
    );
    const opcao = screen.getByRole("button", { name: /Empresa Remota/ });
    expect(opcao).toHaveTextContent(`CNPJ ${CNPJ_FORMATADO} · Canoinhas/SC`);
    expect(
      vi.mocked(apiClient.get).mock.calls.some(([url]) =>
        String(url).includes(
          `/api/v1/contacts?search=${encodeURIComponent(CNPJ_FORMATADO)}&limit=12`,
        ),
      ),
    ).toBe(true);
  });

  it("contato criado no diálogo inline entra no seletor com o CNPJ, sem recarregar", async () => {
    const criado = {
      id: "c-novo-inline",
      name: "Nova Empresa LTDA",
      display_name: "Nova Empresa LTDA",
      phone_number: "+5547999999999",
      email: "nova@empresa.test",
      cidade: "Mafra",
      uf: "SC",
      cnpj: "11222333000181",
    };
    vi.mocked(apiClient.post).mockResolvedValue({ data: criado } as never);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <OrderEditor
          produtos={[] as Produto[]}
          contatos={[]}
          tabelas={[]}
          verMargem={false}
          comissaoPct={null}
          descontoMaxVendedorPct={5}
          nomeOrganizacao="Org de teste"
          nomeVendedor="Vendedor"
          escopoDoRascunho="org:user"
          textos={{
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
            rascunhoRestaurado: "Rascunho restaurado",
            rascunhoDeOutroCliente: "Rascunho de outro cliente",
            rascunhoDeOutroClienteDesc: "Escolha.",
            usarClienteDoLink: "Usar cliente do link",
            continuarRascunho: "Continuar rascunho",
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
          }}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cadastrar novo cliente" }));
    fireEvent.change(screen.getByLabelText("CNPJ"), {
      target: { value: "11.222.333/0001-81" },
    });
    fireEvent.change(screen.getByLabelText("Razão social"), {
      target: { value: "Nova Empresa LTDA" },
    });
    fireEvent.change(screen.getByLabelText("Telefone"), {
      target: { value: "(47) 99999-9999" },
    });
    fireEvent.change(screen.getByLabelText("Cidade"), { target: { value: "Mafra" } });
    fireEvent.change(screen.getByLabelText("UF"), { target: { value: "SC" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar cliente" }));

    await waitFor(() =>
      expect(vi.mocked(apiClient.post)).toHaveBeenCalledWith(
        "/api/v1/contacts",
        expect.objectContaining({ cnpj: "11222333000181" }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const campo = document.getElementById("busca-cliente") as HTMLInputElement;
    expect(campo.value).toBe("Nova Empresa LTDA");
    fireEvent.change(campo, { target: { value: "11.222.333/0001-81" } });
    const opcao = screen.getByRole("button", { name: /Nova Empresa LTDA/ });
    expect(opcao).toHaveTextContent("CNPJ 11.222.333/0001-81 · +5547999999999 · Mafra/SC");
  });
});
