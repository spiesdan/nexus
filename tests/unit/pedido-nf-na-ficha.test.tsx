/**
 * "COM NF" DEPOIS QUE O PEDIDO EXISTE.
 *
 * O servidor sempre aceitou `exige_nf` no PATCH; a ficha não tinha a porta.
 * Quem esquecia de marcar no editor ficava sem caminho — o Meu Dia nunca
 * cobrava a nota e a pessoa refazia o pedido. Aqui se prova o essencial:
 *
 *  1. a caixa reflete o campo do pedido;
 *  2. marcar grava `{ exige_nf: true }` no servidor e atualiza a tela;
 *  3. quem não pode editar vê a caixa desabilitada (o PATCH recusaria).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PedidoComercial } from "@/lib/schemas/pedidos";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({ useConfirmar: () => vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

// `vi.hoisted`: a fábrica do mock roda antes dos imports, então o espião
// precisa existir no mesmo momento que ela.
const { patch } = vi.hoisted(() => ({ patch: vi.fn(async () => ({ data: {} })) }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    patch,
    get: vi.fn(async () => ({ data: [] })),
    post: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}));

import { DetalheDoPedido } from "@/app/app/pedidos/[id]/_detalhe";

afterEach(() => {
  cleanup();
  patch.mockClear();
});

const PEDIDO = {
  id: "11111111-1111-4111-8111-111111111111",
  organization_id: "22222222-2222-4222-8222-222222222222",
  numero: 7,
  contact_id: null,
  cliente_nome: "Mercado São José",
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

function renderizar(podeEditar: boolean, exigeNf = false) {
  return render(
    <DetalheDoPedido
      pedido={{ ...PEDIDO, exige_nf: exigeNf }}
      itens={[]}
      contato={null}
      nomeVendedor={null}
      nomeOrganizacao="BILL COMERCIO DE ESTOPAS"
      podeEditar={podeEditar}
      podeExcluir={false}
      podeSincronizarMercos={false}
      custo={null}
    />,
  );
}

describe("ficha do pedido — marcar NF depois de gerado", () => {
  it("reflete o campo do pedido", () => {
    renderizar(true, true);
    expect(screen.getByLabelText("Pedido com nota fiscal")).toBeChecked();
  });

  it("marcar grava exige_nf no servidor", async () => {
    renderizar(true, false);
    const caixa = screen.getByLabelText("Pedido com nota fiscal");
    expect(caixa).not.toBeChecked();

    fireEvent.click(caixa);

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(`/api/v1/commercial-orders/${PEDIDO.id}`, {
        exige_nf: true,
      }),
    );
    await waitFor(() => expect(caixa).toBeChecked());
  });

  it("sem permissão de edição a caixa fica desabilitada", () => {
    renderizar(false, false);
    expect(screen.getByLabelText("Pedido com nota fiscal")).toBeDisabled();
  });
});
