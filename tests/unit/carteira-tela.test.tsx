/**
 * TELA DA CARTEIRA DE CLIENTES (F2a — leitura).
 *
 * Mede o que o operador vê e o que os controles fazem: agrupamento por
 * cidade/UF (Irati/PR × Irati/SC × Sem cidade/UF), linha/card com CNPJ válido
 * (nunca CPF/inválido), última tentativa, próxima ação atrasada, filtros por
 * Cidade/UF, status, próxima ação e busca, chips/limpar filtros e os estados
 * de carregando, vazio e erro.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "date-fns";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useLocaleDeData: () => ptBR as Locale };
});

import {
  CarteiraClientes,
  type CarteiraClientesProps,
} from "@/components/contacts/CarteiraClientes";
import type { CidadeCanonica } from "@/lib/contacts/cidades";
import type {
  ContatoDaCarteira,
  EstadoFiltrosCarteira,
  ResumoDaCarteira,
} from "@/lib/contacts/carteira";

const CIDADES: CidadeCanonica[] = [
  { nome: "Irati", uf: "PR", rotulo: "Irati/PR", variantes: ["Irati", "IRATI"] },
  { nome: "Irati", uf: "SC", rotulo: "Irati/SC", variantes: ["Irati"] },
];

function dataCurta(iso: string): string {
  const d = new Date(iso);
  const dia = String(d.getDate()).padStart(2, "0");
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  return `${dia}/${mes}/${d.getFullYear()}`;
}

function isoLocal(offsetDias: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDias);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
}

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
    cidade: null,
    uf: null,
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
      fantasia: "Fantasia Alfa",
      cnpj: "12345678000195",
      cidade: "Irati",
      uf: "PR",
      phone_number: "+5542999990000",
      carteira_status: "contatado",
      ultima_tentativa: {
        id: "tentativa-pr-1",
        tipo: "whatsapp",
        resultado: "Pediu retorno",
        observacao: null,
        ocorrida_em: "2026-12-12T15:00:00.000Z",
        created_at: "2026-12-12T15:00:00.000Z",
        user_id: "user-1",
      },
      proxima_acao_em: isoLocal(-2),
      proxima_acao_nota: "Ligar de novo",
    }),
    contato({
      id: "pr-2",
      display_name: "Beta PR",
      cnpj: "11222333000190", // 14 dígitos, DV inválido
      cidade: "Irati",
      uf: "PR",
      phone_number: null,
      carteira_status: "nao_contatado",
    }),
    contato({
      id: "pr-3",
      display_name: "Gama PR",
      cpf_hash: "hash",
      source_metadata: { mercos: { documento: "42040906991" } }, // CPF nunca vira CNPJ
      cidade: "Irati",
      uf: "PR",
      carteira_status: "pedir_retorno",
    }),
    contato({
      id: "sc-1",
      display_name: "Delta SC",
      cnpj: "11222333000181",
      cidade: "Irati",
      uf: "SC",
      phone_number: "+5547999990000",
      carteira_status: "contatado",
    }),
    contato({
      id: "sem-1",
      display_name: "Sem UF Um",
      cidade: "Irati",
      uf: null,
      carteira_status: "nao_contatado",
    }),
  ];
}

function resumoDeTeste(): ResumoDaCarteira[] {
  return [
    {
      cidade: "Irati",
      uf: "PR",
      rotulo: "Irati/PR",
      total: 3,
      nao_contatado: 1,
      contatado: 1,
      pedir_retorno: 1,
    },
    {
      cidade: "Irati",
      uf: "SC",
      rotulo: "Irati/SC",
      total: 1,
      nao_contatado: 0,
      contatado: 1,
      pedir_retorno: 0,
    },
    {
      cidade: "",
      uf: "",
      rotulo: "Sem cidade/UF",
      total: 1,
      nao_contatado: 1,
      contatado: 0,
      pedir_retorno: 0,
    },
  ];
}

const FILTROS_PADRAO: EstadoFiltrosCarteira = {
  busca: "",
  cidade: "",
  status: "",
  proximaAcao: "",
  agrupar: "rota",
};

function montarProps(over: Partial<CarteiraClientesProps> = {}): CarteiraClientesProps {
  return {
    filtros: FILTROS_PADRAO,
    cidades: CIDADES,
    semMunicipio: 1,
    contatos: contatosDeTeste(),
    resumo: resumoDeTeste(),
    isLoading: false,
    isError: false,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    onRetry: vi.fn(),
    onCarregarMais: vi.fn(),
    onMudarFiltros: vi.fn(),
    onLimparFiltros: vi.fn(),
    ...over,
  };
}

afterEach(cleanup);

describe("Carteira de Clientes — agrupamento e conteúdo", () => {
  it("separa Irati/PR, Irati/SC e 'Sem cidade/UF' com total e contagens por status", () => {
    render(<CarteiraClientes {...montarProps()} />);

    const grupos = screen.getAllByTestId("carteira-grupo");
    expect(grupos).toHaveLength(3);

    expect(
      within(grupos[0]!).getByRole("heading", { level: 2, name: /Irati\/PR/ }),
    ).toHaveTextContent("Irati/PR · 3 clientes");
    expect(
      within(grupos[0]!).getByText("1 não contatado · 1 contatado · 1 pedir retorno"),
    ).toBeInTheDocument();

    expect(
      within(grupos[1]!).getByRole("heading", { level: 2, name: /Irati\/SC/ }),
    ).toHaveTextContent("Irati/SC · 1 cliente");
    // Contato de Irati/SC não aparece no grupo de Irati/PR e vice-versa.
    expect(within(grupos[0]!).queryByText("Delta SC")).toBeNull();
    expect(within(grupos[1]!).queryByText("Alfa PR")).toBeNull();

    expect(
      within(grupos[2]!).getByRole("heading", { level: 2, name: /Sem cidade\/UF/ }),
    ).toBeInTheDocument();
    // Contato com cidade preenchida mas SEM UF não some: cai no grupo próprio.
    expect(within(grupos[2]!).getAllByText("Sem UF Um").length).toBeGreaterThan(0);
  });

  it("linha/card mostram nome, fantasia, CNPJ válido, cidade/UF, telefone, status, última tentativa e próxima ação atrasada", () => {
    render(<CarteiraClientes {...montarProps()} />);
    const grupoPR = screen.getAllByTestId("carteira-grupo")[0]!;
    const tabela = within(grupoPR).getByTestId("carteira-tabela-desktop");
    const linhaAlfa = within(tabela).getByRole("link", { name: "Alfa PR" }).closest("tr")!;

    expect(within(linhaAlfa).getByRole("link", { name: "Alfa PR" })).toHaveAttribute(
      "href",
      "/app/contacts/pr-1",
    );
    expect(within(linhaAlfa).getByText("Fantasia Alfa")).toBeInTheDocument();
    expect(within(linhaAlfa).getByText("CNPJ 12.345.678/0001-95")).toBeInTheDocument();
    expect(within(linhaAlfa).getByText("Irati/PR")).toBeInTheDocument();
    expect(within(linhaAlfa).getByText("+5542999990000")).toBeInTheDocument();
    expect(within(linhaAlfa).getByText("Contatado")).toBeInTheDocument();
    expect(within(linhaAlfa).getByText("WhatsApp · 12/12/2026")).toBeInTheDocument();
    expect(within(linhaAlfa).getByText("Pediu retorno")).toBeInTheDocument();
    expect(within(linhaAlfa).getByText(dataCurta(isoLocal(-2)))).toBeInTheDocument();
    expect(within(linhaAlfa).getByText("Ligar de novo")).toBeInTheDocument();
    // "Atrasada" tem texto + ícone (não depende só de cor) e aria-label com data.
    expect(within(linhaAlfa).getByText("Atrasada")).toBeInTheDocument();
    expect(
      within(linhaAlfa).getByLabelText(`${dataCurta(isoLocal(-2))} · Atrasada`),
    ).toBeInTheDocument();

    // CPF nunca vira CNPJ; CNPJ de 14 dígitos com DV inválido some no fallback.
    expect(within(grupoPR).queryByText(/11\.222\.333\/0001-90/)).toBeNull();
    expect(within(grupoPR).queryByText(/420\.409\.069-91/)).toBeNull();
    expect(within(grupoPR).getAllByText("Sem CNPJ").length).toBeGreaterThan(0);

    const linhaBeta = within(tabela).getByRole("link", { name: "Beta PR" }).closest("tr")!;
    expect(within(linhaBeta).getByText("Sem CNPJ")).toBeInTheDocument();
    expect(within(linhaBeta).getByText("Sem telefone")).toBeInTheDocument();
    expect(within(linhaBeta).getByText("Sem tentativa")).toBeInTheDocument();
    expect(within(linhaBeta).getByLabelText("Sem próxima ação")).toBeInTheDocument();
    expect(within(linhaBeta).getByText("Não contatado")).toBeInTheDocument();

    // Card mobile existe com ação "Abrir ficha" e alvo de toque de 44px.
    const cards = within(grupoPR).getByTestId("carteira-cards");
    const cardAlfa = within(cards).getByRole("link", {
      name: "Abrir ficha de Alfa PR",
    });
    expect(cardAlfa).toHaveAttribute("href", "/app/contacts/pr-1");
    expect(cardAlfa.className).toContain("min-h-11");
  });

  it("sem agrupar, mostra lista única ordenada por nome e sem cabeçalhos de grupo", () => {
    render(
      <CarteiraClientes
        {...montarProps({ filtros: { ...FILTROS_PADRAO, agrupar: "lista" } })}
      />,
    );
    expect(screen.queryAllByTestId("carteira-grupo")).toHaveLength(0);
    const lista = screen.getByTestId("carteira-lista-unica");
    const tabela = within(lista).getByTestId("carteira-tabela-desktop");
    const nomes = within(tabela)
      .getAllByRole("link")
      .map((a) => a.textContent)
      .filter((n) => n && !n.startsWith("Abrir ficha"));
    expect(nomes).toEqual(["Alfa PR", "Beta PR", "Delta SC", "Gama PR", "Sem UF Um"]);
  });

  it("mostra 'Mostrando X de Y' e 'Carregar mais' quando há próxima página", () => {
    const onCarregarMais = vi.fn();
    const resumoMaior = resumoDeTeste().map((g, i) =>
      i === 0 ? { ...g, total: 8 } : g,
    );
    render(
      <CarteiraClientes
        {...montarProps({ hasNextPage: true, onCarregarMais, resumo: resumoMaior })}
      />,
    );
    expect(screen.getByTestId("carteira-contagem")).toHaveTextContent("Mostrando 5 de 10 clientes");
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
    expect(onCarregarMais).toHaveBeenCalledTimes(1);
  });

  it("sem resumo do backend, os grupos e contagens saem dos itens carregados", () => {
    render(<CarteiraClientes {...montarProps({ resumo: null })} />);
    const grupos = screen.getAllByTestId("carteira-grupo");
    expect(grupos).toHaveLength(3);
    expect(
      within(grupos[0]!).getByText("1 não contatado · 1 contatado · 1 pedir retorno"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("carteira-contagem")).toHaveTextContent("5 clientes");
  });
});

describe("Carteira de Clientes — filtros e URL", () => {
  it("Cidade/UF lista Irati/PR e Irati/SC separados + 'Sem cidade/UF'; escolhas avisam o pai", () => {
    const onMudarFiltros = vi.fn();
    render(<CarteiraClientes {...montarProps({ onMudarFiltros })} />);

    const cidade = document.getElementById("carteira-cidade") as HTMLSelectElement;
    const opcoes = Array.from(cidade.options).map((o) => o.textContent);
    expect(opcoes).toEqual(["Todas as cidades", "Irati/PR", "Irati/SC", "Sem cidade/UF"]);
    fireEvent.change(cidade, { target: { value: "Irati/PR" } });
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ cidade: "Irati/PR" });
    fireEvent.change(cidade, { target: { value: "Irati/SC" } });
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ cidade: "Irati/SC" });
    fireEvent.change(cidade, { target: { value: "sem_cidade" } });
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ cidade: "sem_cidade" });

    const status = document.getElementById("carteira-status") as HTMLSelectElement;
    fireEvent.change(status, { target: { value: "contatado" } });
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ status: "contatado" });

    const acao = document.getElementById("carteira-acao") as HTMLSelectElement;
    fireEvent.change(acao, { target: { value: "hoje" } });
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ proximaAcao: "hoje" });
    fireEvent.change(acao, { target: { value: "atrasada" } });
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ proximaAcao: "atrasada" });

    const agrupar = screen.getByRole("switch");
    expect(agrupar).toHaveAttribute("aria-checked", "true");
    fireEvent.click(agrupar);
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ agrupar: "lista" });
  });

  it("busca tem debounce de 250ms e envia o texto (nome/CNPJ/telefone vão em search)", async () => {
    const onMudarFiltros = vi.fn();
    render(
      <CarteiraClientes
        {...montarProps({
          contatos: [],
          resumo: null,
          onMudarFiltros,
          filtros: FILTROS_PADRAO,
        })}
      />,
    );
    const busca = screen.getByTestId("carteira-busca") as HTMLInputElement;
    fireEvent.change(busca, { target: { value: "12345678000195" } });
    expect(onMudarFiltros).not.toHaveBeenCalled();
    await waitFor(
      () => expect(onMudarFiltros).toHaveBeenCalledWith({ busca: "12345678000195" }),
      { timeout: 1500 },
    );
  });

  it("chips refletem os filtros ativos, removem um a um e 'Limpar filtros' limpa tudo", () => {
    const onMudarFiltros = vi.fn();
    const onLimparFiltros = vi.fn();
    render(
      <CarteiraClientes
        {...montarProps({
          onMudarFiltros,
          onLimparFiltros,
          filtros: {
            busca: "silva",
            cidade: "Irati/PR",
            status: "nao_contatado",
            proximaAcao: "atrasada",
            agrupar: "rota",
          },
        })}
      />,
    );

    expect(screen.getByText("Buscar: silva")).toBeInTheDocument();
    expect(screen.getByText("Cidade/UF: Irati/PR")).toBeInTheDocument();
    expect(screen.getByText("Status: Não contatado")).toBeInTheDocument();
    expect(screen.getByText("Próxima ação: Atrasada")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Remover filtro Cidade/UF: Irati/PR" }),
    );
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ cidade: "" });

    fireEvent.click(
      screen.getByRole("button", { name: "Remover filtro Status: Não contatado" }),
    );
    expect(onMudarFiltros).toHaveBeenLastCalledWith({ status: "" });

    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
    expect(onLimparFiltros).toHaveBeenCalledTimes(1);
  });
});

describe("Carteira de Clientes — estados", () => {
  it("carregando: região ocupada com esqueleto, sem tabela nem falso vazio", () => {
    render(<CarteiraClientes {...montarProps({ isLoading: true, contatos: [], resumo: null })} />);
    const regiao = screen.getByRole("region", { name: "Carregando clientes da carteira" });
    expect(regiao).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByTestId("carteira-vazio")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("erro: estado de erro com 'Tentar novamente' chamando o refetch", () => {
    const onRetry = vi.fn();
    render(
      <CarteiraClientes
        {...montarProps({ isError: true, contatos: [], resumo: null, onRetry })}
      />,
    );
    expect(screen.getByText("Não foi possível carregar a carteira")).toBeInTheDocument();
    expect(
      screen.getByText("Verifique sua conexão e tente de novo."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("vazio sem filtros: convida a ir para Clientes", () => {
    render(<CarteiraClientes {...montarProps({ contatos: [], resumo: null })} />);
    expect(screen.getByText("Sua carteira está vazia")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Ir para Clientes" });
    expect(link).toHaveAttribute("href", "/app/contacts");
  });

  it("vazio com filtros: explica o recorte e oferece 'Limpar filtros'", () => {
    const onLimparFiltros = vi.fn();
    render(
      <CarteiraClientes
        {...montarProps({
          contatos: [],
          resumo: null,
          onLimparFiltros,
          filtros: { ...FILTROS_PADRAO, cidade: "Irati/PR" },
        })}
      />,
    );
    expect(screen.getByText("Nenhum cliente encontrado")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Nenhum cliente atende aos filtros aplicados. Ajuste a busca ou limpe os filtros.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByTestId("carteira-vazio")).getByRole("button", {
        name: "Limpar filtros",
      }),
    );
    expect(onLimparFiltros).toHaveBeenCalledTimes(1);
  });
});
