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
  // `?estado=vazio` mostra a Visão geral de um contato sem compra válida.
  const vazio = new URLSearchParams(window.location.search).get("estado") === "vazio";
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6">
      <VisaoComercial
        contactId="demo"
        dados={{
          historico: vazio
            ? {
                ...historico,
                primeira_compra: "",
                ultima_compra: "",
                qtd_pedidos: 0,
                faturamento_cents: 0,
                ticket_medio_cents: 0,
                ticket_mediano_cents: 0,
                intervalo_medio_dias: null,
                intervalo_mediano_dias: null,
                maior_intervalo_dias: null,
                menor_intervalo_dias: null,
              }
            : historico,
          financeiro: vazio
            ? { pagoCents: 0, qtdTitulos: 0, temTitulo: false, saldoAbertoCents: 0 }
            : {
                pagoCents: 930_000,
                qtdTitulos: 9,
                temTitulo: true,
                saldoAbertoCents: 318_000,
              },
          recorrentes: vazio ? [] : [
            {
              codigo: "A",
              nome: "Produto A",
              pedidos: 6,
              quantidade: 12,
              valorCents: 528_000,
              ultimaCompra: "2026-11-27T14:00:00Z",
              intervaloMedianoDias: 21,
            },
            {
              codigo: "C",
              nome: "Produto C",
              pedidos: 3,
              quantidade: 3,
              valorCents: 180_000,
              ultimaCompra: "2026-11-02T14:00:00Z",
              intervaloMedianoDias: 45,
            },
            {
              codigo: "B",
              nome: "Produto B",
              pedidos: 2,
              quantidade: 2,
              valorCents: 160_000,
              ultimaCompra: "2026-10-18T14:00:00Z",
              intervaloMedianoDias: null,
            },
          ],
          compras: vazio
            ? { pagina: 1, limite: 5, total: 0, compras: [] }
            : {
            pagina: 1,
            limite: 5,
            total: 12,
            compras: [
              {
                id: "c1",
                numero: 1042,
                status: "concluido",
                data: "2026-11-27T14:00:00Z",
                itens: 3,
                totalCents: 234_000,
              },
              {
                id: "c2",
                numero: 1031,
                status: "concluido",
                data: "2026-11-02T14:00:00Z",
                itens: 2,
                totalCents: 112_000,
              },
              {
                id: "c3",
                numero: 1018,
                status: "concluido",
                data: "2026-10-18T14:00:00Z",
                itens: null,
                totalCents: 46_000,
              },
            ],
          },
          nomeCliente: "Cliente Exemplo",
          ultimaCompra: vazio
            ? null
            : {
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
