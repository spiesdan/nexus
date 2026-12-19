import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AprovacoesDoOperador } from "@/app/app/ai/decisoes/_components/AprovacoesDoOperador";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { ApiError } from "@/lib/api/types";
import type * as ModuloAprovacoes from "@/lib/ai/aprovacoes-ui";
import type {
  AprovacaoPendente,
  ResultadoAprovacao,
  ResultadoRejeicao,
} from "@/lib/ai/aprovacoes-ui";

const mocks = vi.hoisted(() => ({
  listar: vi.fn(),
  aprovar: vi.fn(),
  rejeitar: vi.fn(),
}));

vi.mock("@/lib/ai/aprovacoes-ui", async (importOriginal) => {
  const atual = await importOriginal<typeof ModuloAprovacoes>();
  return {
    ...atual,
    listarAprovacoesPendentes: mocks.listar,
    aprovarAprovacao: mocks.aprovar,
    rejeitarAprovacao: mocks.rejeitar,
  };
});

vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
  },
}));

const AGORA = Date.now();

function pendente(id = "apr-1", extras: Partial<AprovacaoPendente> = {}): AprovacaoPendente {
  return {
    id,
    tool_name: "crm_send_whatsapp_message",
    rotulo: "Enviar mensagem no WhatsApp",
    explicacao: "Envia uma mensagem de WhatsApp ao cliente.",
    status: "pending",
    requested_at: new Date(AGORA - 60 * 60_000).toISOString(),
    expires_at: new Date(AGORA + 23 * 60 * 60_000).toISOString(),
    agent_id: "agent-1",
    agent_name: "Operador de Vendas",
    run_id: "run-1",
    job_id: null,
    resumo: "Mensagem de retorno ao cliente.",
    ...extras,
  } as AprovacaoPendente;
}

const COM_PII_NO_PAYLOAD = {
  ...pendente("apr-pii", { agent_name: null, resumo: null }),
  args: { telefone: "PII-SENTINELA-123", mensagem: "conteúdo privado" },
  args_hash: "HASH-SENTINELA-456",
} as unknown as AprovacaoPendente;

function renderizar() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <AprovacoesDoOperador />
      </QueryClientProvider>,
    ),
  };
}

async function abrirAprovar(item: AprovacaoPendente) {
  const agente = item.agent_name ?? "Agente não identificado";
  const botao = await screen.findByRole("button", {
    name: `Aprovar e executar: ${item.rotulo} (${agente})`,
  });
  fireEvent.click(botao);
  return screen.getByRole("alertdialog");
}

beforeEach(() => {
  mocks.listar.mockReset();
  mocks.aprovar.mockReset();
  mocks.rejeitar.mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.warning).mockClear();
});

