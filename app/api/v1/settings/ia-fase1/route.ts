/**
 * GET|PATCH /api/v1/settings/ia-fase1 — flags por tenant da IA Fase 1 (O-01,
 * O-02, O-08). Default seguro: tudo desligado. Leitura: viewer+; escrita:
 * manager+ (requireRole revalidado no banco), auditada, sem PII. A escrita vai
 * pelo admin client porque `organizations` só tem policy de escrita de
 * platform admin — o gate é o `requireRole` e o filtro `eq("id", orgId)`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  carregarFlagsIaFase1,
  flagsIaFase1PatchSchema,
  lerFlagsIaFase1,
  mesclarFlagsNosSettings,
  type FlagsIaFase1,
} from "@/lib/ia-fase1/flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "settings_ia_fase1" });
  if (!authz.ok) return authz.response;
  const supabase = await createClient();
  const flags = await carregarFlagsIaFase1(supabase, authz.org.orgId);
  return ok(flags, { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "settings_ia_fase1" });
  if (!authz.ok) return authz.response;

  const parsed = flagsIaFase1PatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Flags inválidas.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  if (
    parsed.data.o01 === undefined &&
    parsed.data.o02 === undefined &&
    parsed.data.o08 === undefined
  ) {
    return fail("invalid_request", "Nada a alterar: envie ao menos uma flag.", 400, { requestId });
  }

  const admin = createAdminClient();
  const { data: orgRow, error: readErr } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (readErr) return fail("internal_error", "Não consegui ler a configuração agora.", 500, { requestId });
  if (!orgRow) return fail("not_found", "Organização não encontrada.", 404, { requestId });

  const atuais = lerFlagsIaFase1((orgRow as { settings?: unknown }).settings);
  const proximos: FlagsIaFase1 = {
    o01: parsed.data.o01 ?? atuais.o01,
    o02: parsed.data.o02 ?? atuais.o02,
    o08: parsed.data.o08 ?? atuais.o08,
  };
  const settings = mesclarFlagsNosSettings((orgRow as { settings?: unknown }).settings, proximos);

  const { error: updErr } = await admin
    .from("organizations")
    .update({ settings })
    .eq("id", authz.org.orgId);
  if (updErr) return fail("internal_error", "Não consegui salvar a configuração agora.", 500, { requestId });

  void audit({
    action: "ia_fase1.config_changed",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { flags: proximos },
  });

  return ok(proximos, { requestId });
}
