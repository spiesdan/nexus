import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());
const postMock = vi.hoisted(() => vi.fn());
const prontidaoEspiao = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));
vi.mock("@/components/shell/DockPresence", () => ({ useDockPresente: () => false }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => getMock(...args),
    post: (...args: unknown[]) => postMock(...args),
  },
}));
vi.mock("@/lib/expedicao/prontidao", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/expedicao/prontidao")>();
  return {
    ...real,
    prontidaoDaCarga: (args: Parameters<typeof real.prontidaoDaCarga>[0]) => {
      prontidaoEspiao(args);
      return real.prontidaoDaCarga(args);
    },
  };
});
vi.mock("@/app/app/expedicao/nova/_equipe", () => ({
  EquipeDaCarga: () => <div data-testid="equipe-mock" />,
}));

import { PainelDePedidosDisponiveis } from "@/app/app/expedicao/[id]/_painel-pedidos";
import { NovaCargaClient } from "@/app/app/expedicao/nova/_client";

const PEDIDO_SEM_ENDERECO = {
  id: "p1",
  numero: 10,
  numero_mercos: null,
  cliente_nome: "Padaria Central",
  cidade: "Mafra",
  endereco_entrega: null,
  total_cents: 10000,
  status: "aprovado",
  moeda: "BRL",
  contact_id: null,
  data_pedido: null,
  data_entrega: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  postMock.mockResolvedValue({ data: {} });
});

afterEach(cleanup);

describe("Expedição inclui pedido sem endereço", () => {
  it("painel de adicionar pedidos avisa em vez de mandar corrigir e deixa incluir", async () => {
    const resposta = {
      data: {
        carga_status: "montando",
        pedidos: [PEDIDO_SEM_ENDERECO],
        em_outra_rota: [],
        total: 1,
        pagina: 1,
        limite: 50,
      },
    };
    getMock.mockResolvedValue(resposta);

    render(
      <PainelDePedidosDisponiveis
        cargaId="carga-1"
        podeOperar
        aoAdicionar={() => undefined}
      />,
    );

    const aviso = await screen.findByText(
      "Sem endereço — pode incluir na carga; a parada fica sem pino até corrigir o cadastro",
    );
    expect(aviso).toBeInTheDocument();
    expect(aviso.className).toContain("text-warning-fg");
    expect(screen.queryByText(/corrija antes de incluir/)).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar/ }));
    const adicionar = await screen.findByTestId("adicionar-pedido-p1");
    expect(adicionar).toBeEnabled();
    fireEvent.click(adicionar);

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/v1/shipments/carga-1/orders", {
        order_ids: ["p1"],
      }),
    );
  });

  it("Nova carga mostra aviso em vez de ✗ e mantém Criar/Confirmar carga habilitados", async () => {
    render(
      <NovaCargaClient
        embarcaveis={[PEDIDO_SEM_ENDERECO] as never}
        totalNaFila={1}
        enderecoResolvido={{ p1: null }}
        cidadePorContato={{}}
        textos={{ titulo: "Nova carga", subtitulo: "", voltar: "Voltar" }}
      />,
    );

    fireEvent.click(screen.getByTestId("carga-pedido-10"));

    const lista = await screen.findByTestId("prontidao-da-carga");
    const textoAviso = await within(lista).findByText(
      /1 pedido sem endereço — pode ser incluído; a parada fica sem pino até corrigir o cadastro/,
    );
    const item = textoAviso.closest("li");
    expect(item?.textContent).toContain("!");
    expect(item?.textContent).not.toContain("✗");
    expect(item?.querySelector("span[aria-hidden]")?.className).toContain("text-warning-fg");
    expect(prontidaoEspiao).toHaveBeenCalledWith(
      expect.objectContaining({
        selecionados: ["p1"],
        enderecoResolvido: { p1: null },
      }),
    );
    expect(screen.getByRole("button", { name: /Criar carga \(1\)/ })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Continuar: equipe e veículo" }));
    fireEvent.click(screen.getByRole("button", { name: "Continuar: revisão" }));

    const revisao = await screen.findByRole("heading", { name: "Revisão da carga" });
    const card = revisao.closest("div")?.parentElement;
    const itemRevisao = within(card as HTMLElement).getByText(
      /1 pedido sem endereço — pode ser incluído; a parada fica sem pino até corrigir o cadastro/,
    );
    expect(itemRevisao.textContent).toContain("!");
    expect(itemRevisao.textContent).not.toContain("✗");
    expect(screen.getByRole("button", { name: /Confirmar carga \(1\)/ })).toBeEnabled();
  });
});
