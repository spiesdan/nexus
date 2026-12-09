/**
 * A FICHA DO PEDIDO MOSTRA OS ITENS QUE O BANCO TEM — NÃO OS DA ABERTURA.
 *
 * Medido em 12/11/2026, no pedido 19538: o Mercos reescreveu os itens
 * (0297), o aviso "Este pedido mudou no Mercos" apareceu no topo, o total
 * atualizou — e a tabela de produtos continuou exibindo a lista velha. Os
 * itens eram só prop do Server Component; o `recarregar()` trazia o pedido
 * novo e descartava `corpo.data.itens`.
 *
 * É o pior tipo de mentira que essa tela podia contar: quem confere o pedido
 * antes de emitir a NF-e aprovaria uma lista de produtos que não é a que vai
 * para a SEFAZ. A nota fiscal sai de `commercial_order_items`; a ficha tem
 * que mostrar exatamente isso.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const routerRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh, push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
const confirmarMock = vi.hoisted(() => vi.fn());
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => confirmarMock,
}));
vi.mock("@/components/nexus-ui/layout/NexusPageHeader", () => ({
  // As ações da ficha moram no slot do cabeçalho: um mock que devolve null
  // esconde justamente os botões que estes testes clicam.
  NexusPageHeader: ({ actions }: { actions?: React.ReactNode }) => <div>{actions}</div>,
}));
vi.mock("../../products/_fotos", () => ({ FotosDoProduto: () => null }));
// O editor de itens é outro componente (e outro teste): aqui só interessa que
// o "salvar" dele dispara o `recarregar()` da ficha.
vi.mock("./_editar-itens", () => ({
  EditorDeItens: ({ aoSalvar }: { aoSalvar: () => Promise<void> }) => (
    <button type="button" onClick={() => void aoSalvar()}>
      salvar-itens
    </button>
  ),
}));

import { apiClient } from "@/lib/api/client";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import type { ItemDoPedido, PedidoComercial } from "@/lib/schemas/pedidos";
import { DetalheDoPedido, revisaoDoPedido } from "./_detalhe";

const PEDIDO_ID = "f323e73d-29d9-476a-b144-6198e05f1004";

function pedidoDeTeste(status: PedidoComercial["status"]): PedidoComercial {
  return {
    id: PEDIDO_ID,
    numero: 19538,
    contact_id: "contato-1",
    cliente_nome: "VITINS ODONTOLOGIA LTDA",
    cliente_documento: "04553316000161",
    created_by: null,
    vendedor_user_id: null,
    status,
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
}

function item(id: string, nome: string, quantidade: number): ItemDoPedido {
  return {
    id,
    product_id: null,
    produto_codigo: id,
    produto_nome: nome,
    quantidade,
    preco_unit_cents: 1000,
    desconto_pct: 0,
    subtotal_cents: quantidade * 1000,
    posicao: 1,
  };
}

const ITENS_ANTIGOS = [item("antigo-1", "PRODUTO QUE O MERCOS TIROU", 5)];
const ITENS_NOVOS = [item("novo-1", "PRODUTO QUE O MERCOS COLOCOU", 2)];

function elemento(itens: ItemDoPedido[]) {
  return (
    <DetalheDoPedido
      pedido={pedidoDeTeste("concluido")}
      itens={itens}
      contato={null}
      nomeVendedor={null}
      nomeOrganizacao="Bill Higiene"
      podeEditar
      podeExcluir={false}
      podeSincronizarMercos
    />
  );
}

function renderizar(itens: ItemDoPedido[]) {
  return render(elemento(itens));
}

describe("ficha do pedido — itens atualizados no Mercos", () => {
  beforeEach(() => {
    routerRefresh.mockClear();
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes("/timeline")) return { data: [] } as never;
      if (url.includes("/financeiro/recebiveis")) return { data: [] } as never;
      if (url.includes("/invoices")) return { data: [] } as never;
      // O pedido recarregado: total novo E itens novos, como a rota devolve.
      return { data: { ...pedidoDeTeste("concluido"), itens: ITENS_NOVOS } } as never;
    });
  });

  it("troca a lista de produtos pelo que o recarregar() trouxe", async () => {
    const usuario = userEvent.setup();
    renderizar(ITENS_ANTIGOS);

    expect(screen.getByText("PRODUTO QUE O MERCOS TIROU")).toBeTruthy();

    await usuario.click(screen.getByRole("button", { name: "Editar pedido" }));
    // O botão novo abre as DUAS edições: a de itens e a de detalhes. Os dois
    // "Salvar" continuam separados — gravar itens e detalhes no mesmo PATCH
    // deixaria total velho com item novo se uma das duas metades falhasse.
    expect(screen.getByLabelText("Condição de pagamento")).toBeTruthy();
    await usuario.click(screen.getByRole("button", { name: "salvar-itens" }));

    await waitFor(() => {
      expect(screen.getByText("PRODUTO QUE O MERCOS COLOCOU")).toBeTruthy();
    });
    // O item antigo NÃO pode continuar na tela: é ele que fazia a pessoa
    // achar que a NF-e ia sair com o produto errado.
    expect(screen.queryByText("PRODUTO QUE O MERCOS TIROU")).toBeNull();
    expect(routerRefresh).toHaveBeenCalled();
  });

  it("o servidor continua mandando quando o prop muda de verdade", async () => {
    const vista = renderizar(ITENS_ANTIGOS);
    expect(vista.getByText("PRODUTO QUE O MERCOS TIROU")).toBeTruthy();

    vista.rerender(elemento(ITENS_NOVOS));

    await waitFor(() => {
      expect(vista.getByText("PRODUTO QUE O MERCOS COLOCOU")).toBeTruthy();
    });
    expect(vista.queryByText("PRODUTO QUE O MERCOS TIROU")).toBeNull();
  });
});

/**
 * FATURAR, ENTREGAR E CONCLUIR NÃO PODEM SER CLIQUE SOLTO.
 *
 * A auditoria 5.6 mediu a ficha sem confirmação nas três ações que mudam o
 * estado do pedido sem volta. O teste prova o contrato da TELA: pergunta antes,
 * e recusar não chama a API.
 */
