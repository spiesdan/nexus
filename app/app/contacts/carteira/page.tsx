import { lerFiltrosDaCarteira } from "@/lib/contacts/carteira";

import { CarteiraClient } from "./_client";

export const dynamic = "force-dynamic";

/**
 * Carteira de Clientes: lista operacional por cidade/UF (rota), status rápido
 * e próxima ação. Os filtros vivem em `searchParams` para o link compartilhado
 * e o reload reproduzirem o mesmo recorte.
 */
export default async function CarteiraDeClientesPage({
  searchParams,
}: {
  searchParams: Promise<{
    busca?: string | string[];
    cidade?: string | string[];
    uf?: string | string[];
    status?: string | string[];
    acao?: string | string[];
    agrupar?: string | string[];
  }>;
}) {
  const params = await searchParams;
  return <CarteiraClient inicial={lerFiltrosDaCarteira(params)} />;
}
