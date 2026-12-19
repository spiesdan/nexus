/**
 * GET /api/v1/titulos — contas a receber derivadas dos pedidos (leitura: viewer+).
 *
 * Sem tabela própria de propósito: o título é a parcela do pedido faturado
 * (`calcularParcelas` sobre a condição de pagamento). Quando a condição não
 * gera parcelas, o vencimento é a emissão (à vista) — documentado na linha,
 * nunca adivinhado. Baixa de verdade (pago/não-pago) é fase futura com tabela
 * própria; hoje a situação é vencido x a vencer pela data.
 *
 * ─── O meta aditivo de 18/12/2026 (D1-02) ──────────────────────────────────
 *
 * Os cartões "Vencido / A vencer / Recebido" da aba Títulos eram somados no
 * cliente sobre a LISTA filtrada e cortada em 2.000 pedidos: `situacao` e
 * `busca` mudavam os cartões, e acima do corte o número ficava menor em
 * silêncio. Agora o servidor devolve `meta.kpis` calculado sobre os pedidos
 * elegíveis da ORGANIZAÇÃO (faturado/expedido/entregue), ignorando busca e
 * situação; `total_pedidos_org` e `kpis_incompletos` dizem se a base passou do
 * teto de 2.000 da varredura (decisão aprovada pelo Produto: acima disso a UI
 * avisa que os valores podem estar incompletos). `total_pedidos` e `truncado`
 * são o corte da LISTA sob a busca atual. Nenhum cálculo de parcela,
 * vencimento ou situação muda, e "Recebido" lê só `commercial_titulo_baixas`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { porFatias } from "@/lib/db/por-fatias";
import { calcularParcelas } from "@/lib/schemas/pedidos";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export interface Titulo {
  order_id: string;
  numero: number;
  cliente_nome: string;
  parcela: number;
  de: number;
  vencimento: string;
  valor_cents: number;
  situacao: "vencido" | "a_vencer";
  condicao_pagamento: string | null;
  avista: boolean;
  baixado_em: string | null;
}

export interface TitulosKpis {
  vencido_cents: number;
  a_vencer_cents: number;
  recebido_cents: number;
}

export interface TitulosMeta extends Record<string, unknown> {
  total_pedidos: number;
  pedidos_carregados: number;
  truncado: boolean;
  total_pedidos_org: number;
  kpis_incompletos: boolean;
  kpis: TitulosKpis;
  kpis_escopo: "todos";
}

const TITULOS_STATUS = ["faturado", "expedido", "entregue"];
/** Teto da lista (contrato atual) e teto declarado da base dos KPIs. */
const TETO_DA_LISTA = 2000;
const TETO_DA_BASE_DOS_KPIS = 2000;
const TAMANHO_DA_PAGINA_DE_KPIS = 1000;

interface PedidoKpi {
  id: string;
  total_cents: number;
  condicao_pagamento: string | null;
  created_at: string;
}

interface LinhaDaPagina extends PedidoKpi {
  numero: number;
  cliente_nome: string;
}

type MapaDeBaixas = Map<string, string | null>;

const chaveDaBaixa = (orderId: string, parcelaN: number) => `${orderId}#${parcelaN}`;

/**
 * Busca as baixas de uma lista de pedidos em fatias de 100 (`porFatias`): o
 * `.in("order_id", ids)` com até 2.000 UUIDs estourava o limite de URL do
 * PostgREST (414). Qualquer fatia com erro invalida o conjunto inteiro — não
 * devolvemos KPI/lista com baixa faltando em silêncio.
 */
async function lerBaixasEmFatias(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  ids: string[],
): Promise<{ ok: true; mapa: MapaDeBaixas } | { ok: false }> {
  if (ids.length === 0) return { ok: true, mapa: new Map() };
  const { linhas, falhas } = await porFatias(ids, async (fatia) => {
    const { data, error } = await supabase
      .from("commercial_titulo_baixas")
      .select("order_id, parcela_n, baixado_em")
      .eq("organization_id", organizationId)
      .in("order_id", fatia);
    return {
      linhas: (data ?? []) as { order_id: string; parcela_n: number; baixado_em: string | null }[],
      erro: error ?? undefined,
    };
  });
  if (falhas > 0) return { ok: false };
  const mapa: MapaDeBaixas = new Map();
  for (const b of linhas) mapa.set(chaveDaBaixa(b.order_id, b.parcela_n), b.baixado_em);
  return { ok: true, mapa };
}

