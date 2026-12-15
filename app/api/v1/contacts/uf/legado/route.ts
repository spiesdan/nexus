/**
 * GET /api/v1/contacts/uf/legado — as correções automáticas antigas do cron.
 *
 * Elas existem só em `api_audit_log` (`sentinel.correction_applied`, metadata
 * com `origem = fiscal.uf_divergente_do_ibge`, `antes`/`depois`). A tela mostra
 * quais ainda dá para desfazer; contato com NF-e viva/emitida fica fora (é o
 * caso Prudentópolis) e contato cuja UF já mudou aparece como divergente.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { carregarContatosComNota } from "@/lib/contacts/correcao-uf-execucao";
import { normalizarUf } from "@/lib/contacts/planejar-correcao-uf";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const org = authz.org.orgId;
  const { data, error } = await admin
    .from("api_audit_log")
    .select("id, resource_id, actor_user_id, metadata, created_at")
    .eq("organization_id", org)
    .eq("action", "sentinel.correction_applied")
    .eq("resource_type", "contacts")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) {
    return fail("internal_error", "Não foi possível ler as correções antigas.", 500, { requestId });
  }

  const linhas = (
    (data ?? []) as unknown as {
      id: string;
      resource_id: string | null;
      actor_user_id: string | null;
      metadata: Record<string, unknown> | null;
      created_at: string;
    }[]
  ).filter((l) => {
    const m = l.metadata ?? {};
    return m.origem === "fiscal.uf_divergente_do_ibge" && m.campo === "uf" && l.resource_id;
  });

  const ids = [...new Set(linhas.map((l) => l.resource_id!).filter(Boolean))];
  const contatos = new Map<string, { cidade: string | null; uf: string | null }>();
  if (ids.length > 0) {
    const { data: cs, error: erroContatos } = await admin
      .from("contacts")
      .select("id, cidade, uf")
      .eq("organization_id", org)
      .in("id", ids);
    if (erroContatos) {
      return fail(
        "internal_error",
        "Não foi possível ler os contatos das correções antigas.",
        500,
        {
          requestId,
        },
      );
    }
    for (const c of (cs ?? []) as unknown as {
      id: string;
      cidade: string | null;
      uf: string | null;
    }[]) {
      contatos.set(c.id, { cidade: c.cidade, uf: c.uf });
    }
  }
  const notas = await carregarContatosComNota(admin, org);

  const correcoes = linhas.map((l) => {
    const m = l.metadata ?? {};
    const antes = normalizarUf(typeof m.antes === "string" ? m.antes : null);
    const depois = normalizarUf(typeof m.depois === "string" ? m.depois : null);
    const contato = l.resource_id ? contatos.get(l.resource_id) : undefined;
    const ufAtual = normalizarUf(contato?.uf);
    const temNota = l.resource_id ? notas.has(l.resource_id) : false;
    const estado = !contato
      ? "contato_nao_encontrado"
      : temNota
        ? "fora_nota"
        : depois !== null && ufAtual === depois
          ? "revertivel"
          : "divergente";
    return {
      id: l.id,
      contact_id: l.resource_id,
      contact_cidade: contato?.cidade ?? null,
      uf_atual: ufAtual,
      antes,
      depois,
      estado,
      pode_reverter: estado === "revertivel",
      ator_user_id: l.actor_user_id,
      criado_em: l.created_at,
    };
  });

  return ok({ correcoes }, { requestId });
}