describe("Aprovações do Operador — estados da seção", () => {
  it("carregando mostra esqueleto acessível", () => {
    mocks.listar.mockImplementation(() => new Promise(() => {}));
    renderizar();
    expect(screen.getByTestId("aprovacoes-carregando")).toHaveAttribute("aria-busy", "true");
  });

  it("vazio usa os textos do parecer e não confunde com erro", async () => {
    mocks.listar.mockResolvedValue([]);
    renderizar();

    expect(await screen.findByText("Nenhuma aprovação pendente")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Nada do Operador está esperando decisão agora. Quando ele pedir uma ação crítica, o passo aparece aqui antes de executar.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Aprovações do Operador")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Cada passo crítico pedido pelo Operador espera a sua decisão. Aprovar executa somente aquele passo, uma única vez.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "As decisões e execuções ficam registradas na Auditoria. Passos que expiram não são executados.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Não foi possível carregar as aprovações"),
    ).not.toBeInTheDocument();
  });

  it("erro mostra NexusErrorState com retry e nunca o vazio", async () => {
    mocks.listar.mockRejectedValueOnce(new Error("falha"));
    mocks.listar.mockResolvedValueOnce([pendente()]);
    renderizar();

    expect(await screen.findByText("Não foi possível carregar as aprovações")).toBeInTheDocument();
    expect(
      screen.getByText("Nada foi aprovado nem rejeitado. Tente novamente."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma aprovação pendente")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("Enviar mensagem no WhatsApp")).toBeInTheDocument();
    expect(mocks.listar).toHaveBeenCalledTimes(2);
  });

  it("lista pendentes com rótulo do catálogo, tool_name técnico, agente, datas e resumo", async () => {
    mocks.listar.mockResolvedValue([pendente(), COM_PII_NO_PAYLOAD]);
    const { container } = renderizar();

    const card = (await screen.findByTestId("aprovacao-apr-1")) as HTMLElement;
    expect(within(card).getByText("Ação")).toBeInTheDocument();
    expect(within(card).getByText("Enviar mensagem no WhatsApp")).toBeInTheDocument();
    expect(within(card).getByText("crm_send_whatsapp_message")).toBeInTheDocument();
    expect(
      within(card).getByText("Envia uma mensagem de WhatsApp ao cliente."),
    ).toBeInTheDocument();
    expect(within(card).getByText("Operador de Vendas")).toBeInTheDocument();
    expect(within(card).getByText("Mensagem de retorno ao cliente.")).toBeInTheDocument();
    expect(within(card).getByText("Pendente")).toBeInTheDocument();
    expect(within(card).getByText("Agente")).toBeInTheDocument();
    expect(within(card).getByText("Pedido em")).toBeInTheDocument();
    expect(within(card).getByText("Decidir até")).toBeInTheDocument();
    expect(
      within(card).getByText("Resumo do pedido (sem dados pessoais)"),
    ).toBeInTheDocument();
    expect(
      within(card).getByText(
        "Aprovar executa somente este passo, uma única vez. Outros passos críticos exigem aprovação própria.",
      ),
    ).toBeInTheDocument();

    const semAgente = screen.getByTestId("aprovacao-apr-pii");
    expect(within(semAgente).getByText("Agente não identificado")).toBeInTheDocument();
    expect(within(semAgente).getByText("Sem detalhes adicionais.")).toBeInTheDocument();

    // Nunca exibe args/args_hash/PII, mesmo que venham no payload do servidor.
    expect(container.innerHTML).not.toContain("PII-SENTINELA-123");
    expect(container.innerHTML).not.toContain("HASH-SENTINELA-456");
    expect(container.innerHTML).not.toContain("args_hash");
    expect(screen.queryByText(/Aprovar tudo/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("item expirado não oferece botões ativos e avisa que não será executado", async () => {
    const expirado = pendente("apr-exp", {
      expires_at: new Date(AGORA - 60_000).toISOString(),
    });
    mocks.listar.mockResolvedValue([expirado]);
    renderizar();

    const card = (await screen.findByTestId("aprovacao-apr-exp")) as HTMLElement;
    expect(within(card).getByText("Expirado")).toBeInTheDocument();
    expect(
      within(card).getByText("Expirado: este passo não será executado."),
    ).toBeInTheDocument();
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("Aprovações do Operador — confirmação e decisão", () => {
  it("aprovar abre confirmação com os textos exatos, executa uma vez e atualiza a lista", async () => {
    let resolver!: (r: ResultadoAprovacao) => void;
    mocks.listar.mockResolvedValue([pendente()]);
    mocks.aprovar.mockImplementation(
      () =>
        new Promise<ResultadoAprovacao>((resolve) => {
          resolver = resolve;
        }),
    );
    renderizar();

    const dialog = await abrirAprovar(pendente());
    expect(within(dialog).getByText("Aprovar e executar este passo?")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Ação: Enviar mensagem no WhatsApp (crm_send_whatsapp_message)",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Agente: Operador de Vendas"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Resumo do pedido (sem dados pessoais): Mensagem de retorno ao cliente.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Aprovar executa este passo agora, uma única vez. Outros passos críticos do mesmo pedido continuam pendentes e precisam de aprovação própria.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "A decisão fica registrada na auditoria com o seu usuário.",
      ),
    ).toBeInTheDocument();

    const confirmar = within(dialog).getByRole("button", { name: "Aprovar e executar" });
    fireEvent.click(confirmar);
    // Duplo clique no mesmo instante não dispara segunda decisão.
    fireEvent.click(confirmar);

    await waitFor(() => expect(mocks.aprovar).toHaveBeenCalledTimes(1));
    expect(mocks.aprovar).toHaveBeenCalledWith("apr-1");
    expect(
      await within(dialog).findByRole("button", { name: "Executando…" }),
    ).toBeDisabled();

    resolver({ id: "apr-1", status: "executed", executed_at: new Date().toISOString() });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Passo aprovado e executado."),
    );
    expect(mocks.aprovar).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.listar).toHaveBeenCalledTimes(2));
  });

  it("cancelar a confirmação não chama a API", async () => {
    mocks.listar.mockResolvedValue([pendente()]);
    renderizar();

    const dialog = await abrirAprovar(pendente());
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(mocks.aprovar).not.toHaveBeenCalled();
  });

  it("falha na execução após aprovar mostra o toast exato e atualiza a lista", async () => {
    mocks.listar.mockResolvedValue([pendente()]);
    mocks.aprovar.mockResolvedValue({
      id: "apr-1",
      status: "failed",
      error_message: "handler falhou",
    });
    renderizar();

    const dialog = await abrirAprovar(pendente());
    fireEvent.click(within(dialog).getByRole("button", { name: "Aprovar e executar" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "O passo foi aprovado, mas a execução falhou. A decisão e a falha ficam registradas na auditoria.",
      ),
    );
    await waitFor(() => expect(mocks.listar).toHaveBeenCalledTimes(2));
  });

  it("rejeitar abre confirmação com os textos exatos, chama reject e não aprova", async () => {
    let resolver!: (r: ResultadoRejeicao) => void;
    mocks.listar.mockResolvedValue([pendente()]);
    mocks.rejeitar.mockImplementation(
      () =>
        new Promise<ResultadoRejeicao>((resolve) => {
          resolver = resolve;
        }),
    );
    renderizar();

    const botao = await screen.findByRole("button", {
      name: "Rejeitar: Enviar mensagem no WhatsApp (Operador de Vendas)",
    });
    fireEvent.click(botao);
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText("Rejeitar este passo?")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Ação: Enviar mensagem no WhatsApp (crm_send_whatsapp_message)",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Agente: Operador de Vendas")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Rejeitar encerra este pedido sem executar: nada é enviado nem alterado. Se precisar, o Operador terá de pedir de novo.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Rejeitar" }));
    expect(
      await within(dialog).findByRole("button", { name: "Rejeitando…" }),
    ).toBeDisabled();
    expect(mocks.aprovar).not.toHaveBeenCalled();

    resolver({ id: "apr-1", status: "rejected", decided_at: new Date().toISOString() });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Passo rejeitado. Nada foi executado."),
    );
    expect(mocks.rejeitar).toHaveBeenCalledWith("apr-1");
    await waitFor(() => expect(mocks.listar).toHaveBeenCalledTimes(2));
  });

  it("409 de conflito avisa, atualiza a lista e não executa de novo", async () => {
    mocks.listar.mockResolvedValue([pendente()]);
    mocks.aprovar.mockRejectedValue(
      new ApiError(409, "state_conflict", undefined, "req-1", "Esta aprovação já foi decidida."),
    );
    renderizar();

    const dialog = await abrirAprovar(pendente());
    fireEvent.click(within(dialog).getByRole("button", { name: "Aprovar e executar" }));

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        "Este passo expirou ou já foi decidido por outra pessoa. A lista foi atualizada.",
      ),
    );
    await waitFor(() => expect(mocks.listar).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
  });

  it("409 de prazo expirado usa o toast próprio de expiração e atualiza a lista", async () => {
    mocks.listar.mockResolvedValue([pendente()]);
    mocks.aprovar.mockRejectedValue(
      new ApiError(
        409,
        "state_conflict",
        undefined,
        "req-2",
        "A aprovação expirou e não será executada.",
      ),
    );
    renderizar();

    const dialog = await abrirAprovar(pendente());
    fireEvent.click(within(dialog).getByRole("button", { name: "Aprovar e executar" }));

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        "O prazo terminou: este passo não será executado.",
      ),
    );
    await waitFor(() => expect(mocks.listar).toHaveBeenCalledTimes(2));
  });

  it("422 de validação vira conflito e atualiza a lista", async () => {
    mocks.listar.mockResolvedValue([pendente()]);
    mocks.rejeitar.mockRejectedValue(
      new ApiError(
        422,
        "validation_failed",
        undefined,
        "req-3",
        "Os argumentos não conferem com o schema da ferramenta.",
      ),
    );
    renderizar();

    const botao = await screen.findByRole("button", {
      name: "Rejeitar: Enviar mensagem no WhatsApp (Operador de Vendas)",
    });
    fireEvent.click(botao);
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Rejeitar" }));

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        "Este passo expirou ou já foi decidido por outra pessoa. A lista foi atualizada.",
      ),
    );
    await waitFor(() => expect(mocks.listar).toHaveBeenCalledTimes(2));
  });

  it.each([401, 403])("sem permissão (%i) mostra o toast exato sem atualizar a lista", async (status) => {
    mocks.listar.mockResolvedValue([pendente()]);
    mocks.aprovar.mockRejectedValue(
      new ApiError(status, "forbidden_role", undefined, "req-4", "Papel insuficiente."),
    );
    renderizar();

    const dialog = await abrirAprovar(pendente());
    fireEvent.click(within(dialog).getByRole("button", { name: "Aprovar e executar" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Você não tem permissão para decidir este passo.",
      ),
    );
    expect(mocks.listar).toHaveBeenCalledTimes(1);
  });
});
