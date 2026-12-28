/**
 * /app/gerencia — Gerência · Fase 1 (placeholder mínimo do dono do CNPJ).
 *
 * Server component: requireAuth → resolveActiveOrg → RPC fn_is_org_owner no
 * client de sessão. Não-dono (inclusive platform_admin sem posse) recebe
 * redirect para /app SEM carregar dado; dono vê só o placeholder (dados são
 * Fase 2). Nenhum dado de negócio é lido aqui.
 */
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function GerenciaPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_is_org_owner", { p_org: activeOrg.orgId });
  if (error || data !== true) redirect("/app");

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-medium">Gerência</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Área do responsável da organização. Os indicadores da Gerência entram na próxima fase.
      </p>
    </main>
  );
}
