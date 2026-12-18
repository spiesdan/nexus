import type { SupabaseClient } from "@supabase/supabase-js";

import { lerEmPaginas, PAGINA_DO_POSTGREST } from "@/lib/db/paginas";
import { COLUNAS_DO_PRODUTO, type Produto } from "@/lib/schemas/produtos";

/**
 * O CATÁLOGO DO CRIADOR DE PEDIDO EM BLOCOS — o PostgREST corta cada leitura
 * em 1.000 linhas mesmo quando o cliente pede `.limit(2000)`.
 *
 * A instalação real tem 1.132 produtos ativos: "VERDINHA" mora nas posições
 * 1.128–1.130 (ordem por nome) e ficava fora do primeiro corte, sem erro e sem
 * aviso. A leitura em páginas (`range` + ordem estável por nome e id) traz o
 * catálogo inteiro até o teto, e a busca remota cobre o que ficar além dele.
 */
export const TETO_DO_CATALOGO_DO_PEDIDO = 2000;

export interface CatalogoDoPedido {
  produtos: Produto[];
  /** A organização tem mais produtos ativos que o teto — a busca remota cobre. */
  truncado: boolean;
  /** Erro de leitura (ou corte acima do teto); o chamador decide o aviso. */
  erro: string | null;
}

export async function carregarCatalogoDoPedido(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<CatalogoDoPedido> {
  const { linhas, erro } = await lerEmPaginas<Produto>(
    (de, ate) =>
      supabase
        .from("catalog_products")
        .select(COLUNAS_DO_PRODUTO)
        .eq("organization_id", organizationId)
        .eq("ativo", true)
        // Ordem estável entre páginas: `range` sem desempate pode repetir ou
        // pular uma linha enquanto o banco reordena os empatados por nome.
        .order("nome")
        .order("id")
        .range(de, ate),
    { tamanho: PAGINA_DO_POSTGREST, teto: TETO_DO_CATALOGO_DO_PEDIDO },
  );
  const acimaDoTeto = linhas.length > TETO_DO_CATALOGO_DO_PEDIDO;
  return {
    produtos: linhas.slice(0, TETO_DO_CATALOGO_DO_PEDIDO),
    truncado: acimaDoTeto || (erro?.message.startsWith("acima de") ?? false),
    erro: erro?.message ?? null,
  };
}
