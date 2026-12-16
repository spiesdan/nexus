/**
 * CLIENTE COM CNPJ/CIDADE — estado selecionado no "Criar pedido" e lista do
 * "Trocar cliente" na ficha do pedido.
 *
 * O dono via só o nome depois de escolher o cliente; a lista de sugestões do
 * "Criar pedido" já mostrava CNPJ/cidade desde o #1269, mas ao selecionar o
 * campo ficava só com o nome, e o "Trocar cliente" da ficha mostrava apenas
 * display_name/name. Aqui se prende o aceite das duas superfícies:
 *  - sugestão e estado selecionado exibem CNPJ formatado (só CNPJ válido de
 *    14 dígitos, nunca CPF) e Cidade/UF quando existirem;
 *  - fallback limpo (sem "null", sem separador solto) quando falta dado;
 *  - cidade/UF lida da coluna ou de source_metadata.mercos quando a coluna
 *    está vazia (mesma regra da ficha);
 *  - o texto acessível (aria-label do botão / aria-describedby do campo) leva
 *    os mesmos dados;
 *  - clicar num candidato do "Trocar cliente" segue trocando o cliente.
 */
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PedidoComercial } from "@/lib/schemas/pedidos";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({ useConfirmar: () => vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));

const { get, patch } = vi.hoisted(() => ({
  get: vi.fn(async (_url: string) => ({ data: [] })),
  patch: vi.fn(async () => ({ data: {} })),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get,
    patch,
    post: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}));

import { CustomerSelector, type ContatoOpcao } from "@/app/app/pedidos/novo/_cliente";
import { DetalheDoPedido } from "@/app/app/pedidos/[id]/_detalhe";

afterEach(() => {
  cleanup();
  get.mockReset();
  get.mockResolvedValue({ data: [] } as never);
  patch.mockReset();
  patch.mockResolvedValue({ data: {} } as never);
});

const textos = {
  cliente: "Cliente",
  buscarCliente: "Buscar cliente…",
  clienteAvulso: "Cliente avulso",
};

const CNPJ = "11222333000181";
const CNPJ_FORMATADO = "11.222.333/0001-81";
// 14 dígitos, mas o DV não fecha — não é CNPJ válido e nunca pode ser exibido.
const CNPJ_DV_INVALIDO = "12345678000190";
const CNPJ_DV_INVALIDO_FORMATADO = "12.345.678/0001-90";

function contato(parcial: Partial<ContatoOpcao> & { id: string; display_name: string }): ContatoOpcao {
  return {
    fantasia: null,
    name: null,
    phone_number: null,
    email: null,
    ...parcial,
  };
}

function SeletorControlado({ contatos }: { contatos: ContatoOpcao[] }) {
  const [contatoId, setContatoId] = useState<string | null>(null);
  const [clienteNome, setClienteNome] = useState("");
  return (
    <CustomerSelector
      contatos={contatos}
      contatoId={contatoId}
      clienteNome={clienteNome}
      aoEscolher={(id, nome) => {
        setContatoId(id);
        setClienteNome(nome);
      }}
      textos={textos}
      mostrarResumo={false}
    />
  );
}

