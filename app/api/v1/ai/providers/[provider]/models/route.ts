/**
 * GET /api/v1/ai/providers/:provider/models
 *
 * Lê do catálogo curado `ai_models` (tabela GLOBAL, RLS read-all).
 * Retorna modelos não-deprecated ordenados por default-first depois preço.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { ehProvedorSuportado } from "@/lib/ai/pontos/provedores";

export const dynamic = "force-dynamic";

// A lista única (`lib/ai/pontos/provedores.ts`) — não uma quarta cópia. Esta
// rota alimenta o seletor de modelos; com a lista velha, pedir os modelos da
// OpenRouter devolvia "provedor desconhecido" para um provedor que a tela ao
// lado oferecia.

const MODEL_COLUMNS =
  "id, provider, model_id, display_name, description, context_window, input_price_per_million_cents, output_price_per_million_cents, supports_tools, is_default_for_provider, deprecated_at, released_at";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { provider } = await ctx.params;

  if (!ehProvedorSuportado(provider)) {
    return fail("not_found", "Provider desconhecido.", 404, { requestId });
  }

  const authUser = await loadAuthUser();
  if (!authUser) return fail("unauthenticated", "Auth required.", 401, { requestId });
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) {
    return fail("forbidden_tenant", "Sem organização ativa.", 403, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_models")
    .select(MODEL_COLUMNS)
    .eq("provider", provider)
    .is("deprecated_at", null)
    .order("is_default_for_provider", { ascending: false })
    .order("input_price_per_million_cents", { ascending: true });

  if (error) {
    return fail("internal_error", "Erro ao listar modelos.", 500, { requestId });
  }

  // Provedor SEM catálogo curado (ex.: OpenCode Go): a lista vem da própria
  // credencial, que guardou `/v1/models` na validação. Sem isso o seletor
  // abriria vazio para uma chave que provou funcionar.
  if ((data ?? []).length === 0) {
    const { data: cred } = await supabase
      .from("ai_provider_credentials")
      .select("models_available")
      .eq("organization_id", activeOrg.orgId)
      .eq("provider", provider)
      .eq("is_active", true)
      .not("validated_at", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const modelos = (cred as unknown as { models_available?: string[] | null } | null)
      ?.models_available;
    if (Array.isArray(modelos) && modelos.length > 0) {
      return ok(
        {
          models: modelos.map((id) => ({
            id: null,
            provider,
            model_id: id,
            display_name: id,
            description: null,
            context_window: null,
            input_price_per_million_cents: null,
            output_price_per_million_cents: null,
            supports_tools: null,
            is_default_for_provider: false,
            deprecated_at: null,
            released_at: null,
          })),
        },
        { requestId },
      );
    }
  }

  return ok({ models: data ?? [] }, { requestId });
}
