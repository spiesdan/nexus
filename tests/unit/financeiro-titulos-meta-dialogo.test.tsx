/**
 * C1-C — Aba Títulos: cartões pelo `meta` do servidor, recorte real, fonte de
 * “Recebido” rotulada e diálogos de confirmação de baixa/estorno (D1-02/D1-03).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  showApiError: vi.fn(),
  debounced: vi.fn(),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/useDebouncedCallback", () => ({
  useDebouncedCallback: () => mocks.debounced,
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => mocks.get(...args),
    post: (...args: unknown[]) => mocks.post(...args),
    delete: (...args: unknown[]) => mocks.delete(...args),
  },
}));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: {
    success: (...args: unknown[]) => mocks.success(...args),
    error: (...args: unknown[]) => mocks.error(...args),
    warning: (...args: unknown[]) => mocks.warning(...args),
    info: (...args: unknown[]) => mocks.info(...args),
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({
  COPY: {},
  showApiError: (...args: unknown[]) => mocks.showApiError(...args),
}));

import { AbaTitulos, type MetaTitulos } from "@/app/app/financeiro/_titulos";
import type { Titulo } from "@/app/api/v1/titulos/route";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import { ApiError } from "@/lib/api/types";

const TITULO: Titulo = {
  order_id: "ped-1",
  numero: 1237,
  cliente_nome: "Cliente Exemplo Ltda",
  parcela: 2,
  de: 3,
  vencimento: "2026-12-20",
  valor_cents: 123456,
  situacao: "a_vencer",
  condicao_pagamento: "30/60/90",
  avista: false,
  baixado_em: null,
};

const META_COMPLETO: MetaTitulos = {
  total_pedidos: 2500,
  pedidos_carregados: 2000,
  truncado: true,
  total_pedidos_org: 2601,
  kpis_incompletos: true,
  kpis: {
    vencido_cents: 111111,
    a_vencer_cents: 222222,
    recebido_cents: 333333,
  },
  kpis_escopo: "todos",
};

function responder(linhas: Titulo[], meta: MetaTitulos) {
  mocks.get.mockResolvedValue({ data: linhas, meta });
}

async function renderizar(props: { podeDarBaixa?: boolean } = {}) {
  render(<AbaTitulos podeDarBaixa={props.podeDarBaixa ?? true} />);
  await waitFor(() => expect(mocks.get).toHaveBeenCalled());
  // Espera a carga inicial sair do loading.
  await screen.findByTestId("titulo-kpi-vencido");
}

function abrirAcao(nome: "Dar baixa" | "Estornar") {
  const botoes = screen.getAllByRole("button", { name: nome });
  fireEvent.click(botoes[0]!);
  return screen.getByRole("dialog");
}

beforeEach(() => {
  mocks.get.mockReset();
  mocks.post.mockReset();
  mocks.delete.mockReset();
  mocks.success.mockReset();
  mocks.error.mockReset();
  mocks.warning.mockReset();
  mocks.info.mockReset();
  mocks.showApiError.mockReset();
  mocks.debounced.mockReset();
});

afterEach(cleanup);

describe("Aba Títulos — cartões, escopo e recorte pelo meta", () => {
  it("cartões usam meta.kpis, não a soma das linhas filtradas", async () => {
    // A linha tem R$ 1.234,56 (a vencer); os cartões devem mostrar o meta da org.
    responder([TITULO], META_COMPLETO);
    await renderizar();

    await waitFor(() => {
      expect(screen.getByTestId("titulo-kpi-vencido").textContent).toBe(comoMoeda(111111, "BRL"));
    });
    expect(screen.getByTestId("titulo-kpi-a-vencer").textContent).toBe(comoMoeda(222222, "BRL"));
    expect(screen.getByTestId("titulo-kpi-recebido").textContent).toBe(comoMoeda(333333, "BRL"));

    const cartao = (id: string) => screen.getByTestId(id).parentElement!;
    expect(within(cartao("titulo-kpi-vencido")).getByText("Vencido")).toBeTruthy();
    expect(within(cartao("titulo-kpi-a-vencer")).getByText("A vencer")).toBeTruthy();
    expect(
      within(cartao("titulo-kpi-recebido")).getByText("Recebido (baixas de parcelas)"),
    ).toBeTruthy();
  });

  it("mostra escopo, apoio, nota de rodapé e aviso de base >2.000 + recorte reais", async () => {
    responder([TITULO], META_COMPLETO);
    await renderizar();

    expect(screen.getByTestId("titulos-escopo").textContent).toBe(
      "Escopo: todos os títulos da organização (pedidos faturados, expedidos e entregues).",
    );
    expect(screen.getByTestId("titulos-apoio").textContent).toBe(
      "A busca e a situação filtram só a lista abaixo; não alteram estes cartões.",
    );
    expect(screen.getByTestId("titulos-nota-fonte").textContent).toBe(
      "Considera apenas as baixas registradas nesta aba (parcelas). Os Indicadores usam outra fonte (recebimentos do Financeiro).",
    );
    expect(screen.getByTestId("titulos-kpis-incompletos").textContent).toBe(
      "Base com mais de 2.000 pedidos: os valores podem estar incompletos.",
    );
    expect(screen.getByText(/Mostrando 2000 de 2500 pedidos/)).toBeTruthy();
  });

  it("sem corte nem base >2.000, não mostra aviso nem RecorteDaLista", async () => {
    responder([TITULO], {
      ...META_COMPLETO,
      total_pedidos: 1,
      pedidos_carregados: 1,
      truncado: false,
      total_pedidos_org: 1,
      kpis_incompletos: false,
    });
    await renderizar();

    await waitFor(() => {
      expect(screen.getByTestId("titulo-kpi-vencido").textContent).toBe(comoMoeda(111111, "BRL"));
    });
    expect(screen.queryByTestId("titulos-kpis-incompletos")).toBeNull();
    expect(screen.queryByText(/Mostrando/)).toBeNull();
  });

  it("sem podeDarBaixa, nenhum botão de ação aparece", async () => {
    responder([TITULO], META_COMPLETO);
    await renderizar({ podeDarBaixa: false });

    expect(screen.queryByRole("button", { name: "Dar baixa" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Estornar" })).toBeNull();
  });
});

describe("Aba Títulos — diálogo de baixa (D1-03)", () => {
  it("mostra os cinco dados, acessibilidade e Cancelar não chama a API", async () => {
    responder([TITULO], META_COMPLETO);
    await renderizar();

    const dialog = abrirAcao("Dar baixa");
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    const dentro = within(dialog);

    expect(dentro.getByTestId("dialog-cliente").textContent).toBe("Cliente Exemplo Ltda");
    expect(dentro.getByTestId("dialog-pedido").textContent).toBe(numeroDoPedido(1237));
    expect(dentro.getByTestId("dialog-parcela").textContent).toBe("2/3");
    expect(dentro.getByTestId("dialog-vencimento").textContent).toBe(
      new Date("2026-12-20T12:00:00Z").toLocaleDateString("pt-BR"),
    );
    expect(dentro.getByTestId("dialog-valor").textContent).toBe(comoMoeda(123456, "BRL"));

    const obs = dentro.getByLabelText("Observação (opcional)") as HTMLTextAreaElement;
    expect(obs.maxLength).toBe(500);
    // Nada de valor editável / pagamento parcial no diálogo.
    expect(dentro.queryByRole("spinbutton")).toBeNull();
    expect(dentro.queryAllByRole("textbox")).toHaveLength(1);

    fireEvent.click(dentro.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it("confirmar envia payload cheio + observação, toast, fecha e recarrega", async () => {
    responder([TITULO], META_COMPLETO);
    mocks.post.mockResolvedValue(undefined);
    await renderizar();

    const dialog = abrirAcao("Dar baixa");
    const dentro = within(dialog);
    fireEvent.change(dentro.getByLabelText("Observação (opcional)"), {
      target: { value: "Pago via PIX" },
    });
    fireEvent.click(dentro.getByRole("button", { name: "Registrar recebimento" }));

    await waitFor(() => {
      expect(mocks.post).toHaveBeenCalledWith("/api/v1/titulos/baixas", {
        order_id: "ped-1",
        parcela_n: 2,
        valor_cents: 123456,
        observacao: "Pago via PIX",
      });
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.success).toHaveBeenCalledWith("Recebimento registrado");
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
  });

  it("sem observação, a chave não é enviada no payload", async () => {
    responder([TITULO], META_COMPLETO);
    mocks.post.mockResolvedValue(undefined);
    await renderizar();

    const dialog = abrirAcao("Dar baixa");
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrar recebimento" }));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    const payload = mocks.post.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toEqual({
      order_id: "ped-1",
      parcela_n: 2,
      valor_cents: 123456,
    });
    expect(payload).not.toHaveProperty("observacao");
  });

  it("erro mantém o diálogo aberto, exibe causa inline (role=alert) e permite tentar de novo", async () => {
    responder([TITULO], META_COMPLETO);
    mocks.post.mockRejectedValueOnce(
      new ApiError(422, "validation_failed", undefined, "req-1", "Valor da parcela diverge do esperado."),
    );
    await renderizar();

    let dialog = abrirAcao("Dar baixa");
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrar recebimento" }));

    const alerta = await within(dialog).findByRole("alert");
    expect(alerta.textContent).toContain("Valor da parcela diverge do esperado.");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.get).toHaveBeenCalledTimes(1);

    // Botão volta ao normal e a segunda tentativa conclui.
    mocks.post.mockResolvedValueOnce(undefined);
    dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrar recebimento" }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.success).toHaveBeenCalledWith("Recebimento registrado");
  });

  it("em andamento desabilita ações com rótulo Registrando… e bloqueia duplo clique", async () => {
    responder([TITULO], META_COMPLETO);
    let resolver: ((v: unknown) => void) | undefined;
    mocks.post.mockImplementation(
      () =>
        new Promise((res) => {
          resolver = res;
        }),
    );
    await renderizar();

    const dialog = abrirAcao("Dar baixa");
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrar recebimento" }));

    const ocupado = await within(dialog).findByRole("button", { name: "Registrando…" });
    expect((ocupado as HTMLButtonElement).disabled).toBe(true);
    expect(
      (within(dialog).getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(ocupado);
    fireEvent.click(ocupado);
    expect(mocks.post).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver?.(undefined);
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Aba Títulos — diálogo de estorno (D1-03)", () => {
  const BAIXADO: Titulo = { ...TITULO, baixado_em: "2026-12-18T12:00:00Z" };

  it("Estornar exige confirmação e cancelar não chama DELETE", async () => {
    responder([BAIXADO], META_COMPLETO);
    await renderizar();

    const dialog = abrirAcao("Estornar");
    const dentro = within(dialog);
    expect(dentro.getByText(/desfaz o recebimento registrado/)).toBeTruthy();
    expect(dentro.getByTestId("dialog-cliente").textContent).toBe("Cliente Exemplo Ltda");
    expect(dentro.getByTestId("dialog-pedido").textContent).toBe(numeroDoPedido(1237));
    expect(dentro.getByTestId("dialog-parcela").textContent).toBe("2/3");
    expect(dentro.getByTestId("dialog-valor").textContent).toBe(comoMoeda(123456, "BRL"));
    expect(dentro.queryByLabelText("Observação (opcional)")).toBeNull();

    fireEvent.click(dentro.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("confirmar estorna com rótulo Estornando… desabilitado, DELETE correto e toast", async () => {
    responder([BAIXADO], META_COMPLETO);
    let resolver: ((v: unknown) => void) | undefined;
    mocks.delete.mockImplementation(
      () =>
        new Promise((res) => {
          resolver = res;
        }),
    );
    await renderizar();

    const dialog = abrirAcao("Estornar");
    // O botão do rodapé é o último "Estornar" dentro do diálogo.
    const botoes = within(dialog).getAllByRole("button", { name: "Estornar" });
    fireEvent.click(botoes[botoes.length - 1]!);

    const ocupado = await within(dialog).findByRole("button", { name: "Estornando…" });
    expect((ocupado as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.delete).toHaveBeenCalledWith(
      "/api/v1/titulos/baixas?order_id=ped-1&parcela_n=2",
    );
    fireEvent.click(ocupado);
    expect(mocks.delete).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver?.(undefined);
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.success).toHaveBeenCalledWith("Baixa estornada");
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
  });
});