describe("seletor do Criar pedido — estado selecionado com CNPJ e cidade", () => {
  it("após escolher, o campo mantém o nome e mostra CNPJ formatado · Cidade/UF abaixo", () => {
    render(
      <SeletorControlado
        contatos={[
          contato({
            id: "c1",
            display_name: "Mercado São José",
            phone_number: "+5547999999999",
            cidade: "Canoinhas",
            uf: "sc",
            cnpj: CNPJ,
          }),
        ]}
      />,
    );

    const campo = screen.getByLabelText("Cliente") as HTMLInputElement;
    fireEvent.change(campo, { target: { value: "Mercado" } });
    fireEvent.click(screen.getByRole("button", { name: /Mercado São José/ }));

    expect(campo.value).toBe("Mercado São José");
    const resumo = document.querySelector("[data-cliente-selecionado]");
    expect(resumo).not.toBeNull();
    expect(resumo?.textContent).toBe(`CNPJ ${CNPJ_FORMATADO} · Canoinhas/SC`);
    expect(campo.getAttribute("aria-describedby")).toBe("cliente-selecionado-dados");
    expect(document.getElementById("cliente-selecionado-dados")).toBe(resumo);
  });

  it("fallback limpo: sem CNPJ válido (CPF/11 dígitos) mostra só cidade; sem nada não mostra linha", () => {
    render(
      <SeletorControlado
        contatos={[
          contato({
            id: "c-cpf",
            display_name: "Cliente CPF Cidade",
            cnpj: "42040906991",
            cidade: "Mafra",
            uf: "SC",
          }),
          contato({
            id: "c-vazio",
            display_name: "Cliente Sem Dados",
            cnpj: null,
            cidade: null,
            uf: null,
          }),
        ]}
      />,
    );

    const campo = screen.getByLabelText("Cliente");
    fireEvent.change(campo, { target: { value: "Cliente CPF" } });
    fireEvent.click(screen.getByRole("button", { name: /Cliente CPF Cidade/ }));
    let resumo = document.querySelector("[data-cliente-selecionado]");
    expect(resumo?.textContent).toBe("Mafra/SC");
    expect(resumo?.textContent).not.toContain("CNPJ");
    expect(resumo?.textContent).not.toContain("420");

    fireEvent.change(campo, { target: { value: "Cliente Sem" } });
    fireEvent.click(screen.getByRole("button", { name: /Cliente Sem Dados/ }));
    resumo = document.querySelector("[data-cliente-selecionado]");
    expect(resumo).toBeNull();
    expect(campo.getAttribute("aria-describedby")).toBeNull();
    // O campo segue com o nome escolhido.
    expect((campo as HTMLInputElement).value).toBe("Cliente Sem Dados");
  });

  it("CNPJ de 14 dígitos com DV inválido não aparece na sugestão nem no selecionado", () => {
    render(
      <SeletorControlado
        contatos={[
          contato({
            id: "c-dv-invalido",
            display_name: "Empresa DV Invalido",
            cnpj: CNPJ_DV_INVALIDO,
            tipo_pessoa: "J",
            cidade: "Curitiba",
            uf: "PR",
          }),
        ]}
      />,
    );

    const campo = screen.getByLabelText("Cliente");
    fireEvent.change(campo, { target: { value: "Empresa DV" } });
    const opcao = screen.getByRole("button", { name: /Empresa DV Invalido/ });
    // Sem a validação de DV este fixture apareceria como CNPJ 12.345.678/0001-90.
    expect(opcao).not.toHaveTextContent("CNPJ");
    expect(opcao).not.toHaveTextContent(CNPJ_DV_INVALIDO_FORMATADO);
    expect(opcao).not.toHaveTextContent(CNPJ_DV_INVALIDO);
    expect(opcao).toHaveTextContent("Curitiba/PR");

    fireEvent.click(opcao);
    const resumo = document.querySelector("[data-cliente-selecionado]");
    expect(resumo?.textContent).toBe("Curitiba/PR");
    expect(resumo?.textContent).not.toContain("CNPJ");
    expect(resumo?.textContent).not.toContain(CNPJ_DV_INVALIDO_FORMATADO);
  });

  it("cidade/UF vêm de source_metadata.mercos quando a coluna está vazia", () => {
    render(
      <SeletorControlado
        contatos={[
          contato({
            id: "c-meta",
            display_name: "Empresa Mercos Cidade",
            cnpj: null,
            tipo_pessoa: "J",
            source_metadata: { mercos: { documento: CNPJ, cidade: "Palmeira", uf: "pr" } },
          }),
        ]}
      />,
    );

    const campo = screen.getByLabelText("Cliente");
    fireEvent.change(campo, { target: { value: "Empresa Mercos" } });
    const opcao = screen.getByRole("button", { name: /Empresa Mercos Cidade/ });
    expect(opcao).toHaveTextContent(`CNPJ ${CNPJ_FORMATADO} · Palmeira/PR`);

    fireEvent.click(opcao);
    const resumo = document.querySelector("[data-cliente-selecionado]");
    expect(resumo?.textContent).toBe(`CNPJ ${CNPJ_FORMATADO} · Palmeira/PR`);
    expect(resumo?.textContent).not.toContain("null");
  });

  it("escolha vinda da busca remota continua mostrando CNPJ/cidade depois de a lista sumir", async () => {
    const remoto = contato({
      id: "c-remoto",
      display_name: "Empresa Remota",
      cnpj: CNPJ,
      cidade: "Joinville",
      uf: "SC",
    });
    get.mockImplementation(async (url: string) =>
      (String(url).includes("/api/v1/contacts?search=")
        ? { data: [remoto] }
        : { data: [] }) as never,
    );

    render(<SeletorControlado contatos={[]} />);
    const campo = screen.getByLabelText("Cliente");
    fireEvent.change(campo, { target: { value: "Empresa Remota" } });

    const opcao = await screen.findByRole("button", { name: /Empresa Remota/ });
    expect(opcao).toHaveTextContent(`CNPJ ${CNPJ_FORMATADO} · Joinville/SC`);
    fireEvent.click(opcao);

    await waitFor(() => expect(screen.queryByRole("list")).toBeNull());
    expect(document.querySelector("[data-cliente-selecionado]")?.textContent).toBe(
      `CNPJ ${CNPJ_FORMATADO} · Joinville/SC`,
    );
  });
});

