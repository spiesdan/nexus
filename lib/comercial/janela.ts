import type { SupabaseClient } from "@supabase/supabase-js";

import type { PedidoIntel } from "./inteligencia";

/**
 * JANELA DE VENDAS — carrega N linhas em rajadas paralelas, não uma a uma.
 *
 * O loop sequencial de 1000 em 1000 custava um roundtrip por página (11 idas
 * para 10 mil pedidos no dashboard — 10s de application-code medidos no
 * dev-server.log). Rajadas de 5 derrubam o muro para ~5 idas. Só leitura,
 * mesmo teto com corte documentado.
 *
 * A ordem é da MAIS RECENTE para a MAIS ANTIGA de propósito: o `limite` é uma
 * contagem de linhas, e quem fica de fora precisa ser o PASSADO, não o mês que
 * está na tela. Com a ordem antiga (crescente) um teto de 5 mil cortava o mês
 * corrente inteiro em qualquer org com mais de 5 mil pedidos na janela de 14
 * meses — o painel mostraria ~0 para hoje com a faixa de "período cortado"
 * embaixo. Decrescente torna o corte o que a UI promete: corte POR JANELA DE
 * DATA (sai o começo mais antigo) e não "as primeiras N linhas". Nenhum
 * agregador depende da ordem de chegada — série, totais, ranking e ciclo
 * somam/ordenam por si (ver lib/comercial/carteira.ts).
 */
export async function carregarJanelaDeVendas(
  supabase: SupabaseClient,
  orgId: string,
  inicioJanela: string,
  limite = 25000,
  pagina = 1000,
  rajada = 5,
): Promise<{ linhas: PedidoIntel[]; cortado: boolean }> {
  const linhas: PedidoIntel[] = [];
  let cortado = false;
  for (let base = 0; base < limite; base += pagina * rajada) {
    const pedidos = Array.from({ length: rajada }, (_, k) => {
      const de = base + k * pagina;
      return supabase
        .from("commercial_orders")
        .select("id, total_cents, status, origem, vendedor_user_id, contact_id, created_at")
        .eq("organization_id", orgId)
        .not("status", "in", "(rascunho,cancelado)")
        .gte("created_at", `${inicioJanela}T00:00:00Z`)
        .order("created_at", { ascending: false })
        .range(de, de + pagina - 1);
    });
    const resultados = await Promise.all(pedidos);
    let parou = false;
    for (const r of resultados) {
      if (r.error || !r.data || r.data.length === 0) {
        parou = true;
        break;
      }
      for (const p of r.data as unknown as PedidoIntel[]) linhas.push(p);
      if (r.data.length < pagina) parou = true;
    }
    if (parou) break;
    if (base + pagina * rajada >= limite) cortado = true;
  }
  return { linhas, cortado };
}

/**
 * ÚLTIMA COMPRA ANTES DE UMA DATA, por contato — só para os poucos clientes
 * que positivaram no mês sem histórico dentro da janela de 14 meses.
 *
 * Sem isto, um cliente que não comprava há 15 meses seria contado como "novo"
 * na positivação. A consulta recebe o mês de corte e devolve o último dia de
 * compra ANTERIOR a ele; contato sem linha volta como ausente = novo de fato.
 */
export async function carregarUltimasComprasAntes(
  supabase: SupabaseClient,
  orgId: string,
  contactIds: string[],
  antesDe: string,
  porLote = 80,
): Promise<Map<string, string>> {
  const LIMITE = 2000;
  const ultima = new Map<string, string>();
  const ids = [...new Set(contactIds)];
  for (let i = 0; i < ids.length; i += porLote) {
    const lote = ids.slice(i, i + porLote);
    const { data } = await supabase
      .from("commercial_orders")
      .select("contact_id, created_at, status")
      .eq("organization_id", orgId)
      .not("status", "in", "(rascunho,cancelado)")
      .in("contact_id", lote)
      .lt("created_at", `${antesDe}T00:00:00Z`)
      .order("created_at", { ascending: false })
      .limit(LIMITE);
    const linhas = (data ?? []) as { contact_id: string | null; created_at: string }[];
    for (const linha of linhas) {
      const id = linha.contact_id;
      if (!id) continue;
      const dia = linha.created_at.slice(0, 10);
      const atual = ultima.get(id);
      if (!atual || atual < dia) ultima.set(id, dia);
    }

    // Lote no teto = a consulta pode ter cortado o histórico de um cliente
    // com muitos pedidos e escondido a última compra de outro. Quem apareceu
    // no resultado já está correto (a ordem é desc, a primeira linha de cada
    // contato é a mais nova); só os ausentes precisam de consulta individual.
    if (linhas.length === LIMITE) {
      for (const id of lote) {
        if (ultima.has(id)) continue;
        const { data: uma } = await supabase
          .from("commercial_orders")
          .select("created_at")
          .eq("organization_id", orgId)
          .eq("contact_id", id)
          .not("status", "in", "(rascunho,cancelado)")
          .lt("created_at", `${antesDe}T00:00:00Z`)
          .order("created_at", { ascending: false })
          .limit(1);
        const dia = (uma?.[0] as { created_at?: string } | undefined)?.created_at?.slice(0, 10);
        if (dia) ultima.set(id, dia);
      }
    }
  }
  return ultima;
}