/**
 * Os primeiros 2.000 pedidos elegíveis da org em ordem estável de `id` — base
 * declarada dos KPIs. Pagina de 1.000 em 1.000 via `.range`: pedir 2.000 numa
 * consulta só não garante que o servidor entregue tudo, e a ordem por `id`
 * torna o recorte reproduzível. Sem teto além desse: acima de 2.000 a base é
 * declaradamente incompleta (`kpis_incompletos`) em vez de fingir total.
 */
async function lerPedidosParaKpis(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
): Promise<{ ok: true; pedidos: PedidoKpi[] } | { ok: false }> {
  const pedidos: PedidoKpi[] = [];
  for (
    let de = 0;
    de < TETO_DA_BASE_DOS_KPIS;
    de += TAMANHO_DA_PAGINA_DE_KPIS
  ) {
    const { data, error } = await supabase
      .from("commercial_orders")
      .select("id, total_cents, condicao_pagamento, created_at")
      .eq("organization_id", organizationId)
      .in("status", TITULOS_STATUS)
      .order("id", { ascending: true })
      .range(de, de + TAMANHO_DA_PAGINA_DE_KPIS - 1);
    if (error) return { ok: false };
    const lote = (data ?? []) as PedidoKpi[];
    pedidos.push(...lote);
    if (lote.length < TAMANHO_DA_PAGINA_DE_KPIS) break;
  }
  return { ok: true, pedidos };
}

async function contarPedidosElegiveis(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  busca: string,
): Promise<{ ok: true; total: number } | { ok: false }> {
  let q = supabase
    .from("commercial_orders")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .in("status", TITULOS_STATUS);
  if (busca !== "") {
    q = /^\d+$/.test(busca)
      ? q.eq("numero", Number(busca))
      : q.ilike("cliente_nome", `%${busca}%`);
  }
  const { count, error } = await q;
  if (error) return { ok: false };
  return { ok: true, total: count ?? 0 };
}

