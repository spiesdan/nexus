/**
 * SELEÇÃO DO DIA E ATALHOS DE PERÍODO — o estado, não a aparência.
 *
 * Duas coisas que a tela promete e que só existem no DOM:
 *
 *  1. **Estado misto no grupo do dia.** Marcar 3 de 5 pedidos de um dia não é
 *     "nada marcado" nem "tudo marcado": o checkbox do cabeçalho precisa de
 *     `indeterminate = true`. Esse estado não é atributo HTML, é propriedade do
 *     elemento — por isso o teste lê a propriedade, não o markup.
 *  2. **`aria-pressed` no atalho que casa com as datas.** "Hoje/Ontem/Últimos 7
 *     dias" viraram controles segmentados; o ativo é derivado das duas datas,
 *     então o teste cobre o caso que casa e o que não casa.
 *
 * A prova visual (1440/390, antes/depois) é do e2e/da evidência; aqui se mede o
 * que um seletor CSS não vê.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PedidoComercial } from "@/lib/schemas/pedidos";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({ useConfirmar: () => vi.fn() }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn() },
}));

import { PedidosClient } from "@/app/app/pedidos/_client";
import { FiltroPorPeriodo, hojeEmChave } from "@/app/app/pedidos/_periodo";

afterEach(cleanup);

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

function pedido(id: string, numero: number, over: Partial<PedidoComercial> = {}): PedidoComercial {
  return {
    id,
    numero,
    contact_id: "22222222-2222-2222-2222-222222222222",
    cliente_nome: `CLIENTE ${numero}`,
    exige_nf: false,
    forma_pagamento: null,
    cliente_documento: "11.111.111/0001-11",
    created_by: "33333333-3333-3333-3333-333333333333",
    vendedor_user_id: null,
    emitente_nome: "Daniel",
    status: "em_analise",
    origem: "vendedor",
    moeda: "BRL",
    subtotal_cents: 13000,
    desconto_cents: 0,
    desconto_pct: null,
    frete_cents: 0,
    total_cents: 13000,
    condicao_pagamento: "30/60",
    price_table_id: null,
    informacoes_fiscais: null,
    observacoes: null,
    obs_interna: null,
    endereco_entrega: null,
    transportadora_nome: null,
    rastreamento: null,
    contato_no_cliente: null,
    modalidade_frete: "cif",
    previsao_entrega: null,
    parcelas: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...over,
  };
}

function montar(pedidos: PedidoComercial[]) {
  return render(
    <PedidosClient
      inicial={pedidos}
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

describe("seleção do dia nos cartões", () => {
  it("marcar alguns pedidos do dia deixa o grupo em estado misto", () => {
    montar([pedido("p1", 18558), pedido("p2", 18559), pedido("p3", 18560)]);

    // [grupo do dia, linha 1, linha 2, linha 3]
    const caixas = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(caixas).toHaveLength(4);
    const doDia = caixas[0]!;
    expect(doDia.indeterminate).toBe(false);

    fireEvent.click(caixas[1]!);

    expect(doDia.indeterminate, "1 de 3 marcados é estado misto").toBe(true);
    expect(doDia.checked).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("1 selecionados");
  });

  it("o checkbox do dia marca o dia inteiro e desmarca de uma vez", () => {
    montar([pedido("p1", 18558), pedido("p2", 18559), pedido("p3", 18560)]);

    const caixas = screen.getAllByRole("checkbox") as HTMLInputElement[];
    const doDia = caixas[0]!;

    fireEvent.click(doDia);

    expect(doDia.checked, "com todos marcados, o grupo fica marcado").toBe(true);
    expect(doDia.indeterminate).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("3 selecionados");

    fireEvent.click(doDia);

    expect(doDia.checked).toBe(false);
    // Sem seleção a barra de massa sai da tela — nada de status órfão.
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("o grupo do dia anuncia o alcance no nome acessível", () => {
    montar([pedido("p1", 18558)]);
    const doDia = screen.getByRole("checkbox", { name: /^Selecionar todos · / });
    expect(doDia).toBeTruthy();
  });
});

describe("atalhos de período", () => {
  const hoje = hojeEmChave(0);

  it("o atalho que casa com as datas fica aria-pressed", () => {
    render(<FiltroPorPeriodo de={hoje} ate={hoje} aoMudar={vi.fn()} />);

    const grupo = screen.getByRole("group", { name: "Período" });
    expect(within(grupo).getByRole("button", { name: "Hoje" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(grupo).getByRole("button", { name: "Ontem" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(within(grupo).getByRole("button", { name: "Últimos 7 dias" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("intervalo que nenhum atalho cobre não marca nenhum", () => {
    render(
      <FiltroPorPeriodo de={hojeEmChave(-12)} ate={hojeEmChave(-4)} aoMudar={vi.fn()} />,
    );

    const grupo = screen.getByRole("group", { name: "Período" });
    for (const nome of ["Hoje", "Ontem", "Últimos 7 dias"]) {
      expect(within(grupo).getByRole("button", { name: nome })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }
  });

  it("clicar no atalho manda as duas datas de uma vez", () => {
    const aoMudar = vi.fn();
    render(<FiltroPorPeriodo de="" ate="" aoMudar={aoMudar} />);

    fireEvent.click(screen.getByRole("button", { name: "Hoje" }));
    expect(aoMudar).toHaveBeenCalledWith({ de: hoje, ate: hoje });
  });
});
