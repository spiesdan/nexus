/**
 * POST /api/v1/fleet/driver-aliases — a revisão humana das grafias (P1-4).
 *
 * Três decisões, nenhuma automática:
 *   - `vincular`: a grafia passa a apontar para um motorista da frota;
 *   - `criar_motorista`: nasce o motorista a partir da grafia (e o alias);
 *   - `ignorar`: a grafia fica no legado e sai da fila (driver_id NULL).
 *
 * Nenhuma linha de `shipments` ou `fleet_drivers` é reescrita. A chave
 * normalizada só agrupa; o vínculo é ato de manager+ e fica no audit.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { chaveDaGrafia, grafiaDeExibicao } from "@/lib/frota/grafia";
import {
  aliasCreateSchema,
  COLUNAS_DO_ALIAS,
  motoristaCreateSchema,
  type AliasDeMotorista,
} from "@/lib/schemas/frota";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ACAO_DO_AUDIT = {
  vincular: "fleet.driver_alias.linked",
  criar_motorista: "fleet.driver_alias.driver_created",
  ignorar: "fleet.driver_alias.ignored",
} as const;

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "fleet_drivers" });
  if (!authz.ok) return authz.response;

  const parsed = aliasCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const { acao, grafia } = parsed.data;
  const chave = chaveDaGrafia(grafia);
  if (!chave) {
    return fail("validation_failed", "Grafia sem letras ou números.", 422, {
      requestId,
      details: { grafia: ["Informe uma grafia com letras ou números."] },
    });
  }

  const supabase = await createClient();
  let driverId: string | null = null;
  let criouMotorista = false;

  if (acao === "vincular") {
    const { data: motorista } = await supabase
      .from("fleet_drivers")
      .select("id")
      .eq("id", parsed.data.driver_id)
      .eq("organization_id", authz.org.orgId)
      .maybeSingle();
    if (!motorista) {
      return fail("validation_failed", "Motorista não encontrado nesta organização.", 422, {
        requestId,
        details: { driver_id: ["Escolha um motorista da frota desta organização."] },
      });
    }
    driverId = parsed.data.driver_id;
  }

  if (acao === "criar_motorista") {
    const motorista = motoristaCreateSchema.safeParse({
      nome: parsed.data.nome ?? grafiaDeExibicao(grafia),
      telefone: parsed.data.telefone ?? null,
      capacidade_jornada_min: parsed.data.capacidade_jornada_min,
    });
    if (!motorista.success) {
      return fail("validation_failed", "Dados do motorista inválidos.", 422, {
        requestId,
        details: motorista.error.flatten().fieldErrors as Record<string, unknown>,
      });
    }
    const { data: novo, error: erroMotorista } = await supabase
      .from("fleet_drivers")
      .insert({ ...motorista.data, organization_id: authz.org.orgId })
      .select("id")
      .single();
    if (erroMotorista || !novo) {
      return fail("internal_error", "Erro ao criar o motorista a partir da grafia.", 500, {
        requestId,
      });
    }
    driverId = novo.id;
    criouMotorista = true;
  }

  // Ignorar = linha persistida com driver_id NULL; a unique (org, chave) faz a
  // decisão substituir uma anterior, sem duplicar a mesma grafia.
  const agora = new Date().toISOString();
  const { data: alias, error: erroAlias } = await supabase
    .from("fleet_driver_aliases")
    .upsert(
      {
        organization_id: authz.org.orgId,
        driver_id: driverId,
        grafia: grafiaDeExibicao(grafia),
        chave_normalizada: chave,
        created_by: authz.user.id,
        updated_at: agora,
      },
      { onConflict: "organization_id,chave_normalizada" },
    )
    .select(COLUNAS_DO_ALIAS)
    .single();

  if (erroAlias || !alias) {
    // Compensação: o motorista criado nesta chamada não fica órfão se o alias
    // falhar. O alias é a razão de ele existir.
    if (criouMotorista && driverId) {
      await supabase
        .from("fleet_drivers")
        .delete()
        .eq("id", driverId)
        .eq("organization_id", authz.org.orgId);
    }
    return fail("internal_error", "Erro ao gravar a decisão da grafia.", 500, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: ACAO_DO_AUDIT[acao],
    resourceType: "fleet_driver_aliases",
    resourceId: alias.id,
    requestId,
    metadata: {
      grafia: alias.grafia,
      chave_normalizada: alias.chave_normalizada,
      driver_id: alias.driver_id,
    },
  });

  return ok({ ...(alias as unknown as AliasDeMotorista), ignorado: alias.driver_id === null }, { requestId });
}
