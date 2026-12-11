import { redirect } from "next/navigation";

import { PaginaDeConfiguracao } from "@/components/nexus-ui/layout/PaginaDeConfiguracao";
import { ROLE_RANK } from "@/lib/auth/types";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { RelatorioDiarioCard } from "./_card";

export const dynamic = "force-dynamic";

/**
 * CONFIGURAÇÕES → RELATÓRIOS — a porta do relatório diário das 18:00.
 *
 * O envio entrou na 4.3.0 (`app/api/v1/cron/relatorio-diario`) e lê
 * `organizations.settings.relatorio_diario`. Sem uma tela, a única forma de
 * ligar era UPDATE no Postgres, e a instalação nova ficava com o recurso
 * invisível. A configuração toda mora no card; esta página é a moldura.
 *
 * Gate admin: o PATCH recusa quem não é admin, e o dado é o telefone do dono.
 * Mostrar a tela a um manager só para receber 403 ao salvar seria um beco.
 */
export default async function RelatoriosSettingsPage() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");
  if (!user.is_platform_admin && ROLE_RANK[org.role] < ROLE_RANK.admin) {
    redirect("/403");
  }

  // O fuso é COLUNA da organização, não `settings`. O card só o exibe; a hora
  // é fixa em 18:00 e quem a aplica é o cron, no fuso que está aqui.
  const supabase = await createClient();
  const { data } = await supabase
    .from("organizations")
    .select("timezone")
    .eq("id", org.orgId)
    .maybeSingle();
  const fuso = (data as { timezone?: string | null } | null)?.timezone ?? null;

  const idioma = user.idioma;

  return (
    <PaginaDeConfiguracao
      titulo={traduzir("Relatórios", idioma)}
      descricao={traduzir(
        "O resumo do dia que chega no WhatsApp de quem você escolher.",
        idioma,
      )}
    >
      <div className="max-w-3xl">
        <RelatorioDiarioCard fuso={fuso} />
      </div>
    </PaginaDeConfiguracao>
  );
}
