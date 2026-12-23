import type { SupabaseClient } from "@supabase/supabase-js";

import { lerBuscaDePedido } from "@/lib/comercial/busca-de-pedido";
import { numeroDoPedido } from "@/lib/format/moeda";
import { calcularParcelas } from "@/lib/schemas/pedidos";

import {
  ORDEM_SECOES,
  ROTULOS,
  type FiltrosDeBusca,
  type ItemDeBusca,
  type ResultadoDaBusca,
  type SecaoDeBusca,
  type SecaoId,
} from "./comum";

/**
 * Consultas da busca textual híbrida (O-01 / Plano 05).
 *
 * Tudo é leitura no client da sessão (RLS ligada) e cada tabela repete o
 * `organization_id` da org ativa — o RLS sozinho não separa duas orgs do mesmo
 * usuário. O termo usa FTS nativo (`to_tsvector('simple')` via PostgREST), que
 * preserva códigos como `PED-12345`; número de pedido e filtros estruturados
 * entram por igualdade/período. Nenhum embedding, nenhum provedor de IA.
 *
 * Erro em uma entidade vira `falharam`; as demais continuam respondendo.
 */
export interface ConsultaDeBusca extends FiltrosDeBusca {
  q: string;
  limite: number;
}

const FTS = { config: "simple", type: "plain" } as const;
const STATUS_CONVERSAS = [
  "open",
  "pending",
  "resolved",
  "claimed",
  "ai_handling",
  "closed",
  "archived",
] as const;
const STATUS_PEDIDOS = [
  "rascunho",
  "em_analise",
  "aprovado",
  "faturado",
  "concluido",
  "expedido",
  "entregue",
  "cancelado",
] as const;
const STATUS_LEADS = ["open", "won", "lost"] as const;
const STATUS_TITULOS = ["faturado", "expedido", "entregue"] as const;

/** Limites de segurança da consulta: nada de varrer a base inteira. */
const TETO_HITS_INTERMEDIARIOS = 50;

function inicioDoDia(data: string): string {
  return `${data}T00:00:00.000Z`;
}

function fimDoDia(data: string): string {
  return `${data}T23:59:59.999Z`;
}

function erroDe(
  resultados: Array<{ error: { message?: string } | null }>,
): string | null {
  for (const r of resultados) {
    if (r.error) return r.error.message ?? "erro de consulta";
  }
  return null;
}

function porId<T extends { id: string }>(listas: T[][]): T[] {
  const mapa = new Map<string, T>();
  for (const lista of listas) {
    for (const item of lista) if (!mapa.has(item.id)) mapa.set(item.id, item);
  }
  return [...mapa.values()];
}

interface ContatoHit {
  id: string;
  display_name: string | null;
  name: string | null;
}

async function contatosPorFts(
  supabase: SupabaseClient,
  orgId: string,
  termo: string,
  limite: number,
  filtros: Pick<ConsultaDeBusca, "de" | "ate"> = {},
): Promise<ContatoHit[]> {
  const base = (coluna: "display_name" | "name") => {
    let q = supabase
      .from("contacts")
      .select("id, display_name, name")
      .eq("organization_id", orgId)
      .eq("is_anonymized", false)
      .is("is_merged_into", null)
      .textSearch(coluna, termo, FTS);
    if (filtros.de) q = q.gte("created_at", inicioDoDia(filtros.de));
    if (filtros.ate) q = q.lte("created_at", fimDoDia(filtros.ate));
    return q.order("last_activity_at", { ascending: false, nullsFirst: false }).limit(limite);
  };

  const resultados = await Promise.all([base("display_name"), base("name")]);
  const falha = erroDe(resultados);
  if (falha) throw new Error(falha);
  const linhas = resultados.flatMap((r) => (r.data ?? []) as unknown as ContatoHit[]);
  return porId([linhas.map((c) => ({ ...c, id: c.id }))]).slice(0, limite);
}

async function buscarContatos(
  supabase: SupabaseClient,
  orgId: string,
  c: ConsultaDeBusca,
): Promise<ItemDeBusca[]> {
  const base = (coluna: "display_name" | "name" | "email" | "phone_number" | "fantasia") => {
    let q = supabase
      .from("contacts")
      .select("id, display_name, name")
      .eq("organization_id", orgId)
      .eq("is_anonymized", false)
      .is("is_merged_into", null)
      .textSearch(coluna, c.q, FTS);
    if (c.de) q = q.gte("created_at", inicioDoDia(c.de));
    if (c.ate) q = q.lte("created_at", fimDoDia(c.ate));
    return q.order("last_activity_at", { ascending: false, nullsFirst: false }).limit(c.limite);
  };

  const resultados = await Promise.all([
    base("display_name"),
    base("name"),
    base("email"),
    base("phone_number"),
    base("fantasia"),
  ]);
  const falha = erroDe(resultados);
  if (falha) throw new Error(falha);

  const linhas = resultados.flatMap((r) => (r.data ?? []) as unknown as ContatoHit[]);
  return porId([linhas]).slice(0, c.limite).map((contato) => ({
    id: contato.id,
    href: `/app/contacts/${contato.id}`,
    titulo: contato.display_name ?? contato.name ?? "Contato",
  }));
}

