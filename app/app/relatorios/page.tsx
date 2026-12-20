import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { porFatias } from "@/lib/db/por-fatias";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  curvaABC,
  diasDoRelatorio,
  idsReportaveis,
  periodoDoRelatorio,
  TETO_DO_RELATORIO,
  vendasPorCliente,
  vendasPorProduto,
  vendasPorVendedor,
} from "@/lib/comercial/relatorios";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

import { RelatoriosClient, type RecorteDosProdutos } from "./_client";

export const dynamic = "force-dynamic";

/**
 * OS RELATÓRIOS COMERCIAIS (ATT.txt F5, sem B2B por decisão do dono).
 *
 * Por vendedor, por cliente, por produto + Curva ABC dos dois — tudo do dado
 * que existe (pedidos + itens). Margem, prazo médio e giro ficam de fora de
 * propósito: sem custo histórico, data de pagamento e movimentação, esses
 * números seriam inventados (ver lib/comercial/relatorios.ts).
 *
 * Sem entrada na sidebar (dobra 900px): chega-se pelos Pedidos e pelo ⌘K.
 * Exportação CSV que o Excel abre — sem dependência nova.
 */
export default async function RelatoriosPage({
  searchParams,
}: {
  searchParams: Promise<{ dias?: string }>;
}) {
  const user = await requireAuth();
  const t = (texto: string) => traduzir(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // O menu pede `manager`; a página não pedia nada. Relatório comercial é
  // visão de gestão — um `agent` digitando a URL via faturamento por vendedor.
  if (!user.is_platform_admin && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/app");
  }

  const dias = diasDoRelatorio((await searchParams).dias);
  const agoraMs = new Date().getTime();
  const { inicio, agora } = periodoDoRelatorio(agoraMs, dias);

  const supabase = await createClient();
  // Duas consultas em paralelo: a página de pedidos (teto 5.000, ordem por
  // created_at desc) e a contagem exata dos pedidos que CONTAM no relatório
  // (mesmo período, sem rascunho/cancelado) — o total real que o recorte exibe.
  const consultaPedidos = supabase
    .from("commercial_orders")
    .select("id, total_cents, status, created_at, vendedor_user_id, contact_id, cliente_nome")
    .eq("organization_id", activeOrg.orgId)
    .gte("created_at", inicio)
    .order("created_at", { ascending: false })
    .limit(TETO_DO_RELATORIO.pedidos);
  const consultaTotalReportaveis = supabase
    .from("commercial_orders")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", activeOrg.orgId)
    .gte("created_at", inicio)
    .not("status", "in", "(rascunho,cancelado)");
  const [{ data: pedidos }, { count: totalPedidosReportaveis }] = await Promise.all([
    consultaPedidos,
    consultaTotalReportaveis,
  ]);

  const vendas = ((pedidos ?? []) as unknown as {
    id: string;
    total_cents: number;
    status: string;
    created_at: string;
    vendedor_user_id: string | null;
    contact_id: string | null;
    cliente_nome: string;
  }[]).map((p) => ({ ...p, origem: "" }));

  // Nomes dos vendedores (poucos por org; um lookup cada — mesmo custo da
  // listagem de inbox, ver 0202).
  const idsVendedores = [...new Set(vendas.map((v) => v.vendedor_user_id).filter(Boolean))] as string[];
  const nomes: Record<string, string> = {};
  // D1-01: os itens do bloco “Por produto / Curva ABC” só podem vir de pedidos
  // que contam no relatório (mesma `contaNoRelatorio` de vendedor/cliente).
  // Rascunho e cancelado não entram na consulta de itens; o corte de 1.000 ids
  // continua valendo sobre os ids válidos, não sobre a lista crua.
  const idsValidos = idsReportaveis(vendas);
  const idsParaItens = idsValidos.slice(0, TETO_DO_RELATORIO.idsDeItens);

  // Os DOIS blocos de enriquecimento partem só de `vendas` e não dependem um
  // do outro, então saem juntos: serial era 2 estágios — até 50 idas ao GoTrue
  // (251ms por ida em produção, medido 2026-09-30) + uma query de itens
  // (182–225ms) — depois de já ter esperado os pedidos.
  const promessaNomes =
    idsVendedores.length > 0
      ? (async () => {
          const admin = createAdminClient();
          await Promise.all(
            idsVendedores.slice(0, 50).map(async (id) => {
              const { data } = await admin.auth.admin.getUserById(id);
              const meta = data?.user?.user_metadata as { full_name?: string; name?: string } | undefined;
              nomes[id] = meta?.full_name ?? meta?.name ?? data?.user?.email ?? "Equipe";
            }),
          );
        })()
      : Promise.resolve();
  const promessaItens =
    idsParaItens.length > 0
      ? supabase
          .from("commercial_order_items")
          .select("produto_nome, quantidade, subtotal_cents")
          .eq("organization_id", activeOrg.orgId)
          .in("order_id", idsParaItens)
          .limit(TETO_DO_RELATORIO.itens)
      : Promise.resolve(null);
  // Total REAL de itens dos ids válidos: contagem exata (`head: true`) em
  // fatias de 100 — sem `.in()` gigante. Se alguma fatia falhar, o total vira
  // null e o recorte não aparece (nunca um número estimado).
  const promessaTotalItens = porFatias<number>(idsValidos, async (fatia) => {
    const { count, error } = await supabase
      .from("commercial_order_items")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", activeOrg.orgId)
      .in("order_id", fatia);
    return {
      linhas: typeof count === "number" ? [count] : [],
      erro: error ?? undefined,
    };
  });

  const [, respItens, contagemDeItens] = await Promise.all([
    promessaNomes,
    promessaItens,
    promessaTotalItens,
  ]);
  let itens: { produto_nome: string; quantidade: number; subtotal_cents: number }[] = [];
  if (respItens) {
    itens = (respItens.data ?? []) as unknown as typeof itens;
  }
  const totalDeItensValidos =
    contagemDeItens.falhas === 0
      ? contagemDeItens.linhas.reduce((soma, n) => soma + n, 0)
      : null;

  const porVendedor = vendasPorVendedor(vendas, inicio, agora, nomes);
  const porCliente = vendasPorCliente(vendas, inicio, agora).slice(0, 20);
  const porProduto = vendasPorProduto(itens);
  const recorteProdutos: RecorteDosProdutos = {
    pedidosMostrados: idsParaItens.length,
    totalPedidos: typeof totalPedidosReportaveis === "number" ? totalPedidosReportaveis : null,
    idsValidos: idsValidos.length,
    itensMostrados: itens.length,
    totalItens: totalDeItensValidos,
  };

  return (
    <RelatoriosClient
      dias={dias}
      porVendedor={porVendedor}
      abcClientes={curvaABC(porCliente)}
      abcProdutos={curvaABC(porProduto)}
      recorteProdutos={recorteProdutos}
      textos={{
        titulo: t("Relatórios"),
        subtitulo: t("Vendas por vendedor, cliente e produto — com Curva ABC."),
        periodo: t("Período (dias)"),
        porVendedor: t("Por vendedor"),
        porCliente: t("Por cliente (top 20)"),
        porProduto: t("Por produto"),
        curvaAbc: t("Curva ABC"),
        classe: t("Classe"),
        qtd: t("Qtd"),
        total: t("Total"),
        ticket: t("Ticket"),
        exportar: t("Exportar CSV"),
        vazio: t("Sem vendas no período."),
        recortePedidos: t("pedidos em Por produto / Curva ABC"),
        recorteItens: t("itens em Por produto / Curva ABC"),
      }}
    />
  );
}
