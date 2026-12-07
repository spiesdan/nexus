import * as React from "react";
import { createRoot } from "react-dom/client";

import { VisaoComercial } from "@/app/app/contacts/[id]/_visao-comercial";
import type { HistoricoCompra } from "@/lib/comercial/radar-compras";

const historico: HistoricoCompra = {
  contact_id: "demo",
  vendas: [],
  primeira_compra: "2025-03-12",
  ultima_compra: "2026-11-27",
  qtd_pedidos: 12,
  faturamento_cents: 1_248_000,
  ticket_medio_cents: 104_000,
  ticket_mediano_cents: 98_000,
  intervalo_medio_dias: 34,
  intervalo_mediano_dias: 32,
  maior_intervalo_dias: 60,
  menor_intervalo_dias: 12,
  canal_predominante: "whatsapp",
  dias_sem_compra: 10,
  atraso_dias: 0,
  situacao: "ok",
  pedido_aberto_id: null,
  pedido_aberto_total_cents: null,
  orcamento_total_cents: null,
  cancelado_total_cents: null,
  ultimos: [],
};

function Bancada() {
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6">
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
          ultimaCompra: {
            id: "demo-order",
            data: "2026-11-27T14:00:00Z",
            numero: 1042,
            status: "concluido",
            totalCents: 234_000,
            itens: [
              { codigo: "A", nome: "Produto A", quantidade: 2, subtotalCents: 88_000 },
              { codigo: "B", nome: "Produto B", quantidade: 1, subtotalCents: 146_000 },
            ],
          },
          fuso: "America/Sao_Paulo",
        }}
      />
    </main>
  );
}

createRoot(document.getElementById("raiz")!).render(<Bancada />);
