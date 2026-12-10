/**
 * RELATÓRIO DIÁRIO DA OPERAÇÃO — o que aconteceu no dia, num payload só.
 *
 * Duas portas usam este módulo e por isso ele mora fora das duas:
 *   - a tool MCP `crm_daily_report`, que o agente de WhatsApp consulta;
 *   - o envio das 18:00 para o dono (cron `/api/v1/cron/relatorio-diario`).
 * Se cada porta montasse a própria conta, o número do WhatsApp e o número do
 * agente divergiriam — e nenhum dos dois seria confiável.
 *
 * ═══ FONTES (e por que estas) ═══
 * - Vendas: `commercial_orders`, a MESMA tabela da tela de Pedidos, da home e
 *   do `crm_sales_summary`. A régua é `contaComoVenda` (fora rascunho e
 *   cancelado). O pedido do dono citou `orders` "a mesma da home"; medido no
 *   código, a home lê `commercial_orders`. Usar `orders` (pedidos de canal
 *   externo) faria o relatório discordar da tela.
 * - Notas: `invoices` do dia (por `created_at`), agrupadas por status; os
 *   impostos saem do XML (`ICMSTot`: vICMS + vIPI + vPIS + vCOFINS).
 * - Campanhas: `automatic_sales_campaigns` (ativas) + `automatic_sales_queue`
 *   do dia (`dia` já é o dia comercial gravado pelo motor).
 * - Conversas: `conversations.last_outbound_at` — conversa que RECEBEU uma
 *   resposta nossa no dia. É a definição de "atendida" que o banco sustenta sem
 *   varrer mensagem por mensagem.
 *
 * Service role bypassa RLS: TODA query filtra `organization_id`, e a fonte é a
 * organização do chamador — nunca o input do modelo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { agregadosDoMes } from "@/lib/comercial/contexto-indicadores";
import { diaNoFuso, limitesUtcDoDia } from "@/lib/comercial/inteligencia";
import { fusoValido } from "@/lib/comercial/visao-do-mes";
import { resumoParcialDaFila, type LinhaDaFila } from "@/lib/venda-automatica/metricas";
import type { StatusDaFila } from "@/lib/venda-automatica/tipos";

export interface FatiaDeVenda {
  chave: string;
  total_cents: number;
  qtd: number;
}

export interface NotaPorStatus {
  status: string;
  qtd: number;
  total_cents: number;
}

export interface RelatorioDiario {
  data_referencia: string;
  timezone: string;
  janela: { de: string; ate: string };
  fonte: {
    vendas: string;
    notas: string;
    campanhas: string;
    conversas: string;
  };
  atividade: {
    pedidos_criados: number;
    notas_emitidas: number;
    clientes_novos: number;
    conversas_atendidas: number;
  };
  vendas: {
    total_cents: number;
    qtd: number;
    por_cidade: Array<{ cidade: string; uf: string | null; total_cents: number; qtd: number }>;
    por_forma_pagamento: FatiaDeVenda[];
  };
  mes_ate_agora: { total_cents: number; qtd: number };
  notas: {
    qtd: number;
    total_cents: number;
    impostos_cents: number | null;
    por_status: NotaPorStatus[];
    /** Só quando `impostos_cents` não é o total inteiro. */
    impostos_motivo?: string;
  };
  campanhas: {
    ativas: number;
    por_cidade: Array<{ cidade: string; uf: string | null; qtd: number }>;
    contatos_abordados_hoje: number;
    respostas_hoje: number;
  };
}

/** O total de impostos do ICMSTot; `null` se o XML não trouxer as quatro tags. */
export function impostosDoXml(xml: string | null): number | null {
  if (!xml) return null;
  const tags = ["vICMS", "vIPI", "vPIS", "vCOFINS"] as const;
  let soma = 0;
  for (const tag of tags) {
    const bruto = new RegExp(`<ICMSTot>[\\s\\S]*?<${tag}>([\\d.,]+)</${tag}>`).exec(xml)?.[1];
    if (bruto === undefined) return null;
    const numero = Number(bruto.replace(",", "."));
    if (!Number.isFinite(numero)) return null;
    soma += Math.round(numero * 100);
  }
  return soma;
}

