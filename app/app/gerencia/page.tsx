/**
 * /app/gerencia — Gerência · Fase 1 (placeholder mínimo do dono do CNPJ).
 *
 * Server component que usa o MESMO gate da rota (`requireOrgOwner`):
 *  - 401 sem sessão → /login;
 *  - não-dono, platform_admin sem posse, sem org, erro da RPC ou MFA em dívida
 *    → redirect /app (fail-closed) SEM carregar dado; o gate audita
 *    `authz.denied` (not_org_owner/mfa_required/owner_check_error);
 *  - dono com MFA ok vê só o placeholder (dados são Fase 2) e o acesso é
 *    auditado como `gerencia.acesso_permitido`.
 */
import { redirect } from "next/navigation";

import { requireOrgOwner } from "@/lib/auth/require-org-owner";

export const dynamic = "force-dynamic";

export default async function GerenciaPage() {
  const authz = await requireOrgOwner({ resource: "gerencia" });
  if (!authz.ok) {
    if (authz.response.status === 401) redirect("/login");
    redirect("/app");
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-medium">Gerência</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Área do responsável da organização. Os indicadores da Gerência entram na próxima fase.
      </p>
    </main>
  );
}
