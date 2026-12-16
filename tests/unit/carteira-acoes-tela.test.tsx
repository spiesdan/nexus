/**
 * CARTEIRA F2b — ações na tela.
 *
 * Prova o que a F2a não podia provar: WhatsApp é link real e só pergunta
 * depois do clique; status e tentativa exigem confirmação manual (single e
 * lote até 50); registrar tentativa NÃO marca contatado sozinho; próxima ação
 * edita e limpa; erro do servidor mantém o diálogo aberto sem gravar de novo.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "date-fns";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useLocaleDeData: () => ptBR as Locale, useTagDeIdioma: () => "pt-BR" };
});

import { CarteiraClientes, type CarteiraClientesProps } from "@/components/contacts/CarteiraClientes";
import type { CidadeCanonica } from "@/lib/contacts/cidades";
import {
  FILTROS_CARTEIRA_PADRAO,
  type ContatoDaCarteira,
  type EstadoFiltrosCarteira,
} from "@/lib/contacts/carteira";
import type { AcoesDaCarteira } from "@/lib/contacts/carteira-acoes";

const CIDADES: CidadeCanonica[] = [
  { nome: "Irati", uf: "PR", rotulo: "Irati/PR", variantes: ["Irati", "IRATI"] },
];

function contato(over: Partial<ContatoDaCarteira> & { id: string }): ContatoDaCarteira {
  return {
    organization_id: "org-1",
    name: null,
    display_name: `Cliente ${over.id}`,
    email: null,
    email_normalized: null,
    phone_number: null,
    cpf_hash: null,
    cnpj: null,
    birthdate: null,
    tipo_pessoa: null,
    fantasia: null,
    ie: null,
    regime: null,
    logradouro: null,
    numero_end: null,
    complemento: null,
    bairro: null,
    cidade: "Irati",
    uf: "PR",
    cep: null,
    is_blocked: false,
    blocked_reason: null,
    is_anonymized: false,
    anonymized_at: null,
    is_merged_into: null,
    merged_at: null,
    consent: {},
    tags: [],
    source: "manual",
    source_metadata: {},
    limite_credito_cents: null,
    condicao_pagamento: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    last_activity_at: null,
    ...over,
  };
}

function contatosDeTeste(): ContatoDaCarteira[] {
  return [
    contato({
      id: "pr-1",
      display_name: "Alfa PR",
      phone_number: "+5542999990000",
      carteira_status: "contatado",
      ultima_tentativa: {
        id: "t-1",
        tipo: "whatsapp",
        resultado: "Pediu retorno",
        observacao: null,
        ocorrida_em: "2026-12-12T15:00:00.000Z",
        created_at: "2026-12-12T15:00:00.000Z",
        user_id: "u-1",
      },
      proxima_acao_em: "2026-12-20T15:00:00.000Z",
      proxima_acao_nota: "Ligar de novo",
    }),
    contato({
      id: "pr-2",
      display_name: "Beta PR",
      phone_number: null,
      carteira_status: "nao_contatado",
    }),
    contato({
      id: "pr-3",
      display_name: "Gama PR",
      phone_number: "+5542988880000",
      is_anonymized: true,
      carteira_status: "pedir_retorno",
    }),
  ];
}

function acoesDeTeste() {
  const alterarStatus = vi.fn<AcoesDaCarteira["alterarStatus"]>(async (ids) => ({
    ok: true,
    atualizados: ids.length,
    ignorados: 0,
    naoEncontrados: 0,
  }));
  const registrarTentativa = vi.fn<AcoesDaCarteira["registrarTentativa"]>(async (ids) => ({
    ok: true,
    criados: ids.length,
    ignorados: 0,
    naoEncontrados: 0,
    falhas: 0,
  }));
  const atualizarProximaAcao = vi.fn<AcoesDaCarteira["atualizarProximaAcao"]>(async (ids) => ({
    ok: true,
    atualizados: ids.length,
    falhas: 0,
  }));
  return { alterarStatus, registrarTentativa, atualizarProximaAcao };
}

type AcoesMock = ReturnType<typeof acoesDeTeste>;
type PropsDeTeste = Omit<CarteiraClientesProps, "acoes"> & { acoes?: AcoesMock };

function montarProps(over: Partial<PropsDeTeste> = {}): PropsDeTeste {
  const filtros: EstadoFiltrosCarteira = { ...FILTROS_CARTEIRA_PADRAO };
  return {
    filtros,
    cidades: CIDADES,
    semMunicipio: 0,
    contatos: contatosDeTeste(),
    resumo: null,
    isLoading: false,
    isError: false,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    onRetry: vi.fn(),
    onCarregarMais: vi.fn(),
    onMudarFiltros: vi.fn(),
    onLimparFiltros: vi.fn(),
    acoes: acoesDeTeste(),
    ...over,
  };
}

afterEach(cleanup);

describe("WhatsApp — link real em nova aba e pergunta depois do clique", () => {
  it("abre wa.me em nova aba, sem texto padrão, e não grava nada antes de confirmar", async () => {
    const props = montarProps({
      contatos: [
        contato({
          id: "b-1",
          display_name: "Beta Fone",
          phone_number: "+5542977770000",
          carteira_status: "nao_contatado",
        }),
      ],
    });
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    const link = within(cards).getByRole("link", { name: "Abrir WhatsApp de Beta Fone" });
    expect(link).toHaveAttribute("href", "https://wa.me/5542977770000");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("rel")).toContain("noreferrer");
    expect(link.getAttribute("href")).not.toContain("text=");
    expect(link.getAttribute("href")).not.toContain("?");

    fireEvent.click(link);
    const dialog = await screen.findByTestId("carteira-whatsapp-dialog");
    expect(
      within(dialog).getByText(/Quer marcar este cliente como contatado agora\?/),
    ).toBeInTheDocument();
    expect(props.acoes!.alterarStatus).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Agora não" }));
    await waitFor(() =>
      expect(screen.queryByTestId("carteira-whatsapp-dialog")).not.toBeInTheDocument(),
    );
    expect(props.acoes!.alterarStatus).not.toHaveBeenCalled();
  });

  it("só marca contatado quando a pessoa confirma no diálogo", async () => {
    const props = montarProps();
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("link", { name: "Abrir WhatsApp de Alfa PR" }));
    const dialog = await screen.findByTestId("carteira-whatsapp-dialog");
    // Alfa já é contatado: o diálogo informa e não oferece gravar de novo.
    expect(within(dialog).getByText(/já está marcado como contatado/)).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Marcar como contatado" }),
    ).not.toBeInTheDocument();
    expect(props.acoes!.alterarStatus).not.toHaveBeenCalled();

    // Beta (não contatado) e com telefone: pergunta e grava só na confirmação.
    const outro = montarProps({
      contatos: [contato({ id: "b-1", display_name: "Beta Fone", phone_number: "+5542977770000", carteira_status: "nao_contatado" })],
    });
    cleanup();
    render(<CarteiraClientes {...outro} />);
    const cards2 = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards2).getByRole("link", { name: "Abrir WhatsApp de Beta Fone" }));
    const d2 = await screen.findByTestId("carteira-whatsapp-dialog");
    expect(outro.acoes!.alterarStatus).not.toHaveBeenCalled();
    fireEvent.click(within(d2).getByRole("button", { name: "Marcar como contatado" }));
    await waitFor(() =>
      expect(outro.acoes!.alterarStatus).toHaveBeenCalledWith(["b-1"], "contatado"),
    );
  });

  it("sem telefone fica desabilitado e explicado; anonimizado não tem link", () => {
    render(<CarteiraClientes {...montarProps()} />);
    const cards = screen.getByTestId("carteira-cards");
    const semTelefone = within(cards).getByRole("button", {
      name: "WhatsApp indisponível: Sem telefone cadastrado para WhatsApp.",
    });
    expect(semTelefone).toBeDisabled();
    expect(
      within(cards).queryByRole("link", { name: "Abrir WhatsApp de Beta PR" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Abrir WhatsApp de Gama PR" }),
    ).not.toBeInTheDocument();
    expect(within(cards).getByRole("button", { name: /Alterar status de Gama PR/ })).toBeDisabled();
    expect(
      within(cards).getByRole("button", { name: /Registrar tentativa para Gama PR/ }),
    ).toBeDisabled();
  });
});

describe("status rápido — confirmação manual, single e lote", () => {
  it("não muda no clique: abre diálogo com o status atual marcado e só grava ao confirmar", async () => {
    const props = montarProps();
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("button", { name: "Alterar status de Alfa PR" }));
    const dialog = await screen.findByTestId("carteira-status-dialog");
    expect(within(dialog).getByRole("radio", { name: /Contatado/ })).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Confirmar status" })).toBeDisabled();
    expect(props.acoes!.alterarStatus).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("radio", { name: /Pedir retorno/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar status" }));
    await waitFor(() =>
      expect(props.acoes!.alterarStatus).toHaveBeenCalledWith(["pr-1"], "pedir_retorno"),
    );
    expect(await screen.findByTestId("carteira-feedback")).toHaveTextContent(
      "Status atualizado para Pedir retorno: Alfa PR — 1 cliente",
    );
  });

  it("lote: seleciona, confirma o novo status e limpa a seleção", async () => {
    const props = montarProps();
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("checkbox", { name: "Selecionar Alfa PR" }));
    fireEvent.click(within(cards).getByRole("checkbox", { name: "Selecionar Beta PR" }));
    expect(screen.getByTestId("carteira-selecionados")).toHaveTextContent("2 selecionados");

    fireEvent.click(screen.getByRole("button", { name: "Alterar status" }));
    const dialog = await screen.findByTestId("carteira-status-dialog");
    expect(within(dialog).getByText(/Alterar status de 2 clientes/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Confirmar status" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Contatado/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar status" }));
    await waitFor(() =>
      expect(props.acoes!.alterarStatus).toHaveBeenCalledWith(
        expect.arrayContaining(["pr-1", "pr-2"]),
        "contatado",
      ),
    );
    expect(props.acoes!.alterarStatus.mock.calls[0]?.[0]).toHaveLength(2);
    await waitFor(() =>
      expect(screen.queryByTestId("carteira-selecionados")).not.toBeInTheDocument(),
    );
  });

  it("erro do servidor mantém o diálogo aberto com a mensagem, sem feedback de sucesso", async () => {
    const props = montarProps();
    props.acoes!.alterarStatus.mockResolvedValueOnce({
      ok: false,
      erro: "Sem permissão para alterar este cliente.",
    });
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("button", { name: "Alterar status de Alfa PR" }));
    const dialog = await screen.findByTestId("carteira-status-dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Pedir retorno/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar status" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Sem permissão para alterar este cliente.",
      ),
    );
    expect(screen.queryByTestId("carteira-feedback")).not.toBeInTheDocument();
  });
});

describe("registrar tentativa — single e lote, sem efeito colateral escondido", () => {
  it("registrar tentativa não marca contatado nem mexe na próxima ação sem escolha explícita", async () => {
    const props = montarProps();
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("button", { name: "Registrar tentativa para Alfa PR" }));
    const dialog = await screen.findByTestId("carteira-tentativa-dialog");

    fireEvent.change(within(dialog).getByLabelText("Meio de contato"), {
      target: { value: "visita" },
    });
    fireEvent.change(within(dialog).getByLabelText("Resultado"), {
      target: { value: "Cliente ausente" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrar tentativa" }));

    await waitFor(() => expect(props.acoes!.registrarTentativa).toHaveBeenCalledTimes(1));
    const [ids, dados] = props.acoes!.registrarTentativa.mock.calls[0]!;
    expect(ids).toEqual(["pr-1"]);
    expect(dados.tipo).toBe("visita");
    expect(dados.resultado).toBe("Cliente ausente");
    expect(Number.isNaN(Date.parse(dados.ocorrida_em))).toBe(false);
    expect(props.acoes!.alterarStatus).not.toHaveBeenCalled();
    expect(props.acoes!.atualizarProximaAcao).not.toHaveBeenCalled();
  });

  it("com status e próxima ação escolhidos, aplica os três na ordem e mostra o resultado", async () => {
    const props = montarProps();
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("button", { name: "Registrar tentativa para Alfa PR" }));
    const dialog = await screen.findByTestId("carteira-tentativa-dialog");
    fireEvent.change(within(dialog).getByLabelText("Status na carteira (opcional)"), {
      target: { value: "pedir_retorno" },
    });
    fireEvent.click(within(dialog).getByLabelText("Limpar a próxima ação destes clientes"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrar tentativa" }));

    await waitFor(() => expect(props.acoes!.registrarTentativa).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(props.acoes!.alterarStatus).toHaveBeenCalledWith(["pr-1"], "pedir_retorno"),
    );
    expect(props.acoes!.atualizarProximaAcao).toHaveBeenCalledWith(["pr-1"], {
      em: null,
      nota: null,
    });
    await waitFor(() =>
      expect(screen.getByTestId("carteira-feedback")).toHaveTextContent(
        /Tentativa registrada.*status agora é Pedir retorno.*próxima ação removida/,
      ),
    );
  });

  it("se a tentativa grava e o status falha, o diálogo fecha e avisa (não duplica a tentativa)", async () => {
    const props = montarProps();
    props.acoes!.alterarStatus.mockResolvedValueOnce({
      ok: false,
      erro: "Falha ao mudar status",
    });
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("button", { name: "Registrar tentativa para Alfa PR" }));
    const dialog = await screen.findByTestId("carteira-tentativa-dialog");
    fireEvent.change(within(dialog).getByLabelText("Status na carteira (opcional)"), {
      target: { value: "pedir_retorno" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrar tentativa" }));

    await waitFor(() => expect(props.acoes!.registrarTentativa).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId("carteira-tentativa-dialog")).not.toBeInTheDocument());
    const aviso = await screen.findByTestId("carteira-aviso");
    expect(aviso).toHaveTextContent("Tentativa registrada, mas");
    expect(aviso).toHaveTextContent("Falha ao mudar status");
    expect(screen.queryByTestId("carteira-feedback")).not.toBeInTheDocument();
  });

  it("lote: registra a mesma tentativa para os selecionados e limpa a seleção", async () => {
    const props = montarProps();
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("checkbox", { name: "Selecionar Alfa PR" }));
    fireEvent.click(within(cards).getByRole("checkbox", { name: "Selecionar Beta PR" }));
    fireEvent.click(screen.getByRole("button", { name: "Registrar tentativa" }));
    const dialog = await screen.findByTestId("carteira-tentativa-dialog");
    expect(within(dialog).getByText(/Registrar tentativa para 2 clientes/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Meio de contato"), {
      target: { value: "whatsapp" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrar tentativa" }));
    await waitFor(() => expect(props.acoes!.registrarTentativa).toHaveBeenCalledTimes(1));
    const [ids, dados] = props.acoes!.registrarTentativa.mock.calls[0]!;
    expect(ids).toHaveLength(2);
    expect(dados.tipo).toBe("whatsapp");
    expect(props.acoes!.alterarStatus).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByTestId("carteira-selecionados")).not.toBeInTheDocument(),
    );
  });
});

describe("próxima ação — editar e limpar pelo PATCH do contato", () => {
  it("edita data e nota do contato escolhido", async () => {
    const props = montarProps();
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("button", { name: "Editar próxima ação de Alfa PR" }));
    const dialog = await screen.findByTestId("carteira-proxima-dialog");
    fireEvent.change(within(dialog).getByLabelText("Data"), {
      target: { value: "2026-12-22" },
    });
    fireEvent.change(within(dialog).getByLabelText("Nota"), {
      target: { value: "Confirmar horário" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar próxima ação" }));
    await waitFor(() =>
      expect(props.acoes!.atualizarProximaAcao).toHaveBeenCalledWith(["pr-1"], {
        em: "2026-12-22",
        nota: "Confirmar horário",
      }),
    );
    expect(await screen.findByTestId("carteira-feedback")).toHaveTextContent(
      "Próxima ação de Alfa PR atualizada.",
    );
  });

  it("limpa a próxima ação quando a pessoa marca Limpar", async () => {
    const props = montarProps();
    render(<CarteiraClientes {...props} />);
    const cards = screen.getByTestId("carteira-cards");
    fireEvent.click(within(cards).getByRole("button", { name: "Editar próxima ação de Alfa PR" }));
    const dialog = await screen.findByTestId("carteira-proxima-dialog");
    fireEvent.click(within(dialog).getByLabelText("Limpar a próxima ação"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar próxima ação" }));
    await waitFor(() =>
      expect(props.acoes!.atualizarProximaAcao).toHaveBeenCalledWith(["pr-1"], {
        em: null,
        nota: null,
      }),
    );
  });
});

describe("lote — teto de 50", () => {
  it("selecionar todos exibidos para em 50 e avisa", () => {
    const muitos = Array.from({ length: 55 }, (_, i) =>
      contato({
        id: `c-${String(i + 1).padStart(2, "0")}`,
        display_name: `Cliente ${String(i + 1).padStart(2, "0")}`,
      }),
    );
    render(<CarteiraClientes {...montarProps({ contatos: muitos })} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar todos os clientes exibidos" }));
    expect(screen.getByTestId("carteira-selecionados")).toHaveTextContent("50 selecionados");
    expect(screen.getByText(/O lote aceita até 50 clientes/)).toBeInTheDocument();
  });
});
