/**
 * RASCUNHO DE NF-E AVULSA — a tela salva o formulário sem emitir, lista,
 * retoma, descarta com confirmação e resolve conflito de versão (409).
 *
 * O que este teste trava:
 *  - "Salvar rascunho" NUNCA chama `/invoices/validar` nem `POST /invoices`;
 *  - primeira gravação é POST; depois de salvar/retomar vira PATCH com version;
 *  - payload leva o formulário inteiro (cliente, contato, documento, frete,
 *    itens, destinatário, entrega, transporte, cobrança e dados adicionais);
 *  - lista carrega ao abrir a aba avulsa, mostra cliente ou "Sem cliente";
 *  - Retomar restaura modo avulsa + todos os campos;
 *  - Descartar só chama DELETE depois da confirmação na dialog;
 *  - 409 avisa, atualiza a lista e solta a versão velha (não sobrescreve calado);
 *  - emissão bem-sucedida descarta o rascunho aberto; falha no DELETE não bloqueia.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
const { get, post, patch, del, push, refresh, toast } = mocks;

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: mocks.get,
    post: mocks.post,
    patch: mocks.patch,
    delete: mocks.del,
  },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: mocks.toast,
}));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => async () => true,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));
vi.mock("@/app/app/pedidos/novo/_cliente", () => ({
  CustomerSelector: ({
    clienteNome,
    contatoId,
    aoEscolher,
  }: {
    clienteNome: string;
    contatoId: string | null;
    aoEscolher: (id: string | null, nome: string) => void;
  }) => (
    <>
      <input aria-label="Cliente" value={clienteNome} readOnly />
      <span data-testid="mock-contato-id">{contatoId ?? ""}</span>
      <button
        type="button"
        onClick={() => aoEscolher("11111111-1111-4111-8111-111111111111", "Maria da Silva")}
      >
        escolher
      </button>
    </>
  ),
}));
vi.mock("@/app/app/pedidos/novo/_produtos", () => ({
  ProductSearch: ({ aoAdicionar }: { aoAdicionar: (p: unknown, q: number) => void }) => (
    <button
      type="button"
      onClick={() =>
        aoAdicionar(
          {
            id: "22222222-2222-4222-8222-222222222222",
            nome: "Pão francês",
            codigo: "PAO-1",
            unidade: "UN",
            ncm: "19059090",
            preco_cents: 1000,
          },
          1,
        )
      }
    >
      adicionar produto
    </button>
  ),
}));

import { ApiError } from "@/lib/api/types";
import { EmitirNota } from "@/app/app/notas/_components/EmitirNota";
import {
  aplicarPayloadDoRascunho,
  clienteDoRascunho,
  montarPayloadDoRascunho,
  type ExtrasDoFormulario,
  type RascunhoFiscal,
} from "@/app/app/notas/_components/rascunho-avulsa";
import { calcularTotaisDaAvulsa } from "@/app/app/notas/_components/total-avulsa";
import {
  fiscalInvoiceDraftPayloadSchema,
  type FiscalInvoiceDraftPayload,
} from "@/lib/schemas/fiscal-invoice-drafts";
import type { ConfigFiscalSalva } from "@/lib/schemas/fiscal";

const CONFIG: ConfigFiscalSalva = {
  serie: "1",
  natureza_operacao: "Venda",
  cfop_padrao: "5102",
  emitente_documento: "27493187000169",
  ie: "123456",
  crt: "1",
  logradouro: "Rua da Empresa",
  numero_end: "9",
  bairro: "Centro",
  municipio: "Mafra",
  codigo_municipio: "4209102",
  uf: "SC",
  cep: "89300000",
  ambiente: "homologacao",
  provedor: "fake",
  certificado_path: "/tmp/fake.pfx",
};

const TEXTOS = new Proxy({} as ComponentProps<typeof EmitirNota>["textos"], {
  get: (_alvo, prop) => String(prop),
});

const EXTRAS_COMPLETOS: ExtrasDoFormulario = {
  modalidade: "0",
  transportadorNome: "Transportadora X",
  transportadorDocumento: "12345678000199",
  volumesQuantidade: "2",
  volumesEspecie: "CAIXAS",
  pesoLiquido: "1.5",
  pesoBruto: "2.5",
  formaPagamento: "17",
  descricaoPagamento: "PIX",
  parcelas: "1",
  primeiroVencimento: "2026-12-30",
  diasEntre: "15",
  informacoesComplementares: "Informações complementares teste",
  informacoesFisco: "Informações fisco teste",
  destinatarioNome: "Destinatário Teste",
  destinatarioDocumento: "11111111111",
  destinatarioIe: "ISENTO",
  entregaLogradouro: "Rua do Destinatário",
  entregaNumero: "123",
  entregaComplemento: "Casa",
  entregaBairro: "Centro",
  entregaMunicipio: "Mafra",
  entregaCodigoMunicipio: "4209102",
  entregaUf: "SC",
  entregaCep: "89300000",
};

const AVULSA_COMPLETA = {
  contato_id: "11111111-1111-4111-8111-111111111111",
  cliente_nome: "Maria da Silva",
  cliente_documento: "11111111111",
  frete_cents: "450",
  itens: [
    {
      descricao: "Pão francês",
      quantidade: "3",
      preco_cents: "10",
      desconto_pct: "5",
      ncm: "19059090",
      codigo: "PAO-1",
      unidade: "UN",
      product_id: "22222222-2222-4222-8222-222222222222",
    },
  ],
};

const PAYLOAD_COMPLETO: FiscalInvoiceDraftPayload = {
  cliente: {
    contato_id: AVULSA_COMPLETA.contato_id,
    nome: AVULSA_COMPLETA.cliente_nome,
    documento: AVULSA_COMPLETA.cliente_documento,
  },
  destinatario: {
    nome: EXTRAS_COMPLETOS.destinatarioNome,
    documento: EXTRAS_COMPLETOS.destinatarioDocumento,
    ie: EXTRAS_COMPLETOS.destinatarioIe,
  },
  entrega: {
    logradouro: EXTRAS_COMPLETOS.entregaLogradouro,
    numero: EXTRAS_COMPLETOS.entregaNumero,
    complemento: EXTRAS_COMPLETOS.entregaComplemento,
    bairro: EXTRAS_COMPLETOS.entregaBairro,
    municipio: EXTRAS_COMPLETOS.entregaMunicipio,
    codigo_municipio: EXTRAS_COMPLETOS.entregaCodigoMunicipio,
    uf: EXTRAS_COMPLETOS.entregaUf,
    cep: EXTRAS_COMPLETOS.entregaCep,
  },
  itens: AVULSA_COMPLETA.itens,
  extras: {
    frete_cents: AVULSA_COMPLETA.frete_cents,
    transporte: {
      modalidade: EXTRAS_COMPLETOS.modalidade,
      transportador_nome: EXTRAS_COMPLETOS.transportadorNome,
      transportador_documento: EXTRAS_COMPLETOS.transportadorDocumento,
      volumes_quantidade: EXTRAS_COMPLETOS.volumesQuantidade,
      volumes_especie: EXTRAS_COMPLETOS.volumesEspecie,
      peso_liquido: EXTRAS_COMPLETOS.pesoLiquido,
      peso_bruto: EXTRAS_COMPLETOS.pesoBruto,
    },
    pagamento: {
      forma_pagamento: EXTRAS_COMPLETOS.formaPagamento,
      descricao_pagamento: EXTRAS_COMPLETOS.descricaoPagamento,
      parcelas: EXTRAS_COMPLETOS.parcelas,
      primeiro_vencimento: EXTRAS_COMPLETOS.primeiroVencimento,
      dias_entre: EXTRAS_COMPLETOS.diasEntre,
    },
    dados_adicionais: {
      informacoes_complementares: EXTRAS_COMPLETOS.informacoesComplementares,
      informacoes_fisco: EXTRAS_COMPLETOS.informacoesFisco,
    },
  },
};

function rascunho(over: Partial<RascunhoFiscal> = {}): RascunhoFiscal {
  return {
    id: "rascunho-1",
    payload: PAYLOAD_COMPLETO,
    created_by: "u1",
    updated_by: "u1",
    version: 3,
    created_at: "2026-12-17T11:00:00.000Z",
    updated_at: "2026-12-17T11:30:00.000Z",
    ...over,
  };
}

const CONTATO = {
  id: "11111111-1111-4111-8111-111111111111",
  display_name: "Maria da Silva",
  cnpj: null,
  tipo_pessoa: "FISICA",
  source_metadata: { mercos: { documento: "420.409.069-91" } },
  logradouro: "Rua das Flores",
  numero_end: "123",
  bairro: "Centro",
  cidade: "Mafra",
  uf: "SC",
  cep: "89300-000",
};

let listaNoServidor: RascunhoFiscal[] = [];

function configurarGet() {
  get.mockImplementation(async (url: string) => {
    if (url === "/api/v1/fiscal-invoice-drafts") return { data: listaNoServidor };
    if (url.startsWith("/api/v1/products")) return { data: [] };
    if (url.startsWith("/api/v1/contacts/")) return { data: CONTATO };
    return { data: [] };
  });
}

function abrirAvulsa() {
  fireEvent.click(screen.getByText("NF-e de venda avulsa"));
}

async function prepararFormularioAvulso() {
  abrirAvulsa();
  await screen.findByText("Nenhum rascunho salvo.");
  fireEvent.click(screen.getByText("escolher"));
  await waitFor(() =>
    expect((screen.getByLabelText("CPF ou CNPJ") as HTMLInputElement).value).toBe("42040906991"),
  );
  fireEvent.click(screen.getByText("adicionar produto"));
  await screen.findByTestId("nfe-item");
  fireEvent.change(screen.getByLabelText("Preço unitário (R$)"), { target: { value: "10" } });
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  del.mockReset();
  push.mockReset();
  refresh.mockReset();
  for (const fn of Object.values(toast)) fn.mockReset();
  listaNoServidor = [];
  configurarGet();
});

afterEach(cleanup);

describe("rascunho de NF-e avulsa", () => {
  it("salva via POST sem validar nem emitir, mostra feedback com horário e depois atualiza via PATCH", async () => {
    post.mockImplementation(async (url: string, body: { payload: FiscalInvoiceDraftPayload }) => {
      if (url === "/api/v1/fiscal-invoice-drafts") {
        return { data: rascunho({ id: "rascunho-novo", version: 1, payload: body.payload }) };
      }
      return { data: {} };
    });
    patch.mockImplementation(async (url: string, body: { payload: FiscalInvoiceDraftPayload }) => {
      if (url === "/api/v1/fiscal-invoice-drafts/rascunho-novo") {
        return { data: rascunho({ id: "rascunho-novo", version: 2, payload: body.payload }) };
      }
      return { data: {} };
    });

    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    await prepararFormularioAvulso();

    fireEvent.click(screen.getByTestId("rascunho-salvar"));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/api/v1/fiscal-invoice-drafts", {
        payload: expect.any(Object),
      }),
    );
    // Salvar NUNCA chama a emissão nem a pré-validação.
    const rotasDeNota = [...post.mock.calls, ...patch.mock.calls]
      .map(([url]) => String(url))
      .filter((url) => url === "/api/v1/invoices" || url === "/api/v1/invoices/validar");
    expect(rotasDeNota).toEqual([]);
    expect(post.mock.calls.some(([url]) => String(url) === "/api/v1/invoices")).toBe(false);

    const payload = (post.mock.calls[0] as [string, { payload: FiscalInvoiceDraftPayload }])[1]
      .payload;
    expect(payload.cliente).toMatchObject({
      contato_id: "11111111-1111-4111-8111-111111111111",
      nome: "Maria da Silva",
      documento: "42040906991",
    });
    expect(payload.itens?.[0]).toMatchObject({
      descricao: "Pão francês",
      quantidade: "1",
      preco_cents: "10",
      ncm: "19059090",
      codigo: "PAO-1",
      unidade: "UN",
    });
    expect(payload.destinatario?.nome).toBe("Maria da Silva");
    expect(payload.entrega?.logradouro).toBe("Rua das Flores");
    expect(payload.extras?.frete_cents).toBe("0");
    // O total é derivado na tela; o payload persistido continua sem campo de total.
    expect(JSON.stringify(payload)).not.toMatch(/total/i);
    expect(Object.keys(payload).sort()).toEqual([
      "cliente",
      "destinatario",
      "entrega",
      "extras",
      "itens",
    ]);

    const feedback = await screen.findByTestId("rascunho-feedback");
    expect(feedback).toHaveTextContent("Rascunho salvo");
    expect(feedback.textContent).toMatch(/\d{2}:\d{2}/);
    expect(await screen.findByTestId("rascunho-item-rascunho-novo")).toHaveTextContent(
      "Maria da Silva",
    );

    fireEvent.click(screen.getByTestId("rascunho-salvar"));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/api/v1/fiscal-invoice-drafts/rascunho-novo", {
        version: 1,
        payload: expect.any(Object),
      }),
    );
    expect(
      post.mock.calls.filter(([url]) => String(url) === "/api/v1/fiscal-invoice-drafts"),
    ).toHaveLength(1);
    expect(del).not.toHaveBeenCalled();
  });

  it("valida com o schema real antes de salvar: quantidade 0 não vira POST e preço decimal é aceito", async () => {
    post.mockImplementation(async (url: string, body: { payload: FiscalInvoiceDraftPayload }) => {
      if (url === "/api/v1/fiscal-invoice-drafts") {
        return { data: rascunho({ id: "rascunho-decimal", version: 1, payload: body.payload }) };
      }
      return { data: {} };
    });

    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    await prepararFormularioAvulso();

    fireEvent.change(screen.getByLabelText("Qtd."), { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("rascunho-salvar"));

    const feedback = await screen.findByTestId("rascunho-feedback");
    expect(feedback).toHaveTextContent("Rascunho não salvo");
    expect(feedback).toHaveTextContent("Informe um número inteiro entre 1 e 999999");
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByTestId("rascunho-salvar")).not.toBeDisabled();

    fireEvent.change(screen.getByLabelText("Qtd."), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Preço unitário (R$)"), { target: { value: "10.5" } });
    fireEvent.click(screen.getByTestId("rascunho-salvar"));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const payload = (post.mock.calls[0] as [string, { payload: FiscalInvoiceDraftPayload }])[1]
      .payload;
    expect(payload.itens?.[0]?.preco_cents).toBe("10.5");
    expect(fiscalInvoiceDraftPayloadSchema.safeParse(payload).success).toBe(true);
  });

  it("carrega a lista ao abrir a aba avulsa, mostra 'Sem cliente' e Retomar restaura modo, cliente, itens e extras", async () => {
    listaNoServidor = [
      rascunho({ id: "rascunho-1", version: 3 }),
      rascunho({
        id: "rascunho-sem-cliente",
        version: 1,
        payload: {
          cliente: { contato_id: "", nome: "", documento: "" },
          itens: [],
        },
      }),
    ];
    patch.mockImplementation(async (url: string, body: { payload: FiscalInvoiceDraftPayload }) => {
      if (url === "/api/v1/fiscal-invoice-drafts/rascunho-1") {
        return { data: rascunho({ id: "rascunho-1", version: 4, payload: body.payload }) };
      }
      return { data: {} };
    });

    render(
      <EmitirNota
        faturados={[{ id: "pedido-1", numero: 10 } as never]}
        configInicial={CONFIG}
        textos={TEXTOS}
      />,
    );
    abrirAvulsa();

    const item1 = await screen.findByTestId("rascunho-item-rascunho-1");
    expect(within(item1).getByText("Maria da Silva")).toBeVisible();
    expect(within(item1).getByText(/Atualizado em/)).toBeVisible();
    expect(screen.getByTestId("rascunho-item-rascunho-sem-cliente")).toHaveTextContent(
      "Sem cliente",
    );
    expect(get).toHaveBeenCalledWith("/api/v1/fiscal-invoice-drafts");

    fireEvent.click(screen.getByTestId("rascunho-retomar-rascunho-1"));

    // Modo avulsa restaurado e campos visíveis do formulário preenchidos.
    expect(screen.getByTestId("nfe-cliente")).toBeVisible();
    expect((screen.getByLabelText("Cliente") as HTMLInputElement).value).toBe("Maria da Silva");
    expect(screen.getByTestId("mock-contato-id")).toHaveTextContent(
      "11111111-1111-4111-8111-111111111111",
    );
    expect((screen.getByLabelText("CPF ou CNPJ") as HTMLInputElement).value).toBe("11111111111");
    expect((screen.getByLabelText("Frete (centavos)") as HTMLInputElement).value).toBe("450");

    const item = screen.getByTestId("nfe-item");
    expect(item).toHaveTextContent("Pão francês");
    expect(item).toHaveTextContent("PAO-1");
    expect(within(item).getByTestId("nfe-item-ncm")).toHaveTextContent("19059090");
    expect((screen.getByLabelText("Qtd.") as HTMLInputElement).value).toBe("3");
    expect((screen.getByLabelText("Preço unitário (R$)") as HTMLInputElement).value).toBe("10");
    expect((screen.getByLabelText("Desconto (%)") as HTMLInputElement).value).toBe("5");

    // R5 — o total aparece já no Retomar, sem clicar em Salvar: 3 × R$10,00
    // com 5% = R$28,50; desconto informativo R$1,50; frete R$4,50;
    // Total da nota R$33,00 (mesma conta de emitir-nota.ts).
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 28,50");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 28,50");
    const resumo = screen.getByTestId("nfe-resumo-venda");
    expect(within(resumo).getByText("Descontos nos itens").parentElement).toHaveTextContent(
      "R$ 1,50",
    );
    expect(within(resumo).getByText("Frete").parentElement).toHaveTextContent("R$ 4,50");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 33,00");
    expect(screen.queryByText(/NaN|Imposto/i)).toBeNull();

    // Salvar depois de retomar usa PATCH com a versão do rascunho aberto.
    fireEvent.click(screen.getByTestId("rascunho-salvar"));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/api/v1/fiscal-invoice-drafts/rascunho-1", {
        version: 3,
        payload: expect.any(Object),
      }),
    );

    // Troca para a aba de pedido só para conferir que os extras compartilhados
    // (destinatário, entrega, transporte, cobrança, dados adicionais) voltaram.
    fireEvent.click(screen.getByText("NF-e de pedido"));
    expect((screen.getByLabelText("Nome / razão social") as HTMLInputElement).value).toBe(
      "Destinatário Teste",
    );
    expect((screen.getByLabelText("Logradouro") as HTMLInputElement).value).toBe(
      "Rua do Destinatário",
    );
    expect((screen.getByLabelText("Modalidade do frete") as HTMLSelectElement).value).toBe("0");
    expect(
      (screen.getByLabelText("Transportador — nome ou razão social") as HTMLInputElement).value,
    ).toBe("Transportadora X");
    expect((screen.getByLabelText("Forma de pagamento") as HTMLSelectElement).value).toBe("17");
    expect((screen.getByLabelText("Informações complementares") as HTMLTextAreaElement).value).toBe(
      "Informações complementares teste",
    );
  });

  it("Descartar exige confirmação (cancelar não apaga) e só chama DELETE no confirmar", async () => {
    listaNoServidor = [rascunho({ id: "rascunho-apagar" })];
    del.mockResolvedValue({ data: {} });

    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    abrirAvulsa();
    await screen.findByTestId("rascunho-item-rascunho-apagar");

    fireEvent.click(screen.getByTestId("rascunho-descartar-rascunho-apagar"));
    expect(await screen.findByText("Descartar rascunho?")).toBeVisible();
    expect(del).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByText("Descartar rascunho?")).toBeNull());
    expect(screen.getByTestId("rascunho-item-rascunho-apagar")).toBeVisible();
    expect(del).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("rascunho-descartar-rascunho-apagar"));
    const confirmar = await screen.findByTestId("rascunho-confirmar-descarte");
    fireEvent.click(confirmar);

    await waitFor(() =>
      expect(del).toHaveBeenCalledWith("/api/v1/fiscal-invoice-drafts/rascunho-apagar"),
    );
    await waitFor(() => expect(screen.queryByTestId("rascunho-item-rascunho-apagar")).toBeNull());
    expect(screen.getByText("Nenhum rascunho salvo.")).toBeVisible();
    expect(toast.success).toHaveBeenCalledWith("Rascunho descartado.");
    // Formulário vazio: o resumo continua visível em R$0,00, sem NaN.
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 0,00");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 0,00");
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it("rascunho vazio mostra R$ 0,00; só frete aparece no resumo e nunca no Total dos produtos", async () => {
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    abrirAvulsa();
    await screen.findByText("Nenhum rascunho salvo.");

    expect(screen.getByTestId("nfe-resumo-venda")).toBeVisible();
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 0,00");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 0,00");
    expect(within(screen.getByTestId("nfe-resumo-venda")).queryByText("Frete")).toBeNull();
    expect(
      within(screen.getByTestId("nfe-resumo-venda")).queryByText("Descontos nos itens"),
    ).toBeNull();
    expect(screen.getByTestId("nfe-emitir")).toBeDisabled();
    expect(screen.queryByText(/NaN/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Frete (centavos)"), { target: { value: "450" } });
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 0,00");
    expect(
      within(screen.getByTestId("nfe-resumo-venda")).getByText("Frete").parentElement,
    ).toHaveTextContent("R$ 4,50");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 4,50");
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it("409 ao salvar avisa que o rascunho mudou em outro lugar, atualiza a lista e oferece retomar de novo", async () => {
    listaNoServidor = [rascunho({ id: "rascunho-1", version: 3 })];
    patch.mockRejectedValueOnce(
      new ApiError(409, "state_conflict", undefined, "req-409", "Conflito de versão"),
    );

    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    abrirAvulsa();
    await screen.findByTestId("rascunho-item-rascunho-1");
    fireEvent.click(screen.getByTestId("rascunho-retomar-rascunho-1"));

    // Outra aba salvou uma versão nova enquanto a nossa ficou em 3.
    listaNoServidor = [
      rascunho({
        id: "rascunho-1",
        version: 4,
        payload: {
          ...PAYLOAD_COMPLETO,
          cliente: { ...PAYLOAD_COMPLETO.cliente, nome: "Maria Atualizada" },
        },
      }),
    ];
    fireEvent.click(screen.getByTestId("rascunho-salvar"));

    const feedback = await screen.findByTestId("rascunho-feedback");
    expect(feedback).toHaveTextContent("Este rascunho foi alterado em outro lugar");
    expect(feedback.textContent).not.toContain("Rascunho salvo");
    expect(patch).toHaveBeenCalledWith("/api/v1/fiscal-invoice-drafts/rascunho-1", {
      version: 3,
      payload: expect.any(Object),
    });
    // Lista recarregada mostra a versão mais nova; a pessoa retoma de novo.
    await waitFor(() =>
      expect(screen.getByTestId("rascunho-item-rascunho-1")).toHaveTextContent("Maria Atualizada"),
    );
    expect(
      get.mock.calls.filter(([url]) => String(url) === "/api/v1/fiscal-invoice-drafts").length,
    ).toBeGreaterThanOrEqual(2);

    patch.mockResolvedValueOnce({
      data: rascunho({ id: "rascunho-1", version: 5 }),
    });
    fireEvent.click(screen.getByTestId("rascunho-retomar-rascunho-1"));
    fireEvent.click(screen.getByTestId("rascunho-salvar"));
    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith("/api/v1/fiscal-invoice-drafts/rascunho-1", {
        version: 4,
        payload: expect.any(Object),
      }),
    );
    expect(await screen.findByTestId("rascunho-feedback")).toHaveTextContent("Rascunho salvo");
  });

  it("emissão bem-sucedida descarta o rascunho aberto via DELETE", async () => {
    listaNoServidor = [rascunho({ id: "rascunho-1", version: 3 })];
    del.mockResolvedValue({ data: {} });
    post.mockImplementation(async (url: string) => {
      if (url === "/api/v1/invoices/validar") return { data: { ok: true, pendencias: [] } };
      if (url === "/api/v1/invoices") return { data: {} };
      return { data: {} };
    });

    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    abrirAvulsa();
    await screen.findByTestId("rascunho-item-rascunho-1");
    fireEvent.click(screen.getByTestId("rascunho-retomar-rascunho-1"));
    expect(screen.getByTestId("nfe-emitir")).toBeEnabled();

    fireEvent.click(screen.getByTestId("nfe-emitir"));

    await waitFor(() =>
      expect(del).toHaveBeenCalledWith("/api/v1/fiscal-invoice-drafts/rascunho-1"),
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith("/app/notas?aba=notas"));
    expect(toast.success).toHaveBeenCalledWith("Venda avulsa enfileirada para emissão");
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("falha no DELETE do rascunho não bloqueia a emissão e avisa discretamente", async () => {
    listaNoServidor = [rascunho({ id: "rascunho-1", version: 3 })];
    del.mockRejectedValue(new Error("falhou"));
    post.mockImplementation(async (url: string) => {
      if (url === "/api/v1/invoices/validar") return { data: { ok: true, pendencias: [] } };
      if (url === "/api/v1/invoices") return { data: {} };
      return { data: {} };
    });

    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    abrirAvulsa();
    await screen.findByTestId("rascunho-item-rascunho-1");
    fireEvent.click(screen.getByTestId("rascunho-retomar-rascunho-1"));
    fireEvent.click(screen.getByTestId("nfe-emitir"));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/app/notas?aba=notas"));
    expect(del).toHaveBeenCalledWith("/api/v1/fiscal-invoice-drafts/rascunho-1");
    expect(toast.success).toHaveBeenCalledWith("Venda avulsa enfileirada para emissão");
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining("não foi possível descartar o rascunho"),
    );
  });
});

describe("payload do rascunho avulsa", () => {
  it("round-trip preserva todos os extras, itens e o contato", () => {
    const payload = montarPayloadDoRascunho(AVULSA_COMPLETA, EXTRAS_COMPLETOS);
    expect(fiscalInvoiceDraftPayloadSchema.safeParse(payload).success).toBe(true);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({ itens: [{ quantidade: "0" }] }).success,
    ).toBe(false);
    const aplicado = aplicarPayloadDoRascunho(JSON.parse(JSON.stringify(payload)));
    expect(aplicado.modo).toBe("avulsa");
    expect(aplicado.avulsa).toEqual(AVULSA_COMPLETA);
    expect(aplicado.extras).toEqual(EXTRAS_COMPLETOS);
    // O rascunho não guarda total (nenhum campo novo); o total derivado é o
    // mesmo antes de salvar e depois de retomar o payload serializado.
    expect(JSON.stringify(payload)).not.toMatch(/total/i);
    expect(calcularTotaisDaAvulsa(AVULSA_COMPLETA.itens, AVULSA_COMPLETA.frete_cents)).toEqual({
      totalProdutosCents: 2850,
      descontosCents: 150,
      freteCents: 450,
      totalNotaCents: 3300,
    });
    expect(calcularTotaisDaAvulsa(aplicado.avulsa.itens, aplicado.avulsa.frete_cents)).toEqual(
      calcularTotaisDaAvulsa(AVULSA_COMPLETA.itens, AVULSA_COMPLETA.frete_cents),
    );
    expect(clienteDoRascunho(payload)).toBe("Maria da Silva");
    expect(
      clienteDoRascunho({
        cliente: { nome: "" },
        extras: {},
      }),
    ).toBe("");
  });
});
