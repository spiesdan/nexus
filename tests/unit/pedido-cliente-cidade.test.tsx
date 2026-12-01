/**
 * A CIDADE NA BUSCA DE CLIENTE DO PEDIDO.
 *
 * Nome e telefone não distinguem duas lojas homônimas de cidades diferentes —
 * o vendedor escolhia no chute. A segunda linha mostra "telefone · Cidade/UF"
 * quando o cadastro tem, e nada de "null" quando não tem.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CustomerSelector, type ContatoOpcao } from "@/app/app/pedidos/novo/_cliente";

// A busca remota é reforço: a lista local responde primeiro. Aqui ela é
// neutralizada para o teste provar o que vem do cadastro, não o que a rede traz.
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async () => ({ data: [], meta: {} })),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const textos = {
  cliente: "Cliente",
  buscarCliente: "Buscar cliente…",
  clienteAvulso: "Cliente avulso",
};

function renderizar(contatos: ContatoOpcao[]) {
  return render(
    <CustomerSelector
      contatos={contatos}
      contatoId={null}
      clienteNome=""
      aoEscolher={() => {}}
      textos={textos}
    />,
  );
}

function contato(parcial: Partial<ContatoOpcao> & { id: string; display_name: string }): ContatoOpcao {
  return {
    fantasia: null,
    name: null,
    phone_number: null,
    email: null,
    ...parcial,
  };
}

describe("seletor de cliente do pedido — cidade na lista", () => {
  it("mostra nome na primeira linha e telefone + cidade/UF na segunda", () => {
    renderizar([
      contato({
        id: "c1",
        display_name: "Mercado São José",
        phone_number: "+5547999999999",
        cidade: "Canoinhas",
        uf: "sc",
      }),
    ]);

    // Uma letra basta para a lista local filtrar — não dispara a busca remota.
    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "M" } });

    const opcao = screen.getByRole("button", { name: /Mercado São José/ });
    expect(opcao).toHaveTextContent("Canoinhas/SC");
    // O e2e escolhe pelo nome: a cidade não pode virar o começo do rótulo.
    expect(opcao.textContent?.trim()).toMatch(/^Mercado São José/);
  });

  it("sem cidade, a segunda linha fica só com o telefone — nada de 'null'", () => {
    renderizar([
      contato({
        id: "c2",
        display_name: "Mercado Sem Endereço",
        phone_number: "+5547988887777",
        cidade: null,
        uf: null,
      }),
    ]);

    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "M" } });

    const opcao = screen.getByRole("button", { name: /Mercado Sem Endereço/ });
    expect(opcao).not.toHaveTextContent("null");
    expect(opcao).toHaveTextContent("+5547988887777");
  });

  it("cidade sozinha (sem UF) aparece sem barra solta", () => {
    renderizar([
      contato({ id: "c3", display_name: "Mercado de Irati", cidade: "Irati", uf: null }),
    ]);

    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "M" } });

    const opcao = screen.getByRole("button", { name: /Mercado de Irati/ });
    expect(opcao).toHaveTextContent("Irati");
    expect(opcao).not.toHaveTextContent("Irati/");
  });
});
