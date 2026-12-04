/**
 * GET  /api/v1/fleet — frota da organização ativa (veículos + motoristas +
 * aliases + grafias não vinculadas).
 *
 * Uma chamada só porque a tela de distribuição precisa das DUAS listas ao mesmo
 * tempo: escolher veículo sem o motorista (ou o contrário) não fecha a
 * distribuição. As rotas individuais existem para o cadastro (CRUD).
 *
 * P1-4: `grafias_nao_vinculadas` é a fila de revisão humana. A RPC agrupa
 * `shipments.motorista_nome` pelo índice `(organization_id, motorista_nome)` e
 * aplica LIMIT; a chave normalizada só agrupa, nunca funde cadastros.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  COLUNAS_DO_ALIAS,
  COLUNAS_DO_MOTORISTA,
  COLUNAS_DO_VEICULO,
  type AliasDeMotorista,
  type GrafiaNaoVinculada,
} from "@/lib/schemas/frota";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Default 50, teto 200 — a mesma faixa que a RPC aplica no banco. */
function limiteDaRevisao(req: NextRequest): number {
  const texto = req.nextUrl.searchParams.get("limite");
  if (!texto) return 50;
  const bruto = Number(texto);
  if (!Number.isFinite(bruto)) return 50;
  return Math.min(200, Math.max(1, Math.trunc(bruto)));
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "fleet_vehicles" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const [veiculos, motoristas, aliases, grafias] = await Promise.all([
    supabase
      .from("fleet_vehicles")
      .select(COLUNAS_DO_VEICULO)
      .eq("organization_id", authz.org.orgId)
      .order("ativo", { ascending: false })
      .order("placa"),
    supabase
      .from("fleet_drivers")
      .select(COLUNAS_DO_MOTORISTA)
      .eq("organization_id", authz.org.orgId)
      .order("ativo", { ascending: false })
      .order("nome"),
    supabase
      .from("fleet_driver_aliases")
      .select(COLUNAS_DO_ALIAS)
      .eq("organization_id", authz.org.orgId)
      .order("updated_at", { ascending: false }),
    supabase.rpc("fn_frota_grafias_nao_vinculadas", {
      p_org: authz.org.orgId,
      p_limite: limiteDaRevisao(req),
    }),
  ]);

  if (veiculos.error || motoristas.error || aliases.error || grafias.error) {
    return fail("internal_error", "Erro ao listar a frota.", 500, { requestId });
  }

  const aliasesDaOrg = ((aliases.data ?? []) as unknown as Array<
    Omit<AliasDeMotorista, "ignorado">
  >).map((a) => ({ ...a, ignorado: a.driver_id === null }));
  const grafiasNaoVinculadas = (
    (grafias.data ?? []) as unknown as Array<Omit<GrafiaNaoVinculada, "contagem"> & { contagem: number | string }>
  ).map((g) => ({ ...g, contagem: Number(g.contagem) }));

  return ok(
    {
      veiculos: veiculos.data ?? [],
      motoristas: motoristas.data ?? [],
      aliases: aliasesDaOrg,
      grafias_nao_vinculadas: grafiasNaoVinculadas,
    },
    { requestId },
  );
}