describe("ficha do pedido — confirmação das ações com consequência", () => {
  function buscarPorId(status: PedidoComercial["status"]) {
    return render(
      <DetalheDoPedido
        pedido={pedidoDeTeste(status)}
        itens={ITENS_ANTIGOS}
        contato={null}
        nomeVendedor={null}
        nomeOrganizacao="Bill Higiene"
        podeEditar
        podeExcluir={false}
        podeSincronizarMercos
      />,
    );
  }

  beforeEach(() => {
    confirmarMock.mockReset();
    vi.mocked(apiClient.patch).mockReset();
    vi.mocked(apiClient.patch).mockResolvedValue({ data: {} } as never);
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes("/timeline")) return { data: [] } as never;
      if (url.includes("/financeiro/recebiveis")) return { data: [] } as never;
      if (url.includes("/invoices")) return { data: [] } as never;
      return { data: { ...pedidoDeTeste("rascunho"), itens: ITENS_ANTIGOS } } as never;
    });
  });

  it("faturar pergunta; recusar não chama a API", async () => {
    const usuario = userEvent.setup();
    confirmarMock.mockResolvedValue(false);
    buscarPorId("aprovado");

    await usuario.click(screen.getByRole("button", { name: "Faturar pedido" }));

    expect(confirmarMock).toHaveBeenCalledTimes(1);
    expect(apiClient.patch).not.toHaveBeenCalled();
  });

  it("marcar entregue pergunta; confirmar manda o status", async () => {
    const usuario = userEvent.setup();
    confirmarMock.mockResolvedValue(true);
    buscarPorId("expedido");

    await usuario.click(screen.getByRole("button", { name: "Marcar entregue" }));

    expect(confirmarMock).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(`/api/v1/commercial-orders/${PEDIDO_ID}`, {
        status: "entregue",
      }),
    );
  });

  it("concluir pergunta e recusar não fecha a venda", async () => {
    const usuario = userEvent.setup();
    confirmarMock.mockResolvedValue(false);
    buscarPorId("rascunho");

    await usuario.click(screen.getByRole("button", { name: "Concluir no ERP" }));

    expect(confirmarMock).toHaveBeenCalledTimes(1);
    expect(apiClient.patch).not.toHaveBeenCalled();
  });

  it("aprovar segue em um clique — é o caminho do dia a dia, e o servidor valida a alçada", async () => {
    const usuario = userEvent.setup();
    buscarPorId("rascunho");

    await usuario.click(screen.getByRole("button", { name: "Aprovar pedido" }));

    expect(confirmarMock).not.toHaveBeenCalled();
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalled());
  });
});

