import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";

import { IndicadoresPainel } from "./indicadores/_pagina";

export const dynamic = "force-dynamic";

/**
 * A PORTA DE ENTRADA É O PAINEL DE INDICADORES.
 *
 * `/app` monta o mesmo componente de `/app/indicadores` — sem redirect, para
 * o endereço continuar `/app`. A home antiga (`_home.tsx`) deixa de ser rota.
 *
 * As duas guardas de casca ficam AQUI, antes do painel: entregador vai para a
 * rota (não tem painel) e usuário sem organização vai para o Inbox. Sem a
 * segunda, o `IndicadoresPainel` redirecionaria para `/app` e criaria loop.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string; vendedor?: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app/inbox");
  if (activeOrg.motorista) redirect("/app/expedicao");

  return <IndicadoresPainel searchParams={searchParams} />;
}