async function buscarConversas(
  supabase: SupabaseClient,
  orgId: string,
  c: ConsultaDeBusca,
): Promise<ItemDeBusca[]> {
  const status = c.status
    ? (STATUS_CONVERSAS as readonly string[]).includes(c.status)
      ? c.status
      : null
    : undefined;
  if (c.status && status === null) return [];

  const contatos = await contatosPorFts(supabase, orgId, c.q, TETO_HITS_INTERMEDIARIOS, c);
  const contatoIds = contatos.map((x) => x.id);

  const consultaConversa = (modo: "preview" | "contato" | "ids", valores: string[]) => {
    let q = supabase
      .from("conversations")
      .select("id, contact_id, last_message_at, last_message_preview")
      .eq("organization_id", orgId);
    if (status) q = q.eq("status", status);
    if (c.de) q = q.gte("last_message_at", inicioDoDia(c.de));
    if (c.ate) q = q.lte("last_message_at", fimDoDia(c.ate));
    if (modo === "preview") q = q.textSearch("last_message_preview", c.q, FTS);
    else if (modo === "contato") q = q.in("contact_id", valores);
    else q = q.in("id", valores);
    return q.order("last_message_at", { ascending: false, nullsFirst: false }).limit(TETO_HITS_INTERMEDIARIOS);
  };

  const mensagensQ = (() => {
    let q = supabase
      .from("messages")
      .select("conversation_id")
      .eq("organization_id", orgId)
      .textSearch("body", c.q, FTS);
    if (c.de) q = q.gte("sent_at", inicioDoDia(c.de));
    if (c.ate) q = q.lte("sent_at", fimDoDia(c.ate));
    return q.order("sent_at", { ascending: false }).limit(TETO_HITS_INTERMEDIARIOS);
  })();

  const [preview, porContato, mensagens] = await Promise.all([
    consultaConversa("preview", []),
    contatoIds.length > 0 ? consultaConversa("contato", contatoIds) : Promise.resolve({ data: [], error: null }),
    mensagensQ,
  ]);
  const falha = erroDe([preview, porContato, mensagens]);
  if (falha) throw new Error(falha);

  const mensagensIds = [
    ...new Set(
      ((mensagens.data ?? []) as unknown as { conversation_id: string }[]).map((m) => m.conversation_id),
    ),
  ];
  const porMensagem =
    mensagensIds.length > 0 ? await consultaConversa("ids", mensagensIds) : { data: [], error: null };
  if (porMensagem.error) throw new Error(porMensagem.error.message ?? "erro de consulta");

  interface ConversaHit {
    id: string;
    contact_id: string;
    last_message_at: string | null;
    last_message_preview: string | null;
  }
  const conversas = porId<ConversaHit>([
    (preview.data ?? []) as unknown as ConversaHit[],
    (porContato.data ?? []) as unknown as ConversaHit[],
    (porMensagem.data ?? []) as unknown as ConversaHit[],
  ])
    .sort((a, b) => String(b.last_message_at ?? "").localeCompare(String(a.last_message_at ?? "")))
    .slice(0, c.limite);

  const idsContatos = [...new Set(conversas.map((x) => x.contact_id))];
  let nomes = new Map<string, string>();
  if (idsContatos.length > 0) {
    const { data, error } = await supabase
      .from("contacts")
      .select("id, display_name, name")
      .eq("organization_id", orgId)
      .in("id", idsContatos);
    if (error) throw new Error(error.message);
    nomes = new Map(
      ((data ?? []) as unknown as ContatoHit[]).map((x) => [x.id, x.display_name ?? x.name ?? "Contato"]),
    );
  }

  return conversas.map((conversa) => ({
    id: conversa.id,
    href: `/app/inbox/${conversa.id}`,
    titulo: nomes.get(conversa.contact_id) ?? "Conversa",
    subtitulo: conversa.last_message_preview ?? undefined,
  }));
}

interface PedidoHit {
  id: string;
  numero: number;
  cliente_nome: string;
  status: string;
  total_cents: number;
  condicao_pagamento: string | null;
}