/**
 * "EM ABERTO" É O RÓTULO, NÃO O FIM DO FLUXO.
 *
 * O dado `concluido` significa "venda fechada no ERP, ainda sem carga". A
 * ficha mostrava "Concluído" e oferecia "Expedir pedido" por PATCH, sem carga
 * nenhuma — o pedido parecia terminal e ficava fora da Expedição. Agora a pill
 * diz "Em aberto", a origem continua visível e o próximo passo é um link para
 * a fila de montagem.
 */
describe("ficha do pedido — concluído no ERP fica em aberto", () => {
  function renderizar(status: PedidoComercial["status"], origem = "mercos") {
    return render(
      <DetalheDoPedido
        pedido={{ ...pedidoDeTeste(status), origem }}
        itens={ITENS_ANTIGOS}
        contato={null}
        nomeVendedor={null}
        nomeOrganizacao="Bill Higiene"
        podeEditar
        podeExcluir={false}
        podeSincronizarMercos
      />,
    );
  }

  beforeEach(() => {
    confirmarMock.mockReset();
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes("/timeline")) return { data: [] } as never;
      if (url.includes("/financeiro/recebiveis")) return { data: [] } as never;
      if (url.includes("/invoices")) return { data: [] } as never;
      return { data: { ...pedidoDeTeste("concluido"), itens: ITENS_ANTIGOS } } as never;
    });
  });

  it("mostra Em aberto, a origem no Mercos e o link para a expedição", () => {
    renderizar("concluido");

    expect(screen.getByText("Em aberto")).toBeTruthy();
    expect(screen.getByText("Concluído no Mercos")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Incluir na expedição" });
    expect(link.getAttribute("href")).toBe("/app/expedicao/nova?q=19538");
    // Não há mais o PATCH que "expedia" sem carga, nem o botão que parecia
    // terminal. A saída é a fila da Expedição.
    expect(screen.queryByRole("button", { name: "Expedir pedido" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Concluir no ERP" })).toBeNull();
  });

  it("pedido local concluído diz Concluído no ERP, sem inventar Mercos", () => {
    renderizar("concluido", "vendedor");

    expect(screen.getByText("Em aberto")).toBeTruthy();
    expect(screen.getByText("Concluído no ERP")).toBeTruthy();
    expect(screen.queryByText("Concluído no Mercos")).toBeNull();
  });

  it("expedido continua Expedido e não ganha o link de incluir de novo", () => {
    renderizar("expedido");

    expect(screen.getByText("Expedido")).toBeTruthy();
    expect(screen.queryByText("Concluído no Mercos")).toBeNull();
    expect(screen.queryByRole("link", { name: "Incluir na expedição" })).toBeNull();
  });
});

/**
 * DECISÃO 6 (20/11/2026) — CUSTO NO RESUMO DO PEDIDO.
 *
 * O resumo mostrava quantidade e valor, não custo/margem. O custo vem do
 * catálogo ATUAL (o item do pedido não guarda o custo da época) e só chega à
 * tela de quem vê margem — `null` significa "não pode ver", e aí o número não
 * aparece. Nada aqui recalcula o valor do pedido.
 */
describe("ficha do pedido — custo e margem no resumo", () => {
  function comCusto(custo: { totalCents: number; semCusto: number } | null) {
    return render(
      <DetalheDoPedido
        pedido={pedidoDeTeste("concluido")}
        itens={ITENS_ANTIGOS}
        contato={null}
        nomeVendedor={null}
        nomeOrganizacao="Bill Higiene"
        podeEditar
        podeExcluir={false}
        podeSincronizarMercos
        custo={custo}
      />,
    );
  }

  it("mostra custo e margem quando quem vê a margem recebe o número", () => {
    comCusto({ totalCents: 10_000, semCusto: 0 });

    expect(screen.getByText(/Custo \(catálogo atual\)/)).toBeTruthy();
    expect(screen.getByText("R$ 100,00")).toBeTruthy();
    expect(screen.getByText(/^Margem:/)).toBeTruthy();
    // Total do pedido de teste é R$ 426,00 → margem R$ 326,00 (76,5%).
    expect(screen.getByText("R$ 326,00")).toBeTruthy();
    expect(screen.getByText("(76.5%)")).toBeTruthy();
  });

  it("custo parcial avisa quantos itens ficaram fora", () => {
    comCusto({ totalCents: 10_000, semCusto: 1 });

    expect(screen.getByText(/1 item sem custo/)).toBeTruthy();
  });

  it("sem permissão (custo null) não mostra custo nem margem", () => {
    comCusto(null);

    expect(screen.queryByText(/Custo \(catálogo atual\)/)).toBeNull();
    expect(screen.queryByText(/^Margem:/)).toBeNull();
    // O resumo que já existia continua inteiro.
    expect(screen.getByText(/Quantidade total/)).toBeTruthy();
    expect(screen.getByText(/Valor total/)).toBeTruthy();
  });
});

describe("ficha do pedido — nota cancelada não deixa o pedido sem saída", () => {
  beforeEach(() => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes("/timeline")) return { data: [] } as never;
      if (url.includes("/financeiro/recebiveis")) return { data: [] } as never;
      if (url.includes("/invoices"))
        return {
          data: [
            {
              id: "n1",
              numero: 4673,
              serie: "1",
              status: "cancelada",
              erro: null,
              chave_acesso: null,
            },
          ],
        } as never;
      return { data: pedidoDeTeste("entregue") } as never;
    });
  });

  it("mostra 'Emitir nova NF-e' quando a única nota está cancelada", async () => {
    renderizar([]);
    expect(await screen.findByRole("button", { name: "Emitir nova NF-e" })).toBeTruthy();
    expect(screen.getByText(/A nota anterior foi cancelada/)).toBeTruthy();
  });
});

