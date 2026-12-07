import * as React from "react";
import { createRoot } from "react-dom/client";

import { VisaoComercial, type VisaoComercialDados } from "@/app/app/contacts/[id]/_visao-comercial";
import type { HistoricoCompra } from "@/lib/comercial/radar-compras";

const historico: HistoricoCompra = {
  contact_id: "demo",
  vendas: [],
  primeira_compra: "2025-03-12",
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

const ultimaCompra: VisaoComercialDados["ultimaCompra"] = {
  id: "demo-order",
  data: "2026-11-27T14:00:00Z",
  numero: 1042,
  status: "concluido",
  totalCents: 234_000,
  itens: [
    { codigo: "A", nome: "Produto A", quantidade: 2, subtotalCents: 88_000 },
    { codigo: "B", nome: "Produto B", quantidade: 1, subtotalCents: 146_000 },
  ],
};

function Bancada() {
  return (
    <main className="mx-auto max-w-5xl space-y-10 p-6">
      <section className="space-y-3">
        <h1 className="text-sm font-semibold text-text">Com título no Nexus</h1>
        <VisaoComercial
          contactId="demo"
          dados={{
            historico,
            financeiro: {
              pagoCents: 930_000,
              qtdTitulos: 9,
              temTitulo: true,
              saldoAbertoCents: 318_000,
            },
            ultimaCompra,
            fuso: "America/Sao_Paulo",
          }}
        />
      </section>
      <section className="space-y-3">
        <h1 className="text-sm font-semibold text-text">Sem título no Nexus (163 pedidos)</h1>
        <VisaoComercial
          contactId="demo"
          dados={{
            historico,
            financeiro: { pagoCents: 0, qtdTitulos: 0, temTitulo: false, saldoAbertoCents: 0 },
            ultimaCompra,
            fuso: "America/Sao_Paulo",
          }}
        />
      </section>
    </main>
  );
}

createRoot(document.getElementById("raiz")!).render(<Bancada />);
