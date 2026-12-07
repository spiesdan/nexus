import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));

import { VisaoComercial, type VisaoComercialDados } from "@/app/app/contacts/[id]/_visao-comercial";

const historico: VisaoComercialDados["historico"] = {
  contact_id: "c1",
  vendas: [],
  primeira_compra: "2025-01-10",
  ultima_compra: "2026-11-27",
  qtd_pedidos: 163,
  faturamento_cents: 12_480_000,
  ticket_medio_cents: 76_000,
  ticket_mediano_cents: 70_000,
  intervalo_medio_dias: 20,
  intervalo_mediano_dias: 18,
  maior_intervalo_dias: 40,
  menor_intervalo_dias: 5,
  canal_predominante: "mercos",
  dias_sem_compra: 3,
  atraso_dias: 0,
  situacao: "ok",
  pedido_aberto_id: null,
  pedido_aberto_total_cents: null,
  orcamento_total_cents: null,
  cancelado_total_cents: null,
  ultimos: [],
};

function dados(temTitulo: boolean): VisaoComercialDados {
  return {
    historico,
    financeiro: temTitulo
      ? { pagoCents: 5000, qtdTitulos: 1, temTitulo: true, saldoAbertoCents: 2000 }
      : { pagoCents: 0, qtdTitulos: 0, temTitulo: false, saldoAbertoCents: 0 },
    ultimaCompra: null,
    fuso: "America/Sao_Paulo",
    recorrentes: [],
    compras: { compras: [], total: 0, pagina: 1, limite: 5 },
    nomeCliente: "Cliente Teste",
  };
}

afterEach(cleanup);

describe("bloco de dinheiro da Visão geral", () => {
  it("sem título: explica que não é controlado aqui, sem — solto e sem R$ 0,00", () => {
    const onVerPedidos = vi.fn();
    const onVerFinanceiro = vi.fn();
    render(
      <VisaoComercial
        contactId="c1"
        dados={dados(false)}
        onVerPedidos={onVerPedidos}
        onVerFinanceiro={onVerFinanceiro}
      />,
    );
    const pago = screen.getByTestId("visao-total-pago");
    const saldo = screen.getByTestId("visao-saldo");
    for (const valor of [pago, saldo]) {
      expect(valor.textContent).not.toBe("—");
      expect(valor).toHaveTextContent("Não controlado aqui");
      expect(valor.textContent).not.toContain("0,00");
    }
    expect(screen.getByTestId("aviso-sem-titulo")).toHaveTextContent(
      "O total pago e o saldo saem dos títulos financeiros.",
    );
    expect(screen.getByTestId("aviso-sem-titulo")).not.toHaveTextContent(/Mercos/i);
    fireEvent.click(screen.getByRole("button", { name: "Ver pedidos do cliente" }));
    expect(onVerPedidos).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Abrir financeiro" }));
    expect(onVerFinanceiro).toHaveBeenCalledTimes(1);
  });

  it("com título: mostra os valores reais e não mostra o aviso", () => {
    render(<VisaoComercial contactId="c1" dados={dados(true)} />);
    expect(screen.getByTestId("visao-total-pago")).toHaveTextContent("R$ 50,00");
    expect(screen.getByTestId("visao-saldo")).toHaveTextContent("R$ 20,00");
    expect(screen.queryByTestId("aviso-sem-titulo")).not.toBeInTheDocument();
  });
});