/**
 * O ENVIO DO PDF PELO WHATSAPP — UM CLIQUE PELA SESSÃO, COM RESERVA MANUAL.
 *
 * O caminho principal manda o PDF como documento pela sessão configurada da
 * organização (o servidor faz isso; a tela só pede `enviar:true`). Quando o
 * servidor responde `enviado:false`, a tela mostra o MOTIVO e revela a reserva:
 * mobile compartilha o File; desktop baixa e abre `wa.me` para arrastar o
 * arquivo. Nada é enviado duas vezes e a tela não finge sucesso.
 */
describe("ficha do pedido — modal de orçamento com PDF", () => {
  const abrir = vi.fn();
  const compartilhar = vi.fn();

  function montar() {
    return render(
      <DetalheDoPedido
        pedido={pedidoDeTeste("rascunho")}
        itens={ITENS_ANTIGOS}
        contato={null}
        nomeVendedor={null}
        nomeOrganizacao="Bill Higiene"
        podeEditar
        podeExcluir={false}
        podeSincronizarMercos
      />,
    );
  }

  async function abrirModal(usuario: ReturnType<typeof userEvent.setup>) {
    await usuario.click(screen.getByRole("button", { name: "Enviar por WhatsApp" }));
    return (await screen.findByTestId("orcamento-mensagem")) as HTMLTextAreaElement;
  }

  function resposta(telefone: string | null = "+5547999998888") {
    return {
      data: {
        url: "https://app.test/o/ABCDEFGHJKMN",
        numero: 19538,
        nome_empresa: "BILL COMERCIO DE ESTOPAS",
        telefone,
        pdf_base64: Buffer.from("%PDF-orcamento").toString("base64"),
        pdf_nome: "orcamento-19538.pdf",
        motivo: null,
      },
    };
  }

  /** Primeira chamada devolve o link; a de envio devolve o que o caso manda. */
  function responderEnvio(respostaEnvio: unknown, telefone: string | null = "+5547999998888") {
    vi.mocked(apiClient.post).mockImplementation(async (_url: string, corpo?: unknown) => {
      if ((corpo as { enviar?: boolean } | undefined)?.enviar) return respostaEnvio as never;
      return resposta(telefone) as never;
    });
  }

  function definirAparelho({
    toque,
    ponteiroGrosso,
    compartilhavel,
  }: {
    toque: boolean;
    ponteiroGrosso: boolean;
    compartilhavel: boolean;
  }) {
    Object.defineProperty(window.navigator, "maxTouchPoints", {
      configurable: true,
      value: toque ? 5 : 0,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (consulta: string) => ({
        matches: ponteiroGrosso && consulta.includes("pointer: coarse"),
        media: consulta,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    });
    Object.defineProperty(window.navigator, "canShare", {
      configurable: true,
      value: () => compartilhavel,
    });
    Object.defineProperty(window.navigator, "share", {
      configurable: true,
      value: compartilhar,
    });
  }

  beforeEach(() => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes("/timeline")) return { data: [] } as never;
      if (url.includes("/financeiro/recebiveis")) return { data: [] } as never;
      if (url.includes("/invoices")) return { data: [] } as never;
      return { data: { ...pedidoDeTeste("rascunho"), itens: ITENS_ANTIGOS } } as never;
    });
    vi.mocked(apiClient.post).mockReset();
    responderEnvio({ data: { enviado: true } });
    compartilhar.mockReset();
    compartilhar.mockResolvedValue(undefined);
    abrir.mockReset();
    abrir.mockReturnValue({ opener: null });
    vi.spyOn(window, "open").mockImplementation(abrir);
    vi.spyOn(URL, "createObjectURL");
    vi.mocked(nexusToast.success).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (window.navigator as unknown as Record<string, unknown>).canShare;
    delete (window.navigator as unknown as Record<string, unknown>).share;
    delete (window as unknown as Record<string, unknown>).matchMedia;
    Object.defineProperty(window.navigator, "maxTouchPoints", { configurable: true, value: 0 });
  });

  it("abre o modal com a legenda do Mercos, o telefone e o destino", async () => {
    const usuario = userEvent.setup();
    montar();
    const texto = await abrirModal(usuario);

    expect(texto.value).toBe(
      "Olá! Segue o orçamento nº 19538, em PDF.\n\n" +
        "Para aprovar online, abra: https://app.test/o/ABCDEFGHJKMN",
    );
    const telefone = screen.getByTestId("orcamento-telefone") as HTMLSelectElement;
    expect(telefone.tagName).toBe("SELECT");
    expect(telefone.disabled).toBe(false);
    expect(telefone.textContent).toContain("+5547999998888");
    expect(screen.getByRole("button", { name: "Enviar PDF do pedido por WhatsApp" })).toBeTruthy();
  });

  it("um clique envia pela sessão: payload com a legenda, toast e fecha", async () => {
    const usuario = userEvent.setup();
    montar();
    const texto = await abrirModal(usuario);
    await usuario.clear(texto);
    await usuario.type(texto, "Legenda da sessão");

    await usuario.click(screen.getByTestId("orcamento-enviar"));

    await waitFor(() => expect(nexusToast.success).toHaveBeenCalledWith("PDF enviado"));
    expect(vi.mocked(apiClient.post).mock.calls.at(-1)?.[1]).toEqual({
      enviar: true,
      mensagem: "Legenda da sessão",
    });
    expect(screen.queryByTestId("orcamento-mensagem")).toBeNull();
    expect(compartilhar).not.toHaveBeenCalled();
    expect(abrir).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("enviado:false mostra o motivo exato e revela a reserva manual", async () => {
    responderEnvio({ data: { enviado: false, motivo: "sem_numero_configurado" } });
    const usuario = userEvent.setup();
    montar();
    await abrirModal(usuario);

    await usuario.click(screen.getByTestId("orcamento-enviar"));

    const motivo = await screen.findByTestId("orcamento-motivo-sessao");
    expect(motivo.getAttribute("data-motivo")).toBe("sem_numero_configurado");
    expect(motivo.textContent).toContain("Nenhum número configurado");
    expect(screen.getByTestId("orcamento-reserva")).toBeTruthy();
    expect(nexusToast.success).not.toHaveBeenCalledWith("PDF enviado");
    expect(compartilhar).not.toHaveBeenCalled();
    expect(abrir).not.toHaveBeenCalled();
  });

  it("no celular a reserva compartilha o File real com a legenda", async () => {
    responderEnvio({ data: { enviado: false, motivo: "sessao_caida" } });
    definirAparelho({ toque: true, ponteiroGrosso: true, compartilhavel: true });
    const usuario = userEvent.setup();
    montar();
    const texto = await abrirModal(usuario);
    await usuario.clear(texto);
    await usuario.type(texto, "Minha legenda");
    await usuario.click(screen.getByTestId("orcamento-enviar"));
    await screen.findByTestId("orcamento-reserva");

    await usuario.click(screen.getByTestId("orcamento-enviar-manual"));

    await waitFor(() => expect(compartilhar).toHaveBeenCalledTimes(1));
    const dados = compartilhar.mock.calls[0]?.[0] as { files: File[]; text: string };
    expect(dados.text).toBe("Minha legenda");
    expect(dados.files).toHaveLength(1);
    expect(dados.files[0]?.type).toBe("application/pdf");
    expect(dados.files[0]?.name).toBe("orcamento-19538.pdf");
    expect(abrir).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("no desktop, mesmo com canShare true (Safari), baixa e abre o wa.me", async () => {
    responderEnvio({ data: { enviado: false, motivo: "sem_sessao" } });
    definirAparelho({ toque: false, ponteiroGrosso: false, compartilhavel: true });
    const usuario = userEvent.setup();
    montar();
    const texto = await abrirModal(usuario);
    await usuario.clear(texto);
    await usuario.type(texto, "Legenda desktop");
    await usuario.click(screen.getByTestId("orcamento-enviar"));
    await screen.findByTestId("orcamento-reserva");

    await usuario.click(screen.getByTestId("orcamento-enviar-manual"));

    await waitFor(() => expect(abrir).toHaveBeenCalledTimes(1));
    const url = String(abrir.mock.calls[0]?.[0]);
    expect(url).toMatch(/^https:\/\/wa\.me\/5547999998888\?text=/);
    expect(decodeURIComponent(url)).toContain("Legenda desktop");
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(compartilhar).not.toHaveBeenCalled();
  });

  it("sem telefone: nada abre sozinho e a mensagem é copiável", async () => {
    responderEnvio({ data: { enviado: false, motivo: "sem_telefone" } }, null);
    definirAparelho({ toque: true, ponteiroGrosso: true, compartilhavel: true });
    const usuario = userEvent.setup();
    montar();
    await abrirModal(usuario);

    const telefone = screen.getByTestId("orcamento-telefone") as HTMLSelectElement;
    expect(telefone.disabled).toBe(true);
    expect(telefone.textContent).toContain("Sem telefone");
    await usuario.click(screen.getByTestId("orcamento-enviar"));
    await screen.findByTestId("orcamento-reserva");
    await usuario.click(screen.getByTestId("orcamento-enviar-manual"));

    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    expect(compartilhar).not.toHaveBeenCalled();
    expect(abrir).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Copiar mensagem" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Escolher contato no WhatsApp" }).getAttribute("href"),
    ).toContain("https://api.whatsapp.com/send/?text=");
  });

  it("popup bloqueado na reserva avisa e oferece o link de nova tentativa", async () => {
    responderEnvio({ data: { enviado: false, motivo: "sem_sessao" } });
    definirAparelho({ toque: false, ponteiroGrosso: false, compartilhavel: false });
    abrir.mockReturnValue(null);
    const usuario = userEvent.setup();
    montar();
    await abrirModal(usuario);
    await usuario.click(screen.getByTestId("orcamento-enviar"));
    await screen.findByTestId("orcamento-reserva");

    await usuario.click(screen.getByTestId("orcamento-enviar-manual"));

    expect(await screen.findByTestId("orcamento-popup-bloqueado")).toBeTruthy();
    const tentar = screen.getByRole("link", { name: "Abrir WhatsApp" });
    expect(tentar.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/5547999998888\?text=/);
    expect(abrir).toHaveBeenCalledTimes(1);
  });
});

