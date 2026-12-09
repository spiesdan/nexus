/**
 * "EM ABERTO" NA LISTA E NO FILTRO.
 *
 * O rótulo mudou, o dado não: o filtro continua mandando `status=concluido`
 * para o servidor, então devolve exatamente os mesmos pedidos de antes. A pill
 * deixa de usar verde (que lia como fluxo terminado) e passa a usar o tom de
 * espera.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({ useConfirmar: () => vi.fn() }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { PedidosClient } from "@/app/app/pedidos/_client";
import { PillDoStatus } from "@/app/app/pedidos/_pills";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { apiClient } from "@/lib/api/client";
import { ROTULO_DO_STATUS, type PedidoComercial } from "@/lib/schemas/pedidos";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Textos = ComponentProps<typeof PedidosClient>["textos"];

const TEXTOS: Textos = {
  titulo: "Pedidos",
  subtitulo: "Os pedidos da loja.",
  vazio: "Nenhum pedido ainda",
  vazioDica: "Crie o primeiro pedido no botão acima.",
  novo: "Novo pedido",
  relatorios: "Relatórios",
  todosStatus: "Todos os status",
  todasOrigens: "Todas as origens",
  verPdf: "Ver",
  baixarPdf: "Baixar",
  buscar: "Buscar",
  condicao: "Pagamento",
  valorMin: "Valor mín (R$)",
  valorMax: "Valor máx (R$)",
  meus: "Só meus pedidos",
  salvarFiltro: "Salvar filtro",
  nomeFiltro: "Nome do filtro…",
  statusLabel: "Status",
  avancados: "Filtros avançados",
  limpar: "Limpar filtros",
  salvos: "Filtros salvos",
  excluir: "Excluir",
  tabela: "Tabela",
  quadro: "Quadro",
  cartoes: "Cartões",
  selecionarTodos: "Selecionar todos",
  avancarSelecionados: "Avançar",
  aprovarSelecionados: "Aprovar",
  cancelarSelecionados: "Cancelar",
  excluirSelecionados: "Excluir",
  exportar: "Exportar CSV",
  imprimirSelecionados: "Imprimir",
  duplicar: "Duplicar",
  historico: "Histórico",
  avancar: "Avançar",
  cancelar: "Cancelar",
  verDetalhe: "Detalhe",
};

const PEDIDO: PedidoComercial = {
  id: "f323e73d-29d9-476a-b144-6198e05f1004",
  numero: 19538,
  contact_id: "contato-1",
  cliente_nome: "VITINS ODONTOLOGIA LTDA",
  cliente_documento: "04553316000161",
  created_by: null,
  vendedor_user_id: null,
  status: "concluido",
  origem: "mercos",
  moeda: "BRL",
  subtotal_cents: 42600,
  desconto_cents: 0,
  desconto_pct: null,
  frete_cents: 0,
  total_cents: 42600,
  condicao_pagamento: "28 dias",
  exige_nf: true,
  forma_pagamento: null,
  price_table_id: null,
  informacoes_fiscais: null,
  observacoes: null,
  obs_interna: null,
  endereco_entrega: null,
  transportadora_nome: null,
  rastreamento: null,
  contato_no_cliente: null,
  modalidade_frete: "9",
  previsao_entrega: null,
  parcelas: [],
  created_at: "2026-11-10T15:00:00Z",
  updated_at: "2026-11-12T11:54:09Z",
};

function pedido(numero: number, status: PedidoComercial["status"]): PedidoComercial {
  return {
    ...PEDIDO,
    id: `11111111-1111-4111-8111-1111111111${String(numero).slice(-2)}`,
    numero,
    status,
  };
}

function montar(inicial: PedidoComercial[] = [PEDIDO]) {
  return render(
    <PedidosClient
      inicial={inicial}
      iniciais={{
        status: "",
        origem: "",
        vendedor: "",
        de: "",
        ate: "",
        cidade: "",
        uf: "",
        semCidade: false,
      }}
      podeCriar
      podeExcluir
      meuId="33333333-3333-3333-3333-333333333333"
      textos={TEXTOS}
    />,
  );
}

describe("pedido concluído no ERP aparece como Em aberto", () => {
  it("a pill lê o mapa e usa tom de espera, não de desfecho", () => {
    const { container } = render(<PillDoStatus status="concluido" />);
    const pill = container.firstElementChild;

    expect(pill?.textContent).toBe("Em aberto");
    expect(ROTULO_DO_STATUS.concluido).toBe("Em aberto");
    expect(pill?.className).toContain("amber");
    expect(pill?.className).not.toContain("success");
  });

  it("a lista mostra a pill Em aberto", () => {
    montar();
    expect(screen.getAllByText("Em aberto").length).toBeGreaterThan(0);
  });

  it("o filtro diz Em aberto e continua pedindo status=concluido", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] } as never);
    montar();

    const filtro = screen.getByRole("combobox", { name: "Status" });
    const opcao = within(filtro).getByRole("option", { name: "Em aberto" }) as HTMLOptionElement;
    expect(opcao.value).toBe("concluido");

    fireEvent.change(filtro, { target: { value: "concluido" } });

    await waitFor(() => {
      const urls = vi.mocked(apiClient.get).mock.calls.map(([url]) => String(url));
      expect(urls.some((url) => url.includes("status=concluido"))).toBe(true);
    });
  });

  it("a linha da tabela troca Avançar por Incluir na expedição", () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Tabela" }));

    const link = screen.getByRole("link", { name: "Incluir na expedição" });
    expect(link.getAttribute("href")).toBe("/app/expedicao/nova?q=19538");
    expect(screen.queryByRole("button", { name: "Avançar" })).toBeNull();
  });

  it("o quadro também não oferece Avançar para Em aberto", () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Quadro" }));

    expect(screen.getByRole("link", { name: "Incluir na expedição" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Avançar/ })).toBeNull();
  });

  it("avanço em massa PATCHa só o aprovado e informa o pedido em aberto", async () => {
    const aprovado = pedido(19539, "aprovado");
    vi.mocked(apiClient.patch).mockResolvedValue({ data: {} } as never);
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] } as never);
    montar([PEDIDO, aprovado]);
    fireEvent.click(screen.getByRole("button", { name: "Tabela" }));

    // Primeiro checkbox é o "selecionar todos"; os dois seguintes são as linhas.
    const caixas = screen.getAllByRole("checkbox");
    fireEvent.click(caixas[1]!);
    fireEvent.click(caixas[2]!);
    fireEvent.click(screen.getByRole("button", { name: "Avançar" }));

    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    expect(apiClient.patch).toHaveBeenCalledWith(
      `/api/v1/commercial-orders/${aprovado.id}`,
      { status: "faturado" },
    );
    expect(vi.mocked(nexusToast.success)).toHaveBeenCalledWith(
      expect.stringContaining("1 irá para a expedição"),
    );
  });
});