function somarPor<T extends string>(
  linhas: ReadonlyArray<{ chave: T; total_cents: number }>,
): Map<T, { total_cents: number; qtd: number }> {
  const mapa = new Map<T, { total_cents: number; qtd: number }>();
  for (const linha of linhas) {
    const atual = mapa.get(linha.chave) ?? { total_cents: 0, qtd: 0 };
    atual.total_cents += Number(linha.total_cents ?? 0);
    atual.qtd += 1;
    mapa.set(linha.chave, atual);
  }
  return mapa;
}

const SEM_CIDADE = "Sem cidade";
const SEM_FORMA = "Não informado";

interface PedidoDoDia {
  total_cents: number;
  forma_pagamento: string | null;
  contact_id: string | null;
}

interface CidadeDoContato {
  id: string;
  cidade: string | null;
  uf: string | null;
}

async function cidadesDosContatos(
  supabase: SupabaseClient,
  orgId: string,
  ids: string[],
): Promise<Map<string, { cidade: string | null; uf: string | null }>> {
  const mapa = new Map<string, { cidade: string | null; uf: string | null }>();
  for (let i = 0; i < ids.length; i += 100) {
    const lote = ids.slice(i, i + 100);
    const { data, error } = await supabase
      .from("contacts")
      .select("id, cidade, uf")
      .eq("organization_id", orgId)
      .in("id", lote);
    if (error) throw new Error(`ler_cidades_falhou: ${error.message}`);
    for (const c of (data ?? []) as unknown as CidadeDoContato[]) {
      mapa.set(c.id, { cidade: c.cidade, uf: c.uf });
    }
  }
  return mapa;
}

/**
 * Monta o relatório de um dia no fuso da organização.
 *
 * `dia` ausente = hoje no fuso da organização. O dia é sempre comercial (o
 * mesmo de `diaNoFuso`), nunca o UTC do banco.
 */