/**
 * A4 — DEPOIS DE GERADO, O SIM/NÃO DA NF CONTINUA NA FICHA.
 *
 * O controle do editor não é o único caminho: a ficha já tinha o toggle e o
 * PATCH `exige_nf`, com estado otimista. A mudança do editor não pode tirar
 * essa porta — este caso a prende.
 */
describe("ficha — NF depois de gerado", () => {
  it("desmarcar grava exige_nf:false pelo PATCH e reflete na hora", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: {} } as never);
    const usuario = userEvent.setup();
    render(
      <DetalheDoPedido
        pedido={pedidoDeTeste("rascunho")}
        itens={ITENS_ANTIGOS}
        contato={null}
        nomeVendedor={null}
        nomeOrganizacao="Bill Higiene"
        podeEditar
        podeExcluir={false}
        podeSincronizarMercos
      />,
    );

    const nf = (await screen.findByLabelText("Pedido com nota fiscal")) as HTMLInputElement;
    expect(nf.checked).toBe(true);

    await usuario.click(nf);

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(`/api/v1/commercial-orders/${PEDIDO_ID}`, {
        exige_nf: false,
      }),
    );
    expect(nf.checked).toBe(false);
  });
});

/**
 * ENVIO DO PDF DEPOIS DO ORÇAMENTO.
 *
 * Aprovado/faturado/concluído/expedido/entregue não têm link de aprovação: o
 * botão abre o modal já no envio direto, com a legenda de pedido (sem link) e sem
 * campo/link. Rascunho/em análise seguem no fluxo de link; cancelado não tem
 * ação. O menu chama a MESMA função do botão.
 */
