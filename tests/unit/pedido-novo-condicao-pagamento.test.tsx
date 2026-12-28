/**
 * SELETOR DE CONDIÇÃO DE PAGAMENTO NO CRIADOR DE PEDIDOS.
 *
 * O select estava controlado por `formaPagamento`, que só guarda os três
 * códigos legados (`a_vista`, `agendado_30`, `agendado_45`). Qualquer condição
 * cadastrada pela organização com outro código (ex.: `boleto_14_dias`) era
 * recebida em `condicao` pelo nome, mas o select voltava para "Selecione a
 * condição" porque `formaPagamento` ficava vazio.
 *
 * Aqui se prova o contrato inteiro:
 *  - condição custom: o select mantém o código escolhido e o payload manda
 *    `condicao_pagamento` pelo nome + `forma_pagamento: null`;
 *  - condição legada: além de manter o código, alimenta `forma_pagamento`;
 *  - código que existe no protótipo (`constructor`) não vira enum legado;
 *  - transições legado → custom → legado → vazio;
 *  - rascunho: condição custom volta pelo nome normalizado em `opcoesDePrazo`;
 *    legado só com `formaPagamento` volta quando `condicao` está vazia;
 *  - rascunho antigo com nome sem match (ex.: "30/60") ou condição renomeada/
 *    desativada fica no placeholder e exige reseleção, sem remapear em silêncio;
 *  - prévia não mostra "Prazo livre" quando há condição custom selecionada.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: mocks.get, post: mocks.post, patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({ useConfirmar: () => vi.fn() }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { OrderEditor } from "@/app/app/pedidos/novo/_editor";
import { chaveDoRascunho } from "@/app/app/pedidos/novo/_autosave";

type Textos = ComponentProps<typeof OrderEditor>["textos"];
const TEXTOS = new Proxy({} as Textos, { get: (_alvo, prop) => String(prop) });
const ESCOPO = "org-teste:user-teste";
const CHAVE = chaveDoRascunho(ESCOPO);

const PRAZOS = [
  { codigo: "a_vista", nome: "À vista" },
  { codigo: "boleto_14_dias", nome: "Boleto 14 dias" },
  { codigo: "boleto_7_dias", nome: "Boleto 7 dias" },
  { codigo: "constructor", nome: "Condição construtora" },
];

const LINHA = {
  key: "linha-1",
  product_id: "prod-1",
  codigo: "P1",
  nome: "Pão",
  quantidade: 1,
  permite_fracao: false,
  precoTexto: "10,00",
  descontoPct: 0,
  estoque: null,
};

function semearRascunho(dados: Record<string, unknown> = {}) {
  window.localStorage.setItem(
    CHAVE,
    JSON.stringify({
      salvoEm: Date.now(),
      dados: {
        contatoId: null,
        clienteNome: "Maria da Silva",
        linhas: [LINHA],
        condicao: "",
        formaPagamento: "",
        observacoes: "",
        ...dados,
      },
    }),
  );
}

function renderEditor(prazos: { codigo: string; nome: string }[] = PRAZOS) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OrderEditor
        produtos={[]}
        contatos={[]}
        tabelas={[]}
        verMargem={false}
        comissaoPct={null}
        descontoMaxVendedorPct={5}
        nomeOrganizacao="Organização Teste"
        nomeVendedor="Vendedor"
        escopoDoRascunho={ESCOPO}
        textos={TEXTOS}
        prazos={prazos}
      />
    </QueryClientProvider>,
  );
}

const seletor = () => document.getElementById("condicao") as HTMLSelectElement;
const campoCliente = () => document.getElementById("busca-cliente") as HTMLInputElement;

async function finalizar() {
  const botoes = screen.getAllByRole("button", { name: "finalizar" });
  fireEvent.click(botoes[botoes.length - 1]!);
  await waitFor(() => expect(mocks.post).toHaveBeenCalled());
  return mocks.post.mock.calls[0]?.[1] as Record<string, unknown>;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  mocks.get.mockReset();
  mocks.get.mockResolvedValue({ data: [] });
  mocks.post.mockReset();
  mocks.post.mockResolvedValue({
    data: { id: "ped-1", numero: 42, aprovacao_necessaria: false },
  });
  semearRascunho();
});

afterEach(() => cleanup());

describe("condição de pagamento no criador de pedidos", () => {
  it("condição custom mantém o código no select e manda o nome no payload", async () => {
    renderEditor();
    await waitFor(() => expect(seletor().value).toBe(""));

    fireEvent.change(seletor(), { target: { value: "boleto_14_dias" } });

    expect(seletor().value).toBe("boleto_14_dias");
    expect(seletor().selectedOptions[0]?.textContent).toBe("Boleto 14 dias");

    const corpo = await finalizar();
    expect(corpo.condicao_pagamento).toBe("Boleto 14 dias");
    expect(corpo.forma_pagamento).toBeNull();
  });

  it("condição legada mantém o código no select e continua alimentando forma_pagamento", async () => {
    renderEditor();
    await waitFor(() => expect(seletor().value).toBe(""));

    fireEvent.change(seletor(), { target: { value: "a_vista" } });

    expect(seletor().value).toBe("a_vista");
    expect(seletor().selectedOptions[0]?.textContent).toBe("À vista");

    const corpo = await finalizar();
    expect(corpo.condicao_pagamento).toBe("À vista");
    expect(corpo.forma_pagamento).toBe("a_vista");
  });

  it("código do protótipo (constructor) não vira forma_pagamento legada", async () => {
    renderEditor();
    await waitFor(() => expect(seletor().value).toBe(""));

    fireEvent.change(seletor(), { target: { value: "constructor" } });

    expect(seletor().value).toBe("constructor");
    const corpo = await finalizar();
    expect(corpo.condicao_pagamento).toBe("Condição construtora");
    expect(corpo.forma_pagamento).toBeNull();
  });

  it("transita legado → custom → legado → vazio mantendo o select coerente", async () => {
    renderEditor();
    await waitFor(() => expect(seletor().value).toBe(""));

    fireEvent.change(seletor(), { target: { value: "a_vista" } });
    expect(seletor().value).toBe("a_vista");

    fireEvent.change(seletor(), { target: { value: "boleto_14_dias" } });
    expect(seletor().value).toBe("boleto_14_dias");

    fireEvent.change(seletor(), { target: { value: "a_vista" } });
    expect(seletor().value).toBe("a_vista");

    fireEvent.change(seletor(), { target: { value: "" } });
    expect(seletor().value).toBe("");

    const corpo = await finalizar();
    expect(corpo.condicao_pagamento).toBeUndefined();
    expect(corpo.forma_pagamento).toBeNull();
  });

  it("rascunho com condição custom restaura o select pelo nome normalizado", async () => {
    semearRascunho({ condicao: "  BOLETO 14 DIAS ", formaPagamento: "" });

    renderEditor();

    await waitFor(() => expect(seletor().value).toBe("boleto_14_dias"));
    expect(seletor().selectedOptions[0]?.textContent).toBe("Boleto 14 dias");

    const corpo = await finalizar();
    expect(corpo.condicao_pagamento).toBe("BOLETO 14 DIAS");
    expect(corpo.forma_pagamento).toBeNull();
  });

  it("rascunho legado sem condição restaura o select por formaPagamento", async () => {
    semearRascunho({ condicao: "", formaPagamento: "a_vista" });

    renderEditor();

    await waitFor(() => expect(seletor().value).toBe("a_vista"));
    expect(seletor().selectedOptions[0]?.textContent).toBe("À vista");
  });

  it("rascunho antigo com condição '30/60' e prazo legado fica no placeholder (não remapeia)", async () => {
    semearRascunho({ condicao: "30/60", formaPagamento: "agendado_30" });

    renderEditor();

    await waitFor(() => expect(campoCliente().value).toBe("Maria da Silva"));
    expect(seletor().value).toBe("");
  });

  it("condição renomeada/desativada cai no placeholder e exige nova seleção", async () => {
    semearRascunho({ condicao: "Boleto 14 dias", formaPagamento: "" });
    // A lista ativa já não tem esse nome: a opção antiga foi renomeada/desativada.
    renderEditor([{ codigo: "boleto_7_dias", nome: "Boleto 7 dias" }]);

    await waitFor(() => expect(campoCliente().value).toBe("Maria da Silva"));
    expect(seletor().value).toBe("");

    fireEvent.change(seletor(), { target: { value: "boleto_7_dias" } });
    expect(seletor().value).toBe("boleto_7_dias");

    const corpo = await finalizar();
    expect(corpo.condicao_pagamento).toBe("Boleto 7 dias");
    expect(corpo.forma_pagamento).toBeNull();
  });

  it("prévia com condição custom não exibe a linha falsa de 'Prazo livre'", async () => {
    renderEditor();
    await waitFor(() => expect(seletor().value).toBe(""));

    fireEvent.change(seletor(), { target: { value: "boleto_14_dias" } });
    fireEvent.click(screen.getByRole("button", { name: "Visualizar" }));

    const previa = within(screen.getByRole("dialog"));
    expect(previa.getByText("Boleto 14 dias")).toBeTruthy();
    expect(previa.queryByText("prazoLivre")).toBeNull();
    expect(previa.queryByText("formaPagamento")).toBeNull();
  });
});