describe("ficha do pedido — Trocar cliente mostra nome + CNPJ/cidade", () => {
  const PEDIDO = {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "22222222-2222-4222-8222-222222222222",
    numero: 7,
    contact_id: "33333333-3333-4333-8333-333333333333",
    cliente_nome: "Mercado Antigo",
    cliente_documento: null,
    created_by: null,
    vendedor_user_id: null,
    status: "aprovado",
    origem: "manual",
    moeda: "BRL",
    subtotal_cents: 10_000,
    desconto_cents: 0,
    desconto_pct: null,
    frete_cents: 0,
    total_cents: 10_000,
    condicao_pagamento: "30 dias",
    exige_nf: false,
    forma_pagamento: "agendado_30",
    price_table_id: null,
    observacoes: null,
    obs_interna: null,
    endereco_entrega: null,
    transportadora_nome: null,
    rastreamento: null,
    contato_no_cliente: null,
    modalidade_frete: "retirada",
    previsao_entrega: null,
    parcelas: [],
    created_at: "2026-12-01T12:00:00.000Z",
    updated_at: "2026-12-01T12:00:00.000Z",
  } as unknown as PedidoComercial;

  function renderizarFicha() {
    return render(
      <DetalheDoPedido
        pedido={PEDIDO}
        itens={[]}
        contato={null}
        nomeVendedor={null}
        nomeOrganizacao="BILL COMERCIO DE ESTOPAS"
        podeEditar
        podeExcluir={false}
        podeSincronizarMercos={false}
        custo={null}
      />,
    );
  }

  it("a lista mostra fantasia/nome na 1ª linha e CNPJ · telefone · Cidade/UF na 2ª, com aria-label", async () => {
    get.mockImplementation(async (url: string) =>
      (String(url).includes("/api/v1/contacts?")
        ? {
            data: [
              {
                id: "44444444-4444-4444-8444-444444444444",
                fantasia: "Loja do Zé",
                display_name: "JOSE DA SILVA LTDA",
                name: "JOSE DA SILVA LTDA",
                phone_number: "+5547999999999",
                cidade: "Canoinhas",
                uf: "SC",
                cnpj: CNPJ,
                tipo_pessoa: "J",
              },
            ],
          }
        : { data: [] }) as never,
    );

    renderizarFicha();
    fireEvent.click(screen.getByRole("button", { name: "Trocar cliente" }));
    fireEvent.change(screen.getByPlaceholderText(/Buscar cliente/), {
      target: { value: "Loja" },
    });

    const opcao = await screen.findByRole("button", { name: /Loja do Zé/ });
    expect(opcao.textContent?.trim()).toMatch(/^Loja do Zé/);
    expect(opcao).toHaveTextContent(
      `CNPJ ${CNPJ_FORMATADO} · +5547999999999 · Canoinhas/SC`,
    );
    const rotulo = opcao.getAttribute("aria-label") ?? "";
    expect(rotulo).toContain("Loja do Zé");
    expect(rotulo).toContain(`CNPJ ${CNPJ_FORMATADO}`);
    expect(rotulo).toContain("Canoinhas/SC");
    expect(
      get.mock.calls.some(([url]) => String(url).includes("search=Loja")),
    ).toBe(true);
  });

  it("não mostra CNPJ inválido/CPF nem 'null'; clicar no candidato troca o cliente", async () => {
    const cpf = {
      id: "55555555-5555-4555-8555-555555555555",
      fantasia: null,
      display_name: "Cliente CPF Sem Cnpj",
      name: "Cliente CPF Sem Cnpj",
      phone_number: null,
      cidade: null,
      uf: null,
      cnpj: "42040906991",
      tipo_pessoa: "F",
    };
    const dvInvalido = {
      id: "66666666-6666-4666-8666-666666666666",
      fantasia: null,
      display_name: "Empresa DV Invalido",
      name: "Empresa DV Invalido",
      phone_number: null,
      cidade: "Curitiba",
      uf: "PR",
      cnpj: CNPJ_DV_INVALIDO,
      tipo_pessoa: "J",
    };
    get.mockImplementation(async (url: string) =>
      (String(url).includes("/api/v1/contacts?")
        ? { data: [cpf, dvInvalido] }
        : { data: [] }) as never,
    );

    renderizarFicha();
    fireEvent.click(screen.getByRole("button", { name: "Trocar cliente" }));
    fireEvent.change(screen.getByPlaceholderText(/Buscar cliente/), {
      target: { value: "Cliente" },
    });

    const opcao = await screen.findByRole("button", { name: /Cliente CPF Sem Cnpj/ });
    expect(opcao).not.toHaveTextContent("CNPJ");
    expect(opcao).not.toHaveTextContent("420");
    expect(opcao).not.toHaveTextContent("null");
    expect(opcao.textContent?.trim()).not.toMatch(/[·—]$/);
    expect(opcao.getAttribute("aria-label")).toBe("Cliente CPF Sem Cnpj");

    const opcaoDv = screen.getByRole("button", { name: /Empresa DV Invalido/ });
    // Sem a validação de DV este candidato mostraria "CNPJ 12.345.678/0001-90".
    expect(opcaoDv).not.toHaveTextContent("CNPJ");
    expect(opcaoDv).not.toHaveTextContent(CNPJ_DV_INVALIDO_FORMATADO);
    expect(opcaoDv).not.toHaveTextContent(CNPJ_DV_INVALIDO);
    expect(opcaoDv).toHaveTextContent("Curitiba/PR");

    fireEvent.click(opcao);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(`/api/v1/commercial-orders/${PEDIDO.id}`, {
        contact_id: cpf.id,
      }),
    );
  });
});