export async function montarRelatorioDiario(args: {
  supabase: SupabaseClient;
  orgId: string;
  dia?: string;
}): Promise<RelatorioDiario> {
  const { supabase, orgId } = args;

  const { data: org, error: erroOrg } = await supabase
    .from("organizations")
    .select("timezone")
    .eq("id", orgId)
    .maybeSingle();
  if (erroOrg) throw new Error(`ler_timezone_falhou: ${erroOrg.message}`);
  const fuso = fusoValido((org as unknown as { timezone?: string | null } | null)?.timezone ?? null);

  const dia = args.dia ?? diaNoFuso(new Date().toISOString(), fuso);
  const { inicio, fim } = limitesUtcDoDia(dia, fuso);
  const mes = dia.slice(0, 7);

  const [
    pedidosDoDia,
    pedidosCriados,
    clientesNovos,
    conversasAtendidas,
    notasDoDia,
    campanhasAtivas,
    filaDoDia,
    mesAteAgora,
  ] = await Promise.all([
    // Vendas válidas do dia (a régua da tela).
    (async () => {
      const { data, error } = await supabase
        .from("commercial_orders")
        .select("total_cents, forma_pagamento, contact_id")
        .eq("organization_id", orgId)
        .gte("created_at", inicio)
        .lt("created_at", fim)
        .not("status", "in", "(rascunho,cancelado)");
      if (error) throw new Error(`ler_vendas_falhou: ${error.message}`);
      return (data ?? []) as unknown as PedidoDoDia[];
    })(),
    // Pedidos CRIADOS (todos os status): atividade, não venda.
    (async () => {
      const { count, error } = await supabase
        .from("commercial_orders")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .gte("created_at", inicio)
        .lt("created_at", fim);
      if (error) throw new Error(`contar_pedidos_falhou: ${error.message}`);
      return count ?? 0;
    })(),
    (async () => {
      const { count, error } = await supabase
        .from("contacts")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .gte("created_at", inicio)
        .lt("created_at", fim);
      if (error) throw new Error(`contar_clientes_falhou: ${error.message}`);
      return count ?? 0;
    })(),
    (async () => {
      const { count, error } = await supabase
        .from("conversations")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .gte("last_outbound_at", inicio)
        .lt("last_outbound_at", fim);
      if (error) throw new Error(`contar_conversas_falhou: ${error.message}`);
      return count ?? 0;
    })(),
    (async () => {
      const { data, error } = await supabase
        .from("invoices")
        .select("status, total_cents, xml")
        .eq("organization_id", orgId)
        .gte("created_at", inicio)
        .lt("created_at", fim);
      if (error) throw new Error(`ler_notas_falhou: ${error.message}`);
      return (data ?? []) as unknown as Array<{
        status: string;
        total_cents: number;
        xml: string | null;
      }>;
    })(),
    (async () => {
      const { data, error } = await supabase
        .from("automatic_sales_campaigns")
        .select("cidade, uf")
        .eq("organization_id", orgId)
        .eq("status", "active");
      if (error) throw new Error(`ler_campanhas_falhou: ${error.message}`);
      return (data ?? []) as unknown as Array<{ cidade: string; uf: string | null }>;
    })(),
    (async () => {
      const { data, error } = await supabase
        .from("automatic_sales_queue")
        .select("status")
        .eq("organization_id", orgId)
        .eq("dia", dia);
      if (error) throw new Error(`ler_fila_falhou: ${error.message}`);
      return (data ?? []) as unknown as Array<{ status: string }>;
    })(),
    agregadosDoMes({ supabase, orgId, mes, fuso, hoje: dia, inicioJanela: `${mes}-01` }),
  ]);

  // ── Vendas do dia: total, cidade e forma de pagamento ──────────────────────
  const totalVendas = pedidosDoDia.reduce((soma, p) => soma + Number(p.total_cents ?? 0), 0);
  const porForma = somarPor(
    pedidosDoDia.map((p) => ({
      chave: (p.forma_pagamento ?? "").trim() || SEM_FORMA,
      total_cents: p.total_cents,
    })),
  );

  const idsDosContatos = [
    ...new Set(pedidosDoDia.map((p) => p.contact_id).filter((id): id is string => Boolean(id))),
  ];
  const cidades = await cidadesDosContatos(supabase, orgId, idsDosContatos);
  const porCidadeMapa = new Map<
    string,
    { cidade: string; uf: string | null; total_cents: number; qtd: number }
  >();
  for (const pedido of pedidosDoDia) {
    const contato = pedido.contact_id ? cidades.get(pedido.contact_id) : null;
    const cidade = (contato?.cidade ?? "").trim() || SEM_CIDADE;
    const uf = (contato?.uf ?? "").trim().toUpperCase() || null;
    const chave = `${cidade}|${uf ?? ""}`;
    const atual =
      porCidadeMapa.get(chave) ?? { cidade, uf, total_cents: 0, qtd: 0 };
    atual.total_cents += Number(pedido.total_cents ?? 0);
    atual.qtd += 1;
    porCidadeMapa.set(chave, atual);
  }

  // ── Notas: status, valor e impostos do XML ────────────────────────────────
  const porStatus = somarPor(notasDoDia.map((n) => ({ chave: n.status, total_cents: n.total_cents })));
  const autorizadas = notasDoDia.filter((n) => n.status === "autorizada");
  const notasTotal = autorizadas.reduce((soma, n) => soma + Number(n.total_cents ?? 0), 0);

  let impostosCents: number | null = 0;
  let impostosMotivo: string | undefined;
  if (autorizadas.length > 0) {
    let soma = 0;
    let semXml = 0;
    for (const nota of autorizadas) {
      const impostos = impostosDoXml(nota.xml);
      if (impostos === null) semXml += 1;
      else soma += impostos;
    }
    if (semXml === autorizadas.length) {
      impostosCents = null;
      impostosMotivo =
        "As notas do dia não têm XML com o bloco ICMSTot — o total de impostos não existe, não é zero.";
    } else {
      impostosCents = soma;
      if (semXml > 0) {
        impostosMotivo = `${semXml} de ${autorizadas.length} notas do dia estão sem XML; o total cobre só as demais.`;
      }
    }
  }

  // ── Campanhas ─────────────────────────────────────────────────────────────
  const porCidadeCampanha = new Map<
    string,
    { cidade: string; uf: string | null; qtd: number }
  >();
  for (const campanha of campanhasAtivas) {
    const cidade = (campanha.cidade ?? "").trim() || SEM_CIDADE;
    const uf = (campanha.uf ?? "").trim().toUpperCase() || null;
    const chave = `${cidade}|${uf ?? ""}`;
    const atual = porCidadeCampanha.get(chave) ?? { cidade, uf, qtd: 0 };
    atual.qtd += 1;
    porCidadeCampanha.set(chave, atual);
  }
  // A contagem é a MESMA do painel de campanhas: `resumoParcialDaFila` é a
  // leitura que a tela usa. Regra própria aqui já divergiu (o relatório só
  // conhecia `responded` e ignorava `order`/`not_interested`), e número de
  // relatório que não bate com a tela não é número.
  const linhasDaFila: LinhaDaFila[] = filaDoDia.map((linha) => ({
    status: linha.status as StatusDaFila,
    dia,
    interest_level: null,
    snapshot: {},
    lead_id: null,
  }));
  const resumoDaFila = resumoParcialDaFila(linhasDaFila, dia, 0);
  const abordados = resumoDaFila.contatados;
  const respostas = resumoDaFila.responderam;

  return {
    data_referencia: dia,
    timezone: fuso,
    janela: { de: inicio, ate: fim },
    fonte: {
      vendas: "commercial_orders — a mesma da tela de Pedidos e do resumo de vendas",
      notas: "invoices (impostos do XML ICMSTot)",
      campanhas: "automatic_sales_campaigns + automatic_sales_queue",
      conversas: "conversations.last_outbound_at",
    },
    atividade: {
      pedidos_criados: pedidosCriados,
      notas_emitidas: autorizadas.length,
      clientes_novos: clientesNovos,
      conversas_atendidas: conversasAtendidas,
    },
    vendas: {
      total_cents: totalVendas,
      qtd: pedidosDoDia.length,
      por_cidade: [...porCidadeMapa.values()].sort((a, b) => b.total_cents - a.total_cents),
      por_forma_pagamento: [...porForma.entries()]
        .map(([chave, v]) => ({ chave, ...v }))
        .sort((a, b) => b.total_cents - a.total_cents),
    },
    mes_ate_agora: {
      total_cents: mesAteAgora.agregados.vendidoMes,
      qtd: mesAteAgora.agregados.qtdMes,
    },
    notas: {
      qtd: autorizadas.length,
      total_cents: notasTotal,
      impostos_cents: impostosCents,
      por_status: [...porStatus.entries()]
        .map(([status, v]) => ({ status, ...v }))
        .sort((a, b) => b.qtd - a.qtd),
      ...(impostosMotivo ? { impostos_motivo: impostosMotivo } : {}),
    },
    campanhas: {
      ativas: campanhasAtivas.length,
      por_cidade: [...porCidadeCampanha.values()].sort((a, b) => b.qtd - a.qtd),
      contatos_abordados_hoje: abordados,
      respostas_hoje: respostas,
    },
  };
}