async function pedidosPorFts(
  supabase: SupabaseClient,
  orgId: string,
  c: ConsultaDeBusca,
): Promise<PedidoHit[]> {
  const selecao = "id, numero, cliente_nome, status, total_cents, condicao_pagamento";
  const base = () => {
    let q = supabase
      .from("commercial_orders")
      .select(selecao)
      .eq("organization_id", orgId);
    if (c.status) q = q.eq("status", c.status);
    if (c.de) q = q.gte("created_at", inicioDoDia(c.de));
    if (c.ate) q = q.lte("created_at", fimDoDia(c.ate));
    return q;
  };

  const textos = await Promise.all([
    base().textSearch("cliente_nome", c.q, FTS).order("created_at", { ascending: false }).limit(TETO_HITS_INTERMEDIARIOS),
    base().textSearch("cliente_documento", c.q, FTS).order("created_at", { ascending: false }).limit(TETO_HITS_INTERMEDIARIOS),
  ]);
  const falha = erroDe(textos);
  if (falha) throw new Error(falha);

  let porNumero: { data: unknown; error: { message?: string } | null } = { data: [], error: null };
  const numero = lerBuscaDePedido(c.q).numero;
  if (numero !== null) {
    porNumero = await base()
      .or(`numero.eq.${numero},numero_mercos.eq.${numero}`)
      .order("created_at", { ascending: false })
      .limit(TETO_HITS_INTERMEDIARIOS);
    if (porNumero.error) throw new Error(porNumero.error.message ?? "erro de consulta");
  }

  return porId<PedidoHit>([
    (textos[0]?.data ?? []) as unknown as PedidoHit[],
    (textos[1]?.data ?? []) as unknown as PedidoHit[],
    (porNumero.data ?? []) as unknown as PedidoHit[],
  ])
    .sort((a, b) => b.numero - a.numero)
    .slice(0, c.limite);
}

async function buscarPedidos(
  supabase: SupabaseClient,
  orgId: string,
  c: ConsultaDeBusca,
): Promise<ItemDeBusca[]> {
  if (c.status && !(STATUS_PEDIDOS as readonly string[]).includes(c.status)) return [];
  const pedidos = await pedidosPorFts(supabase, orgId, c);
  return pedidos.map((p) => ({
    id: p.id,
    href: `/app/pedidos/${p.id}`,
    titulo: numeroDoPedido(p.numero),
    subtitulo: p.cliente_nome,
  }));
}

async function buscarLeads(
  supabase: SupabaseClient,
  orgId: string,
  c: ConsultaDeBusca,
): Promise<ItemDeBusca[]> {
  if (c.status && !(STATUS_LEADS as readonly string[]).includes(c.status)) return [];
  interface LeadHit {
    id: string;
    title: string;
    status: string;
    created_at: string;
  }
  const base = (coluna: "title" | "description") => {
    let q = supabase
      .from("crm_leads")
      .select("id, title, status, created_at")
      .eq("organization_id", orgId)
      .textSearch(coluna, c.q, FTS);
    if (c.status) q = q.eq("status", c.status);
    if (c.de) q = q.gte("created_at", inicioDoDia(c.de));
    if (c.ate) q = q.lte("created_at", fimDoDia(c.ate));
    return q.order("created_at", { ascending: false }).limit(TETO_HITS_INTERMEDIARIOS);
  };
  const resultados = await Promise.all([base("title"), base("description")]);
  const falha = erroDe(resultados);
  if (falha) throw new Error(falha);
  const linhas = resultados.flatMap((r) => (r.data ?? []) as unknown as LeadHit[]);
  return porId([linhas])
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, c.limite)
    .map((lead) => ({
      id: lead.id,
      href: `/app/leads/${lead.id}`,
      titulo: lead.title,
    }));
}

async function buscarProdutos(
  supabase: SupabaseClient,
  orgId: string,
  c: ConsultaDeBusca,
): Promise<ItemDeBusca[]> {
  interface ProdutoHit {
    id: string;
    nome: string;
    codigo: string;
    ean: string | null;
    marca: string | null;
    ativo: boolean;
  }
  const base = (coluna: "nome" | "marca" | "codigo" | "ean") => {
    let q = supabase
      .from("catalog_products")
      .select("id, nome, codigo, ean, marca, ativo")
      .eq("organization_id", orgId)
      .textSearch(coluna, c.q, FTS);
    if (c.de) q = q.gte("created_at", inicioDoDia(c.de));
    if (c.ate) q = q.lte("created_at", fimDoDia(c.ate));
    return q
      .order("ativo", { ascending: false })
      .order("nome")
      .limit(TETO_HITS_INTERMEDIARIOS);
  };
  const resultados = await Promise.all([base("nome"), base("marca"), base("codigo"), base("ean")]);
  const falha = erroDe(resultados);
  if (falha) throw new Error(falha);
  const linhas = resultados.flatMap((r) => (r.data ?? []) as unknown as ProdutoHit[]);
  return porId([linhas])
    .sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.nome.localeCompare(b.nome))
    .slice(0, c.limite)
    .map((p) => ({
      id: p.id,
      href: `/app/products?busca=${encodeURIComponent(c.q)}`,
      titulo: p.nome,
      subtitulo: [p.codigo, p.marca].filter(Boolean).join(" · ") || undefined,
    }));
}

