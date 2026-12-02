import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { sessaoDeEnvioValida } from "@/lib/channels";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET  /api/v1/settings/orcamento-pdf — qual sessão envia o PDF (manager+).
 * PATCH — grava `organizations.settings.orcamento_pdf.channel_session_id`.
 *
 * Decisão do dono (01/12/2026): o número que envia o orçamento é escolhido na
 * configuração da organização e mora no JSONB `settings` — sem migration. A
 * escrita exige `manager`, como routing; o merge é NÃO destrutivo (preserva
 * branding, pdf_nome e o resto) e a sessão é validada contra a organização e
 * contra `archived_at` na hora de salvar.
 *
 * O UPDATE vai pelo admin client: a única policy de escrita de `organizations`
 * é de platform_admin (ver settings/routing), então o client de sessão casaria
 * zero linhas e devolveria sucesso. O gate é o requireRole acima.
 */
export const dynamic = "force-dynamic";

const patchSchema = z.object({
  channel_session_id: z.string().uuid().nullable(),
});

function idConfigurado(settings: Record<string, unknown> | null): string | null {
  const config = settings?.orcamento_pdf as { channel_session_id?: unknown } | undefined;
  return config && typeof config.channel_session_id === "string"
    ? config.channel_session_id
    : null;
}

interface LeituraDeSettings {
  settings: Record<string, unknown>;
  /** Não-nulo = a leitura falhou; NUNCA trate como "sem configuração". */
  error: string | null;
}

async function lerSettings(orgId: string): Promise<LeituraDeSettings> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (error) return { settings: {}, error: error.message };
  return {
    settings: ((data as unknown as { settings: Record<string, unknown> | null } | null)
      ?.settings ?? {}) as Record<string, unknown>,
    error: null,
  };
}

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", {
    requestId,
    resource: "settings_orcamento_pdf",
  });
  if (!authz.ok) return authz.response;

  const leitura = await lerSettings(authz.org.orgId);
  // Leitura que falhou NÃO é "sem configuração": devolver null aqui faria a
  // tela mostrar "desconectado" num erro transitório.
  if (leitura.error) {
    return fail("internal_error", "Erro ao ler a configuração.", 500, { requestId });
  }
  const configurado = idConfigurado(leitura.settings);
  // GET só devolve uma sessão que ainda SERVE como número de envio; uma
  // configuração quebrada aparece como ausente para a tela reconfigurar.
  const valida = configurado
    ? await sessaoDeEnvioValida(createAdminClient(), authz.org.orgId, configurado)
    : null;
  return ok(
    { orcamento_pdf: { channel_session_id: valida ? valida.id : null } },
    { requestId },
  );
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", {
    requestId,
    resource: "settings_orcamento_pdf",
  });
  if (!authz.ok) return authz.response;

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  // A LEITURA VEM ANTES DO UPDATE. Se falhar, o merge não tem base e gravar
  // `{orcamento_pdf}` sozinho apagaria branding/pdf_nome/IA do tenant.
  const leitura = await lerSettings(authz.org.orgId);
  if (leitura.error) {
    return fail("internal_error", "Erro ao ler a configuração.", 500, { requestId });
  }

  const admin = createAdminClient();
  const novoId = parsed.data.channel_session_id;

  if (novoId) {
    const valida = await sessaoDeEnvioValida(admin, authz.org.orgId, novoId);
    if (!valida) {
      return fail(
        "validation_failed",
        "Sessão de WhatsApp inválida: escolha uma sessão desta organização, do canal conectado e que não esteja arquivada.",
        422,
        { requestId },
      );
    }
  }

  const settings = leitura.settings;
  const atual = settings.orcamento_pdf;
  const configAtual =
    atual && typeof atual === "object" && !Array.isArray(atual)
      ? (atual as Record<string, unknown>)
      : {};
  const nextSettings = {
    ...settings,
    orcamento_pdf: { ...configAtual, channel_session_id: novoId },
  };

  const { error } = await admin
    .from("organizations")
    .update({ settings: nextSettings })
    .eq("id", authz.org.orgId);
  if (error) {
    return fail("internal_error", "Erro ao salvar a configuração.", 500, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "settings.orcamento_pdf_changed",
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { channel_session_id: novoId },
  });

  return ok(
    { orcamento_pdf: { channel_session_id: novoId } },
    { requestId },
  );
}