function calcularKpis(
  pedidos: readonly PedidoKpi[],
  baixas: MapaDeBaixas,
  hoje: string,
): TitulosKpis {
  let vencido_cents = 0;
  let a_vencer_cents = 0;
  let recebido_cents = 0;
  for (const pedido of pedidos) {
    const parcelas = calcularParcelas(pedido.total_cents, pedido.condicao_pagamento);
    const lista =
      parcelas.length === 0
        ? [{ n: 1, vencimento: pedido.created_at.slice(0, 10), valor_cents: pedido.total_cents }]
        : parcelas;
    for (const parcela of lista) {
      if (baixas.has(chaveDaBaixa(pedido.id, parcela.n))) {
        recebido_cents += parcela.valor_cents;
      } else if (parcela.vencimento < hoje) {
        vencido_cents += parcela.valor_cents;
      } else {
        a_vencer_cents += parcela.valor_cents;
      }
    }
  }
  return { vencido_cents, a_vencer_cents, recebido_cents };
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "commercial_orders" });
  if (!authz.ok) return authz.response;

  const situacao = req.nextUrl.searchParams.get("situacao")?.trim() ?? "";
  if (situacao !== "" && situacao !== "vencido" && situacao !== "a_vencer") {
    return fail("validation_failed", "situacao aceita: vencido, a_vencer.", 422, { requestId });
  }
  // A busca da Global Search (§17): casa por cliente ou pelo NÚMERO do pedido.
  // Só dígitos → `numero` exato (é o que se digita ao procurar o pedido "1237");
  // qualquer outro termo → `cliente_nome` ilike, o mesmo vocabulário da tela.
  // Sem `.or()` combinado de propósito: o ilike do PostgREST em or-queue
  // quebra com vírgula no termo, e dois ramos separados não têm essa boca.
  const busca = req.nextUrl.searchParams.get("busca")?.trim() ?? "";

  const hoje = new Date().toISOString().slice(0, 10);
  const supabase = await createClient();

  // ─── Lista sob a busca/situação atuais (contrato preservado) ──────────────
  let q = supabase
    .from("commercial_orders")
    .select("id, numero, cliente_nome, total_cents, condicao_pagamento, created_at")
    .eq("organization_id", authz.org.orgId)
    .in("status", TITULOS_STATUS)
    .order("created_at", { ascending: false });
  if (busca !== "") {
    q = /^\d+$/.test(busca)
      ? q.eq("numero", Number(busca))
      : q.ilike("cliente_nome", `%${busca}%`);
  }
  const { data, error } = await q.order("id", { ascending: false }).limit(TETO_DA_LISTA);
  if (error) return fail("internal_error", "Erro ao ler os pedidos.", 500, { requestId });

  const pedidosDaPagina = (data ?? []) as LinhaDaPagina[];

  // ─── Totais reais: lista (com busca) e base dos KPIs (org inteira) ─────────
  const totalDaBusca = await contarPedidosElegiveis(supabase, authz.org.orgId, busca);
  if (!totalDaBusca.ok) {
    return fail("internal_error", "Erro ao contar os pedidos.", 500, { requestId });
  }
  const totalDaOrg = await contarPedidosElegiveis(supabase, authz.org.orgId, "");
  if (!totalDaOrg.ok) {
    return fail("internal_error", "Erro ao contar os pedidos.", 500, { requestId });
  }

  const varreduraDosKpis = await lerPedidosParaKpis(supabase, authz.org.orgId);
  if (!varreduraDosKpis.ok) {
    return fail("internal_error", "Erro ao ler os pedidos dos indicadores.", 500, { requestId });
  }

  // Baixas da página + da varredura dos KPIs numa consulta única por fatias:
  // a página pode conter pedido fora do recorte por `id` dos KPIs, então os
  // dois conjuntos entram na união; nenhum `.in` gigante vai para a URL.
  const idsParaBaixas = [
    ...new Set([
      ...pedidosDaPagina.map((p) => p.id),
      ...varreduraDosKpis.pedidos.map((p) => p.id),
    ]),
  ];
  const baixas = await lerBaixasEmFatias(supabase, authz.org.orgId, idsParaBaixas);
  if (!baixas.ok) {
    return fail("internal_error", "Erro ao ler as baixas.", 500, { requestId });
  }

  const titulos: Titulo[] = [];
  for (const p of pedidosDaPagina) {
    const baixaDe = (orderId: string, parcela: number): string | null =>
      baixas.mapa.get(chaveDaBaixa(orderId, parcela)) ?? null;
    const parcelas = calcularParcelas(p.total_cents, p.condicao_pagamento);
    if (parcelas.length === 0) {
      const vencimento = p.created_at.slice(0, 10);
      const sit = vencimento < hoje ? "vencido" : "a_vencer";
      if (!situacao || situacao === sit) {
        titulos.push({
          order_id: p.id, numero: p.numero, cliente_nome: p.cliente_nome,
          parcela: 1, de: 1, vencimento, valor_cents: p.total_cents, situacao: sit,
          condicao_pagamento: p.condicao_pagamento, avista: true, baixado_em: baixaDe(p.id, 1),
        });
      }
      continue;
    }
    parcelas.forEach((pa) => {
      const sit = pa.vencimento < hoje ? "vencido" : "a_vencer";
      if (situacao && situacao !== sit) return;
      titulos.push({
        order_id: p.id, numero: p.numero, cliente_nome: p.cliente_nome,
        parcela: pa.n, de: parcelas.length, vencimento: pa.vencimento, valor_cents: pa.valor_cents,
        situacao: sit as Titulo["situacao"], condicao_pagamento: p.condicao_pagamento, avista: false,
        baixado_em: baixaDe(p.id, pa.n),
      });
    });
  }

  const kpis = calcularKpis(varreduraDosKpis.pedidos, baixas.mapa, hoje);
  const pedidos_carregados = pedidosDaPagina.length;
  const meta: TitulosMeta = {
    total_pedidos: totalDaBusca.total,
    pedidos_carregados,
    truncado: totalDaBusca.total > pedidos_carregados,
    total_pedidos_org: totalDaOrg.total,
    kpis_incompletos: totalDaOrg.total > TETO_DA_BASE_DOS_KPIS,
    kpis,
    kpis_escopo: "todos",
  };

  return ok(titulos, { requestId, meta });
}