async function buscarTitulos(
  supabase: SupabaseClient,
  orgId: string,
  c: ConsultaDeBusca,
): Promise<ItemDeBusca[]> {
  // Títulos só existem para pedidos em status de título; status pedido fora
  // desse conjunto não pode devolver outra coisa nem ignorar o filtro.
  const statusDeTitulo = c.status
    ? (STATUS_TITULOS as readonly string[]).includes(c.status)
      ? [c.status]
      : []
    : [...STATUS_TITULOS];
  if (statusDeTitulo.length === 0) return [];
  interface TituloPedido {
    id: string;
    numero: number;
    cliente_nome: string;
    total_cents: number;
    condicao_pagamento: string | null;
  }
  const base = () => {
    let q = supabase
      .from("commercial_orders")
      .select("id, numero, cliente_nome, total_cents, condicao_pagamento")
      .eq("organization_id", orgId)
      .in("status", statusDeTitulo);
    if (c.de) q = q.gte("created_at", inicioDoDia(c.de));
    if (c.ate) q = q.lte("created_at", fimDoDia(c.ate));
    return q;
  };
  const textos = await Promise.all([
    base().textSearch("cliente_nome", c.q, FTS).order("created_at", { ascending: false }).limit(TETO_HITS_INTERMEDIARIOS),
    base().textSearch("cliente_documento", c.q, FTS).order("created_at", { ascending: false }).limit(TETO_HITS_INTERMEDIARIOS),
  ]);
  const falha = erroDe(textos);
  if (falha) throw new Error(falha);
  let porNumero: { data: unknown; error: { message?: string } | null } = { data: [], error: null };
  const numero = lerBuscaDePedido(c.q).numero;
  if (numero !== null) {
    porNumero = await base()
      .or(`numero.eq.${numero},numero_mercos.eq.${numero}`)
      .order("created_at", { ascending: false })
      .limit(TETO_HITS_INTERMEDIARIOS);
    if (porNumero.error) throw new Error(porNumero.error.message ?? "erro de consulta");
  }
  const pedidos = porId<TituloPedido>([
    (textos[0]?.data ?? []) as unknown as TituloPedido[],
    (textos[1]?.data ?? []) as unknown as TituloPedido[],
    (porNumero.data ?? []) as unknown as TituloPedido[],
  ])
    .sort((a, b) => b.numero - a.numero)
    .slice(0, TETO_HITS_INTERMEDIARIOS);

  const itens: ItemDeBusca[] = [];
  for (const pedido of pedidos) {
    const parcelas = calcularParcelas(pedido.total_cents, pedido.condicao_pagamento);
    const totalParcelas = parcelas.length > 0 ? parcelas.length : 1;
    for (let i = 0; i < totalParcelas && itens.length < c.limite; i += 1) {
      const parcela = i + 1;
      itens.push({
        id: `${pedido.id}#${parcela}`,
        href: `/app/financeiro?aba=titulos&busca=${encodeURIComponent(c.q)}`,
        titulo: numeroDoPedido(pedido.numero),
        subtitulo: `${pedido.cliente_nome} · parcela ${parcela}/${totalParcelas}`,
      });
    }
    if (itens.length >= c.limite) break;
  }
  return itens;
}

export async function buscarTextual(
  supabase: SupabaseClient,
  orgId: string,
  consulta: ConsultaDeBusca,
): Promise<ResultadoDaBusca> {
  const secs = consulta.entidade ? [consulta.entidade] : ORDEM_SECOES;
  const executores: Record<SecaoId, () => Promise<ItemDeBusca[]>> = {
    conversas: () => buscarConversas(supabase, orgId, consulta),
    clientes: () => buscarContatos(supabase, orgId, consulta),
    pedidos: () => buscarPedidos(supabase, orgId, consulta),
    leads: () => buscarLeads(supabase, orgId, consulta),
    produtos: () => buscarProdutos(supabase, orgId, consulta),
    titulos: () => buscarTitulos(supabase, orgId, consulta),
  };

  const resultados = await Promise.allSettled(secs.map((id) => executores[id]()));
  const secoes: SecaoDeBusca[] = [];
  const falharam: SecaoId[] = [];
  resultados.forEach((resultado, i) => {
    const id = secs[i]!;
    if (resultado.status === "rejected" || resultado.value.length === 0) {
      if (resultado.status === "rejected") falharam.push(id);
      return;
    }
    secoes.push({ id, rotulo: ROTULOS[id], itens: resultado.value });
  });
  return { secoes, falharam };
}
