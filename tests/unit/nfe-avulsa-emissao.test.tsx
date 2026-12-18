/**
 * O POST DA AVULSA LEVA O PAYLOAD INTEIRO — E PASSA PELO /validar.
 *
 * Antes, `emitirAvulsa` mandava só `{extras:{avulsa}}`: complementares, fisco,
 * cobrança, transporte, destinatário e entrega digitados eram descartados sem
 * aviso, e a pré-validação que existe para pedido não rodava para balcão.
 * Aqui o operador escolhe um contato com CPF só no metadado, digita um texto e
 * emite: o que chega ao `/validar` e ao POST é o mesmo payload cheio.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
const { get, post, push, refresh } = mocks;

vi.mock("@/lib/api/client", () => ({ apiClient: { get: mocks.get, post: mocks.post } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => async () => true,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));
vi.mock("@/app/app/pedidos/novo/_cliente", () => ({
  CustomerSelector: ({ aoEscolher }: { aoEscolher: (id: string, nome: string) => void }) => (
    <>
      <button onClick={() => aoEscolher(ID, "Maria da Silva")}>escolher</button>
      <button onClick={() => aoEscolher(ID, "A".repeat(121))}>escolher-longo</button>
    </>
  ),
}));
vi.mock("@/app/app/pedidos/novo/_produtos", () => ({
  ProductSearch: ({ aoAdicionar }: { aoAdicionar: (p: unknown, q: number) => void }) => (
    <>
      <button
        type="button"
        onClick={() =>
          aoAdicionar(
            {
              id: "22222222-2222-4222-8222-222222222222",
              nome: "Pão",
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
      <button
        type="button"
        onClick={() =>
          aoAdicionar(
            {
              id: "33333333-3333-4333-8333-333333333333",
              nome: "Café torrado",
              codigo: "CAFE-1",
              unidade: "UN",
              ncm: "09012100",
              preco_cents: 3000,
            },
            1,
          )
        }
      >
        adicionar café
      </button>
      <button
        type="button"
        onClick={() =>
          aoAdicionar(
            {
              id: "44444444-4444-4444-8444-444444444444",
              nome: "Arroz tipo 1",
              codigo: "ARROZ-1",
              unidade: "UN",
              ncm: "10063021",
              preco_cents: 1250,
            },
            1,
          )
        }
      >
        adicionar arroz
      </button>
    </>
  ),
}));

import { EmitirNota } from "@/app/app/notas/_components/EmitirNota";
import {
  calcularTotaisDaAvulsa,
  subtotalDoItemDaAvulsa,
} from "@/app/app/notas/_components/total-avulsa";
import { centavosDeBr, comoMoeda } from "@/lib/format/moeda";
import type { ConfigFiscalSalva } from "@/lib/schemas/fiscal";
import { subtotalDoItem } from "@/lib/schemas/pedidos";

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

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  push.mockReset();
  refresh.mockReset();
  get.mockResolvedValue({
    data: {
      id: ID,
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
    },
  });
  post.mockResolvedValue({ data: { ok: true, pendencias: [] } });
});

afterEach(() => cleanup());

function abrirAvulsa() {
  fireEvent.click(screen.getByText("NF-e de venda avulsa"));
}

function campo(rotulo: string, indice = 0): HTMLInputElement {
  return screen.getAllByLabelText(rotulo)[indice] as HTMLInputElement;
}

function resumoDaVenda(): HTMLElement {
  return screen.getByTestId("nfe-resumo-venda");
}

function linhaDoResumo(rotulo: string): HTMLElement {
  return within(resumoDaVenda()).getByText(rotulo).parentElement as HTMLElement;
}

function adicionarTresItensDaFixture() {
  // Pão: 2 × R$10,00 = R$20,00 · Café: 1 × R$30,00 −10% = R$27,00 ·
  // Arroz: 3 × R$12,50 −5% = R$37,50 − R$1,875 → R$35,63 (arredonda centavo).
  fireEvent.click(screen.getByText("adicionar produto"));
  fireEvent.click(screen.getByText("adicionar café"));
  fireEvent.click(screen.getByText("adicionar arroz"));
  fireEvent.change(campo("Qtd.", 0), { target: { value: "2" } });
  fireEvent.change(campo("Preço unitário (R$)", 0), { target: { value: "10" } });
  fireEvent.change(campo("Preço unitário (R$)", 1), { target: { value: "30" } });
  fireEvent.change(campo("Desconto (%)", 1), { target: { value: "10" } });
  fireEvent.change(campo("Qtd.", 2), { target: { value: "3" } });
  fireEvent.change(campo("Preço unitário (R$)", 2), { target: { value: "12.50" } });
  fireEvent.change(campo("Desconto (%)", 2), { target: { value: "5" } });
  fireEvent.change(screen.getByLabelText("Frete (centavos)"), { target: { value: "450" } });
}

describe("emissão da NF-e avulsa", () => {
  it("preenche o CPF do cadastro e envia destinatário/entrega/digitados no mesmo payload do /validar", async () => {
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);

    fireEvent.click(screen.getByText("NF-e de venda avulsa"));
    fireEvent.click(screen.getByText("escolher"));
    await waitFor(() =>
      expect((screen.getByLabelText("CPF ou CNPJ") as HTMLInputElement).value).toBe("42040906991"),
    );

    fireEvent.click(screen.getByText("adicionar produto"));
    await screen.findByTestId("nfe-item");
    // Catálogo NÃO preenche preço: a linha avisa e a emissão fica bloqueada.
    expect(screen.getByTestId("nfe-item-sem-preco")).toBeVisible();
    expect(screen.getByTestId("nfe-emitir")).toBeDisabled();
    expect(screen.queryByTestId("nfe-formulario-pronto")).toBeNull();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Preço unitário (R$)"), { target: { value: "10" } });
    expect(screen.queryByTestId("nfe-item-sem-preco")).toBeNull();
    expect(screen.getByTestId("nfe-formulario-pronto")).toBeVisible();
    // O que o operador digita no campo visível vence o que veio do cadastro.
    fireEvent.change(screen.getByLabelText("CPF ou CNPJ"), {
      target: { value: "11111111111" },
    });

    expect(screen.getByTestId("nfe-emitir")).toBeEnabled();
    fireEvent.click(screen.getByTestId("nfe-emitir"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));

    const [rotaValidar, corpoValidar] = post.mock.calls[0] as [
      string,
      { extras: Record<string, unknown> },
    ];
    const [rotaEmissao, corpoEmissao] = post.mock.calls[1] as [
      string,
      { extras: Record<string, unknown> },
    ];
    expect(rotaValidar).toBe("/api/v1/invoices/validar");
    expect(rotaEmissao).toBe("/api/v1/invoices");
    expect(corpoValidar.extras).toEqual(corpoEmissao.extras);

    const extras = corpoEmissao.extras;
    expect(extras.avulsa).toMatchObject({ cliente_documento: "11111111111" });
    expect(extras.destinatario).toMatchObject({ documento: "11111111111" });
    expect(extras.entrega).toMatchObject({ logradouro: "Rua das Flores", uf: "SC" });
  });

  it("nome de 121 caracteres não bloqueia: vai inteiro ao /validar e ao POST", async () => {
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);

    fireEvent.click(screen.getByText("NF-e de venda avulsa"));
    fireEvent.click(screen.getByText("escolher-longo"));
    await waitFor(() => expect(screen.getByTestId("aviso-nome-60")).toBeVisible());

    fireEvent.click(screen.getByText("adicionar produto"));
    await screen.findByTestId("nfe-item");
    fireEvent.change(screen.getByLabelText("Preço unitário (R$)"), { target: { value: "10" } });
    expect(screen.getByTestId("nfe-formulario-pronto")).toBeVisible();

    fireEvent.click(screen.getByTestId("nfe-emitir"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));

    const [rotaValidar, corpoValidar] = post.mock.calls[0] as [
      string,
      { extras: { avulsa: { cliente_nome: string } } },
    ];
    const [rotaEmissao, corpoEmissao] = post.mock.calls[1] as [
      string,
      { extras: { avulsa: { cliente_nome: string } } },
    ];
    expect(rotaValidar).toBe("/api/v1/invoices/validar");
    expect(rotaEmissao).toBe("/api/v1/invoices");
    expect(corpoValidar.extras.avulsa.cliente_nome).toHaveLength(121);
    expect(corpoEmissao.extras.avulsa.cliente_nome).toHaveLength(121);
  });

  it("a faixa não repete a mensagem padrão do Zod em inglês", async () => {
    const { mensagemDaChecagemFiscal } = await import("@/app/app/notas/_components/EmitirNota");
    expect(
      mensagemDaChecagemFiscal({
        message: "Too big: expected string to have <=60 characters",
      }),
    ).toBe("Dados adicionais inválidos. Confira os campos destacados.");
    expect(mensagemDaChecagemFiscal({ message: "NCM tem 8 dígitos" })).toBe("NCM tem 8 dígitos");
  });

  it("mostra as pendências devolvidas pelo /validar e não enfileira a nota", async () => {
    post.mockResolvedValueOnce({
      data: {
        ok: false,
        pendencias: [
          { campo: "cliente", mensagem: "Cliente: ajuste logradouro", onde: "/app/contacts/x" },
        ],
      },
    });
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    fireEvent.click(screen.getByText("NF-e de venda avulsa"));
    fireEvent.click(screen.getByText("escolher"));
    await waitFor(() =>
      expect((screen.getByLabelText("CPF ou CNPJ") as HTMLInputElement).value).toBe("42040906991"),
    );
    fireEvent.click(screen.getByText("adicionar produto"));
    await screen.findByTestId("nfe-item");
    // Catálogo NÃO preenche preço: a linha avisa e a emissão fica bloqueada.
    expect(screen.getByTestId("nfe-item-sem-preco")).toBeVisible();
    expect(screen.getByTestId("nfe-emitir")).toBeDisabled();
    expect(screen.queryByTestId("nfe-formulario-pronto")).toBeNull();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Preço unitário (R$)"), { target: { value: "10" } });
    expect(screen.queryByTestId("nfe-item-sem-preco")).toBeNull();
    expect(screen.getByTestId("nfe-formulario-pronto")).toBeVisible();

    expect(screen.getByTestId("nfe-emitir")).toBeEnabled();
    fireEvent.click(screen.getByTestId("nfe-emitir"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]?.[0]).toBe("/api/v1/invoices/validar");
    expect(await screen.findByText(/Cliente: ajuste logradouro/)).toBeTruthy();
  });

  it("soma ao vivo: subtotal em cada item, Total dos produtos, desconto informativo, frete e Total da nota sem chamar API", async () => {
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    abrirAvulsa();
    await screen.findByText("Nenhum rascunho salvo.");
    const getsAntes = get.mock.calls.length;

    // Item 1: 2 × R$10,00 = R$20,00.
    fireEvent.click(screen.getByText("adicionar produto"));
    fireEvent.change(campo("Qtd.", 0), { target: { value: "2" } });
    fireEvent.change(campo("Preço unitário (R$)", 0), { target: { value: "10" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 20,00");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 20,00");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 20,00");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveAttribute("aria-live", "polite");
    expect(within(resumoDaVenda()).getByText("Resumo da venda")).toBeVisible();
    expect(within(resumoDaVenda()).queryByText("Descontos nos itens")).toBeNull();
    expect(within(resumoDaVenda()).queryByText("Frete")).toBeNull();
    expect(screen.queryByText(/imposto/i)).toBeNull();

    // Item 2: 1 × R$30,00 com 10% = R$27,00 → total R$47,00.
    fireEvent.click(screen.getByText("adicionar café"));
    fireEvent.change(campo("Preço unitário (R$)", 1), { target: { value: "30" } });
    fireEvent.change(campo("Desconto (%)", 1), { target: { value: "10" } });
    expect(screen.getAllByTestId("nfe-item-subtotal")[1]).toHaveTextContent("Subtotal: R$ 27,00");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 47,00");
    expect(linhaDoResumo("Descontos nos itens")).toHaveTextContent("R$ 3,00");

    // Item 3: 3 × R$12,50 com 5% = R$35,63 → total R$82,63 e descontos R$4,87.
    fireEvent.click(screen.getByText("adicionar arroz"));
    fireEvent.change(campo("Qtd.", 2), { target: { value: "3" } });
    fireEvent.change(campo("Preço unitário (R$)", 2), { target: { value: "12.50" } });
    fireEvent.change(campo("Desconto (%)", 2), { target: { value: "5" } });
    expect(screen.getAllByTestId("nfe-item-subtotal").map((el) => el.textContent)).toEqual([
      "Subtotal: R$ 20,00",
      "Subtotal: R$ 27,00",
      "Subtotal: R$ 35,63",
    ]);
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 82,63");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 82,63");
    expect(linhaDoResumo("Descontos nos itens")).toHaveTextContent("R$ 4,87");
    expect(
      within(resumoDaVenda()).getByText(
        "Os descontos de cada item já estão aplicados no Total dos produtos.",
      ),
    ).toBeVisible();

    // Frete 450 centavos = R$4,50: entra no Total da nota, nunca no Total dos produtos.
    fireEvent.change(screen.getByLabelText("Frete (centavos)"), { target: { value: "450" } });
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 82,63");
    expect(linhaDoResumo("Frete")).toHaveTextContent("R$ 4,50");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 87,13");

    // Remover o Café (índice 1): volta a R$55,63 e desconto só do Arroz (R$1,87).
    fireEvent.click(screen.getAllByRole("button", { name: "Remover" })[1]!);
    expect(screen.getAllByTestId("nfe-item-subtotal")).toHaveLength(2);
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 55,63");
    expect(linhaDoResumo("Descontos nos itens")).toHaveTextContent("R$ 1,87");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 60,13");

    // Remover o Arroz: só o Pão (R$20,00); frete continua, desconto some.
    fireEvent.click(screen.getAllByRole("button", { name: "Remover" })[1]!);
    expect(screen.getAllByTestId("nfe-item-subtotal")).toHaveLength(1);
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 20,00");
    expect(within(resumoDaVenda()).queryByText("Descontos nos itens")).toBeNull();
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 24,50");

    // Editar quantidade (2 → 3): R$30,00 + frete = R$34,50.
    fireEvent.change(campo("Qtd.", 0), { target: { value: "3" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 30,00");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 30,00");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 34,50");

    // Editar desconto (50%): R$15,00, desconto informativo R$15,00, total R$19,50.
    fireEvent.change(campo("Desconto (%)", 0), { target: { value: "50" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 15,00");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 15,00");
    expect(linhaDoResumo("Descontos nos itens")).toHaveTextContent("R$ 15,00");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 19,50");

    // Frete zero some do resumo e não deixa resíduo.
    fireEvent.change(screen.getByLabelText("Frete (centavos)"), { target: { value: "0" } });
    expect(within(resumoDaVenda()).queryByText("Frete")).toBeNull();
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 15,00");

    // Tudo isso foi só estado local: nenhuma nova leitura, nenhum POST/PATCH.
    expect(get).toHaveBeenCalledTimes(getsAntes);
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByText(/NaN|undefined/)).toBeNull();
  });

  it("helper usa subtotalDoItem do servidor e nunca produz NaN/negativo em campos vazios ou inválidos", () => {
    // Arredondamento de cêntimo idêntico ao servidor (inclusive meio centavo).
    const arroz = { quantidade: "3", preco_cents: "12.50", desconto_pct: "5" };
    expect(subtotalDoItemDaAvulsa(arroz)).toBe(subtotalDoItem(3, 1250, 5));
    expect(subtotalDoItemDaAvulsa(arroz)).toBe(3563);
    expect(
      subtotalDoItemDaAvulsa({ quantidade: "2", preco_cents: "10.5", desconto_pct: "0" }),
    ).toBe(2100);
    expect(
      subtotalDoItemDaAvulsa({ quantidade: "1", preco_cents: "0.005", desconto_pct: "0" }),
    ).toBe(subtotalDoItem(1, 1, 0));
    // Quantidade é inteira truncada (2.9 → 2), como a emissão envia.
    expect(
      subtotalDoItemDaAvulsa({ quantidade: "2.9", preco_cents: "10", desconto_pct: "0" }),
    ).toBe(2000);
    expect(
      subtotalDoItemDaAvulsa({ quantidade: "1", preco_cents: "10", desconto_pct: "33.333" }),
    ).toBe(subtotalDoItem(1, 1000, 33.333));

    const vaziosOuInvalidos = [
      { quantidade: "", preco_cents: "", desconto_pct: "" },
      { quantidade: "abc", preco_cents: "abc", desconto_pct: "abc" },
      { quantidade: "0", preco_cents: "10", desconto_pct: "0" },
      { quantidade: "-3", preco_cents: "10", desconto_pct: "0" },
      { quantidade: "1", preco_cents: "-10", desconto_pct: "0" },
      { quantidade: "1e999", preco_cents: "Infinity", desconto_pct: "0" },
    ];
    for (const item of vaziosOuInvalidos) {
      const n = subtotalDoItemDaAvulsa(item);
      expect(Number.isFinite(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBe(0);
    }
    // Desconto fora de 0–100 é limitado só na exibição: 100% zera; negativo vira 0%.
    expect(
      subtotalDoItemDaAvulsa({ quantidade: "1", preco_cents: "10", desconto_pct: "250" }),
    ).toBe(0);
    expect(
      subtotalDoItemDaAvulsa({ quantidade: "1", preco_cents: "10", desconto_pct: "-50" }),
    ).toBe(1000);

    // Fixture de 3 itens + frete 450: total igual à fórmula de emitir-nota.ts.
    const itens = [
      { quantidade: "2", preco_cents: "10", desconto_pct: "0" },
      { quantidade: "1", preco_cents: "30", desconto_pct: "10" },
      arroz,
    ];
    const totalDoServidor =
      itens.reduce(
        (soma, i) =>
          soma +
          subtotalDoItem(
            Number(i.quantidade),
            Math.round(Number(i.preco_cents) * 100),
            Number(i.desconto_pct),
          ),
        0,
      ) + 450;
    const totais = calcularTotaisDaAvulsa(itens, "450");
    expect(totais).toEqual({
      totalProdutosCents: 8263,
      descontosCents: 487,
      freteCents: 450,
      totalNotaCents: 8713,
    });
    expect(totais.totalNotaCents).toBe(totalDoServidor);
    expect(comoMoeda(totais.totalProdutosCents, "BRL")).toBe("R$ 82,63");
    expect(comoMoeda(totais.totalNotaCents, "BRL")).toBe("R$ 87,13");

    // Sem itens e frete zero/inválido: zero, nunca NaN.
    expect(calcularTotaisDaAvulsa([], "450")).toEqual({
      totalProdutosCents: 0,
      descontosCents: 0,
      freteCents: 450,
      totalNotaCents: 450,
    });
    for (const frete of ["", "0", "abc", "-50", "1e999"]) {
      expect(calcularTotaisDaAvulsa([], frete)).toEqual({
        totalProdutosCents: 0,
        descontosCents: 0,
        freteCents: 0,
        totalNotaCents: 0,
      });
    }
  });

  it("campo vazio/inválido mostra R$ 0,00 sem NaN e mantém os bloqueios existentes", () => {
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    abrirAvulsa();
    fireEvent.click(screen.getByText("adicionar produto"));
    const item = screen.getByTestId("nfe-item");

    // Preço vazio: subtotal R$0,00, sem NaN, aviso e emissão bloqueada.
    expect(within(item).getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 0,00");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 0,00");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 0,00");
    expect(screen.getByTestId("nfe-item-sem-preco")).toBeVisible();
    expect(screen.getByTestId("nfe-emitir")).toBeDisabled();
    expect(screen.queryByText(/NaN|undefined|-R\$/)).toBeNull();

    // Preço negativo: limitado a zero na exibição, emissão continua bloqueada.
    fireEvent.change(campo("Preço unitário (R$)", 0), { target: { value: "-10" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 0,00");
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 0,00");
    expect(screen.getByTestId("nfe-emitir")).toBeDisabled();
    expect(within(resumoDaVenda()).queryByText(/-R\$|NaN/)).toBeNull();

    // Quantidade 0 ou negativa: R$0,00, sem NaN, emissão bloqueada.
    fireEvent.change(campo("Preço unitário (R$)", 0), { target: { value: "10" } });
    fireEvent.change(campo("Qtd.", 0), { target: { value: "0" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 0,00");
    expect(screen.getByTestId("nfe-emitir")).toBeDisabled();
    expect(within(resumoDaVenda()).queryByText(/NaN|-R\$/)).toBeNull();
    fireEvent.change(campo("Qtd.", 0), { target: { value: "-3" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 0,00");
    expect(screen.getByTestId("nfe-emitir")).toBeDisabled();

    // Preço decimal: 2 × R$10,50 = R$21,00; volta a ficar emitível.
    fireEvent.change(campo("Qtd.", 0), { target: { value: "2" } });
    fireEvent.change(campo("Preço unitário (R$)", 0), { target: { value: "10.5" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 21,00");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 21,00");
    expect(screen.queryByTestId("nfe-item-sem-preco")).toBeNull();
    expect(screen.getByTestId("nfe-formulario-pronto")).toBeVisible();
    expect(screen.getByTestId("nfe-emitir")).toBeEnabled();

    // Desconto acima de 100% zera o subtotal (não fica negativo nem NaN).
    fireEvent.change(campo("Desconto (%)", 0), { target: { value: "250" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 0,00");
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 0,00");
    expect(linhaDoResumo("Descontos nos itens")).toHaveTextContent("R$ 21,00");
    expect(within(resumoDaVenda()).queryByText(/NaN|-R\$/)).toBeNull();

    // Desconto negativo vira 0% na exibição e não desloca o desconto informativo.
    fireEvent.change(campo("Desconto (%)", 0), { target: { value: "-10" } });
    expect(screen.getByTestId("nfe-item-subtotal")).toHaveTextContent("Subtotal: R$ 21,00");
    expect(within(resumoDaVenda()).queryByText("Descontos nos itens")).toBeNull();

    // Preço zerado volta a bloquear a emissão.
    fireEvent.change(campo("Preço unitário (R$)", 0), { target: { value: "0" } });
    expect(screen.getByTestId("nfe-total-produtos")).toHaveTextContent("R$ 0,00");
    expect(screen.getByTestId("nfe-item-sem-preco")).toBeVisible();
    expect(screen.getByTestId("nfe-emitir")).toBeDisabled();
  });

  it("Total da nota exibido é igual ao totalCents da emissão e o payload de /validar e /invoices não ganha campo de total", async () => {
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    abrirAvulsa();
    await screen.findByText("Nenhum rascunho salvo.");
    fireEvent.click(screen.getByText("escolher"));
    await waitFor(() => expect(campo("CPF ou CNPJ").value).toBe("42040906991"));

    adicionarTresItensDaFixture();

    // Rótulo novo visível nos 3 itens; o antigo não aparece em lugar nenhum.
    expect(screen.getAllByText("Preço unitário (R$)")).toHaveLength(3);
    expect(screen.queryByLabelText("Preço (centavos)")).toBeNull();
    expect(document.body.textContent ?? "").not.toContain("Preço (centavos)");

    const subtotaisNaTela = screen
      .getAllByTestId("nfe-item-subtotal")
      .map((el) => centavosDeBr((el.textContent ?? "").replace(/^Subtotal:\s*/, "")));
    expect(subtotaisNaTela).toEqual([2000, 2700, 3563]);
    const totalProdutosNaTela = centavosDeBr(
      screen.getByTestId("nfe-total-produtos").textContent ?? "",
    );
    const totalNotaNaTela = centavosDeBr(screen.getByTestId("nfe-total-nota").textContent ?? "");
    expect(totalProdutosNaTela).toBe(8263);
    expect(totalNotaNaTela).toBe(8713);
    expect(screen.getByTestId("nfe-total-nota")).toHaveTextContent("R$ 87,13");

    fireEvent.click(screen.getByTestId("nfe-emitir"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));

    type ItemDoPayload = {
      product_id: string | null;
      codigo?: string;
      descricao: string;
      ncm?: string;
      unidade?: string;
      quantidade: number;
      preco_cents: number;
      desconto_pct: number;
    };
    type CorpoDaEmissao = {
      extras: {
        avulsa: {
          contato_id: string | null;
          cliente_nome: string;
          cliente_documento?: string;
          frete_cents: number;
          itens: ItemDoPayload[];
        };
      };
    };
    const [rotaValidar, corpoValidar] = post.mock.calls[0] as [string, CorpoDaEmissao];
    const [rotaEmissao, corpoEmissao] = post.mock.calls[1] as [string, CorpoDaEmissao];
    expect(rotaValidar).toBe("/api/v1/invoices/validar");
    expect(rotaEmissao).toBe("/api/v1/invoices");
    expect(corpoValidar.extras).toEqual(corpoEmissao.extras);

    const avulsa = corpoEmissao.extras.avulsa;
    // Mesmo payload de antes: nenhum campo de total viaja no rascunho/emissão.
    expect(JSON.stringify(corpoEmissao)).not.toMatch(/total/i);
    expect(Object.keys(JSON.parse(JSON.stringify(avulsa))).sort()).toEqual([
      "cliente_documento",
      "cliente_nome",
      "contato_id",
      "frete_cents",
      "itens",
    ]);
    // Preço digitado em reais → centavos (×100), desconto e frete preservados.
    expect(JSON.parse(JSON.stringify(avulsa.itens))).toEqual([
      {
        product_id: "22222222-2222-4222-8222-222222222222",
        codigo: "PAO-1",
        descricao: "Pão",
        ncm: "19059090",
        unidade: "UN",
        quantidade: 2,
        preco_cents: 1000,
        desconto_pct: 0,
      },
      {
        product_id: "33333333-3333-4333-8333-333333333333",
        codigo: "CAFE-1",
        descricao: "Café torrado",
        ncm: "09012100",
        unidade: "UN",
        quantidade: 1,
        preco_cents: 3000,
        desconto_pct: 10,
      },
      {
        product_id: "44444444-4444-4444-8444-444444444444",
        codigo: "ARROZ-1",
        descricao: "Arroz tipo 1",
        ncm: "10063021",
        unidade: "UN",
        quantidade: 3,
        preco_cents: 1250,
        desconto_pct: 5,
      },
    ]);

    // Paridade com a conta que o servidor faz em lib/fiscal/emitir-nota.ts:140-142.
    const itensDoPayload = avulsa.itens;
    const totalProdutosDoServidor = itensDoPayload.reduce(
      (soma, i) => soma + subtotalDoItem(i.quantidade, i.preco_cents, i.desconto_pct),
      0,
    );
    const totalDoServidor = totalProdutosDoServidor + avulsa.frete_cents;
    expect(totalProdutosDoServidor).toBe(totalProdutosNaTela);
    expect(totalDoServidor).toBe(totalNotaNaTela);
    expect(totalDoServidor).toBe(8713);
    expect(avulsa.frete_cents).toBe(450);
  });
});
