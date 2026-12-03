import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

/**
 * HOME — abre o painel de Indicadores.
 *
 * A tela antiga (saudação, quatro KPIs e atalhos) saiu da entrada por decisão
 * do dono: `/app` agora cai em `/app/indicadores`, que mostra o mesmo mês com o
 * painel completo. Nada de cálculo novo aqui — a rota de destino é a fonte.
 *
 * O entregador continua indo para a rota dele, e quem está sem organização
 * ativa segue para o Inbox, como antes.
 */
export default async function HomePage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app/inbox");
  if (activeOrg.motorista) redirect("/app/expedicao");
  redirect("/app/indicadores");
}
