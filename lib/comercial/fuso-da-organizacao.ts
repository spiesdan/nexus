/**
 * O fuso da organização para as contas de DIA do comercial.
 *
 * `historicoDeCompra` deriva o dia de cada pedido do `created_at` no fuso
 * recebido. Quem chama de uma rota precisa do MESMO fuso que a tela usa para
 * dizer "hoje" — `organizations.timezone`, a mesma fonte de
 * `lib/agent-engine/agent/fuso-da-org.ts` e do `/api/v1/home/mes`.
 *
 * Leitura TOLERANTE de propósito: fuso ausente ou que o `Intl` recusa cai em
 * São Paulo (o mesmo default da coluna em `baseline.sql`). Uma conta de dia
 * nunca pode derrubar a lista por causa de um acento no campo de configuração.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";

export async function fusoDaOrganizacaoNoBanco(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<string> {
  const { data } = await supabase
    .from("organizations")
    .select("timezone")
    .eq("id", organizationId)
    .maybeSingle();
  const bruto = ((data as { timezone?: string | null } | null)?.timezone ?? "").trim();
  return bruto !== "" && fusoValido(bruto) ? bruto : FUSO_PADRAO;
}