describe("ficha — envio do PDF no pós-orçamento", () => {
  function montarCom(status: PedidoComercial["status"]) {
    return render(
      <DetalheDoPedido
        pedido={pedidoDeTeste(status)}
        itens={ITENS_ANTIGOS}
        contato={null}
        nomeVendedor={null}
        nomeOrganizacao="Bill Higiene"
        podeEditar
        podeExcluir={false}
        podeSincronizarMercos
      />,
    );
  }

  beforeEach(() => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes("/timeline")) return { data: [] } as never;
      if (url.includes("/financeiro/recebiveis")) return { data: [] } as never;
      if (url.includes("/invoices")) return { data: [] } as never;
      return { data: { ...pedidoDeTeste("aprovado"), itens: ITENS_ANTIGOS } } as never;
    });
    vi.mocked(apiClient.post).mockReset();
    vi.mocked(apiClient.post).mockResolvedValue({
      data: { enviado: true, url: null, motivo: null },
    } as never);
    vi.mocked(nexusToast.success).mockReset();
  });

  it("aprovado abre o envio direto, sem link de aprovação, e envia pela sessão", async () => {
    const usuario = userEvent.setup();
    montarCom("aprovado");

    await usuario.click(screen.getByTestId("enviar-orcamento"));

    const texto = (await screen.findByTestId("orcamento-mensagem")) as HTMLTextAreaElement;
    expect(texto.value).toBe("Olá! Segue o pedido nº 19538, em PDF.");
    expect(screen.queryByText(/Aprove por aqui/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copiar link" })).toBeNull();
    expect(vi.mocked(apiClient.post)).not.toHaveBeenCalled();

    await usuario.click(screen.getByTestId("orcamento-enviar"));
    await waitFor(() =>
      expect(vi.mocked(apiClient.post)).toHaveBeenCalledWith(
        `/api/v1/commercial-orders/${PEDIDO_ID}/orcamento`,
        { enviar: true, mensagem: "Olá! Segue o pedido nº 19538, em PDF." },
      ),
    );
    expect(nexusToast.success).toHaveBeenCalledWith("PDF enviado");
    expect(screen.queryByTestId("orcamento-mensagem")).toBeNull();
  });

  it("concluido também entra no envio direto", async () => {
    const usuario = userEvent.setup();
    montarCom("concluido");

    await usuario.click(screen.getByTestId("enviar-orcamento"));

    const texto = (await screen.findByTestId("orcamento-mensagem")) as HTMLTextAreaElement;
    expect(texto.value).toBe("Olá! Segue o pedido nº 19538, em PDF.");
    expect(screen.queryByText(/Aprove por aqui/)).toBeNull();
  });

  it("cancelado não mostra a ação nem no cabeçalho nem no menu", async () => {
    montarCom("cancelado");
    expect(screen.queryByTestId("enviar-orcamento")).toBeNull();
    const menu = screen.getAllByRole("button", { name: "Mais opções" })[0]!;
    await userEvent.setup().click(menu);
    expect(screen.queryByRole("menuitem", { name: "Enviar PDF por WhatsApp" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Orçamento com aprovação" })).toBeNull();
  });

  it("o item do menu abre a mesma função do botão", async () => {
    const usuario = userEvent.setup();
    montarCom("aprovado");

    await usuario.click(screen.getByRole("button", { name: "Mais opções" }));
    await usuario.click(await screen.findByRole("menuitem", { name: "Enviar PDF por WhatsApp" }));

    const texto = (await screen.findByTestId("orcamento-mensagem")) as HTMLTextAreaElement;
    expect(texto.value).toBe("Olá! Segue o pedido nº 19538, em PDF.");
  });
});


describe("revisaoDoPedido — a tela mostra o numero local, a run revisa o do Mercos", () => {
  it("colisão: rev do Mercos 19722 casa o pedido local 70006", () => {
    const rev = revisaoDoPedido(
      { revisao: [{ numero: 19722, numero_mercos: 19722, status: "sem_mudanca" }] },
      { numero: 70006, numero_mercos: 19722 },
    );
    expect(rev).toMatchObject({ status: "sem_mudanca" });
  });

  it("pedido normal/legado casa pelo numero (run antiga sem numero_mercos)", () => {
    const rev = revisaoDoPedido(
      { revisao: [{ numero: 19882, status: "atualizado" }] },
      { numero: 19882, numero_mercos: 19882 },
    );
    expect(rev).toMatchObject({ status: "atualizado" });
  });

  it("outro pedido não casa", () => {
    expect(
      revisaoDoPedido(
        { revisao: [{ numero: 19722, numero_mercos: 19722, status: "sem_mudanca" }] },
        { numero: 70007, numero_mercos: 19723 },
      ),
    ).toBeNull();
  });
});
