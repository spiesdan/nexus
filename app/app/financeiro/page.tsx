import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { ROLE_RANK } from "@/lib/auth/types";

import { FinanceiroClient } from "./_client";

export const dynamic = "force-dynamic";

const ABAS_CONHECIDAS = [
  "recebiveis",
  "pagar",
  "cobrancas",
  "conciliacao",
  "fluxo",
  "titulos",
  "configuracoes",
];

/**
 * FINANCEIRO — contas a receber como entidade (0233).
 *
 * Sem sidebar de propósito (doutrina da dobra, como Faturamento): a porta é o
 * ⌘K e os links (pedido, cliente, Indicadores). `?aba=` escolhe a aba na
 * montagem — é assim que a busca global e o redirect de /app/titulos chegam
 * na aba Títulos; `?busca=` nasce com o filtro aplicado.
 */
export default async function FinanceiroPage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string; busca?: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const podeRegistrar = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  const { aba, busca } = await searchParams;
  const abaInicial = aba && ABAS_CONHECIDAS.includes(aba) ? aba : undefined;

  // As condições vêm do servidor: a mesma tabela que o novo pedido consome.
  const supabase = await createClient();
  const { data: condicoes } = await supabase
    .from("commercial_payment_methods")
    .select("id, nome, dias_prazo, ativo")
    .eq("organization_id", activeOrg.orgId)
    .eq("tipo", "prazo")
    .eq("ativo", true)
    .order("nome");
  return (
    // `key` nas query params: mudou a URL (aba da busca global, redirect de
    // /app/titulos), o cliente remonta com o estado inicial certo — o
    // `useState` da aba só vale na montagem.
    <FinanceiroClient
      key={`${abaInicial ?? ""}|${busca ?? ""}`}
      podeRegistrar={podeRegistrar}
      abaInicial={abaInicial}
      buscaInicial={busca}
      condicoes={(condicoes ?? []) as { id: string; nome: string; dias_prazo: number | null; ativo: boolean }[]}
    />
  );
}
