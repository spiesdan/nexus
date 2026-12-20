import { apiClient } from "@/lib/api/client";
import { numeroDoPedido } from "@/lib/format/moeda";

import {
  ORDEM_SECOES,
  ROTULOS,
  type ItemDeBusca,
  type ResultadoDaBusca,
} from "./comum";

/**
 * Busca legada (literal) usada como fallback quando a flag O-01 por tenant
 * está desligada. É o comportamento que já estava em produção antes do Plano
 * 05: a flag desliga a busca textual nova sem deixar a paleta ⌘K e
 * `/app/busca` sem resultado.
 */
interface ConversaLeve {
  id: string;
  contacts?: { display_name: string | null; name: string | null } | null;
  last_message_preview: string | null;
}
interface ContatoLeve {
  id: string;
  display_name: string | null;
  name: string | null;
}
interface PedidoLeve {
  id: string;
  numero: number;
  cliente_nome: string;
}
interface LeadLeve {
  id: string;
  title: string;
}
interface ProdutoLeve {
  id: string;
  nome: string;
  codigo: string | null;
  marca: string | null;
}
interface TituloLeve {
  order_id: string;
  numero: number;
  cliente_nome: string;
  parcela: number;
  de: number;
}

function nomeDoContato(c: { display_name: string | null; name: string | null } | null | undefined): string {
  return c?.display_name ?? c?.name ?? "";
}

export async function buscarLegado(termo: string, limite = 5): Promise<ResultadoDaBusca> {
  const t = termo.trim();
  if (t.length < 2) return { secoes: [], falharam: [] };
  const busca = encodeURIComponent(t);

  const [conversas, clientes, pedidos, leads, produtos, titulos] = await Promise.allSettled([
    apiClient.get<{ data: ConversaLeve[] }>(
      `/api/v1/conversations?search=${busca}&limit=${limite}`,
    ),
    apiClient.get<{ data: ContatoLeve[] }>(`/api/v1/contacts?search=${busca}&limit=${limite}`),
    apiClient.get<{ data: PedidoLeve[] }>(
      `/api/v1/commercial-orders?busca=${busca}&limit=${limite}`,
    ),
    apiClient.get<{ data: LeadLeve[] }>(`/api/v1/leads?busca=${busca}&limite=${limite}`),
    apiClient.get<{ data: ProdutoLeve[] }>(`/api/v1/products?busca=${busca}`),
    apiClient.get<{ data: TituloLeve[] }>(`/api/v1/titulos?busca=${busca}`),
  ]);

  const linhas: Record<string, ItemDeBusca[]> = {
    conversas:
      conversas.status === "fulfilled"
        ? (conversas.value.data ?? []).slice(0, limite).map((c) => ({
            id: c.id,
            href: `/app/inbox/${c.id}`,
            titulo: nomeDoContato(c.contacts) || "Conversa",
            subtitulo: c.last_message_preview ?? undefined,
          }))
        : [],
    clientes:
      clientes.status === "fulfilled"
        ? (clientes.value.data ?? []).slice(0, limite).map((c) => ({
            id: c.id,
            href: `/app/contacts/${c.id}`,
            titulo: nomeDoContato(c) || "Contato",
          }))
        : [],
    pedidos:
      pedidos.status === "fulfilled"
        ? (pedidos.value.data ?? []).slice(0, limite).map((p) => ({
            id: p.id,
            href: `/app/pedidos/${p.id}`,
            titulo: numeroDoPedido(p.numero),
            subtitulo: p.cliente_nome,
          }))
        : [],
    leads:
      leads.status === "fulfilled"
        ? (leads.value.data ?? []).slice(0, limite).map((l) => ({
            id: l.id,
            href: `/app/leads/${l.id}`,
            titulo: l.title,
          }))
        : [],
    produtos:
      produtos.status === "fulfilled"
        ? (produtos.value.data ?? []).slice(0, limite).map((p) => ({
            id: p.id,
            href: `/app/products?busca=${busca}`,
            titulo: p.nome,
            subtitulo: [p.codigo, p.marca].filter(Boolean).join(" · ") || undefined,
          }))
        : [],
    titulos:
      titulos.status === "fulfilled"
        ? (titulos.value.data ?? []).slice(0, limite).map((tl) => ({
            id: `${tl.order_id}#${tl.parcela}`,
            href: `/app/financeiro?aba=titulos&busca=${busca}`,
            titulo: numeroDoPedido(tl.numero),
            subtitulo: `${tl.cliente_nome} · parcela ${tl.parcela}/${tl.de}`,
          }))
        : [],
  };
  const resultados = [conversas, clientes, pedidos, leads, produtos, titulos];
  const falharam = ORDEM_SECOES.filter((_, i) => resultados[i]?.status === "rejected");
  const secoes = ORDEM_SECOES.filter((id) => linhas[id]!.length > 0).map((id) => ({
    id,
    rotulo: ROTULOS[id],
    itens: linhas[id]!,
  }));
  return { secoes, falharam };
}
