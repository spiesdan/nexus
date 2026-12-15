/**
 * POST /api/v1/contacts/uf/confirmacao — confirma a UF de um homônimo.
 *
 * O operador que sabe que o cliente de Irati é SC encerra o assunto sem
 * escolher UF no chute. A confirmação só vale para homônimo cuja UF atual é
 * uma das UFs possíveis do nome; nome desconhecido ou UF que o cadastro não
 * tem é recusa. A linha fica na mesma trilha da correção, com autor e horário.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { normalizarUf } from "@/lib/contacts/planejar-correcao-uf";
import { ufsPossiveisDoMunicipio } from "@/lib/fiscal/municipio-ibge";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const corpoSchema = z.object({
  contact_id: z.string().regex(UUID),
  uf: z
    .string()
    .trim()
    .length(2)
    .transform((v) => v.toUpperCase()),
  motivo: z.string().trim().max(500).optional(),
});

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  let bruto: unknown;
  try {
    bruto = await req.json();
  } catch {
    return fail("invalid_json", "Corpo inválido.", 400, { requestId });
  }
  const parsed = corpoSchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_error", "Contato e UF são obrigatórios.", 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const admin = createAdminClient();
  const org = authz.org.orgId;
  const { data: contato, error: erroContato } = await admin
    .from("contacts")
    .select("id, cidade, uf, is_anonymized, is_merged_into")
    .eq("organization_id", org)
    .eq("id", parsed.data.contact_id)
    .maybeSingle();
  if (erroContato) {
    return fail("internal_error", "Não foi possível abrir o contato.", 500, { requestId });
  }
  if (!contato) return fail("not_found", "Contato não encontrado.", 404, { requestId });
  const c = contato as unknown as {
    id: string;
    cidade: string | null;
    uf: string | null;
    is_anonymized: boolean | null;
    is_merged_into: string | null;
  };
  if (c.is_anonymized || c.is_merged_into) {
    return fail(
      "confirmacao_invalida",
      "Contato anonimizado ou mesclado não entra na confirmação de UF.",
      422,
      { requestId },
    );
  }

  const possiveis = ufsPossiveisDoMunicipio(c.cidade ?? "");
  const ufAtual = normalizarUf(c.uf);
  const ufPedida = parsed.data.uf;
  if (possiveis.length <= 1) {
    return fail(
      "confirmacao_invalida",
      "A confirmação só vale para cidade homônima (mais de uma UF possível no IBGE).",
      422,
      { requestId },
    );
  }
  if (!possiveis.includes(ufPedida) || ufAtual !== ufPedida) {
    return fail(
      "uf_nao_confere",
      "A UF confirmada precisa ser a UF atual do contato e uma das UFs possíveis do município.",
      422,
      { requestId },
    );
  }

  const { data: inserida, error } = await admin
    .from("contact_uf_decisions")
    .insert({
      organization_id: org,
      contact_id: c.id,
      tipo: "confirmacao",
      uf_confirmada: ufPedida,
      motivo: parsed.data.motivo ?? null,
      estado: "confirmada",
      ator_user_id: authz.user.id,
    })
    .select("id, contact_id, uf_confirmada, estado, em")
    .maybeSingle();
  if (error) {
    if (error.code === "23505") {
      return fail("conflict", "Esta UF já está confirmada para o contato.", 409, { requestId });
    }
    return fail("internal_error", "Não foi possível confirmar a UF.", 500, { requestId });
  }

  await audit({
    action: "sentinel.uf_confirmed",
    organizationId: org,
    actorUserId: authz.user.id,
    resourceType: "contact_uf_decisions",
    resourceId: (inserida as { id?: string } | null)?.id ?? null,
    requestId,
    metadata: {
      origem: "contatos.uf",
      contact_id: c.id,
      uf_confirmada: ufPedida,
      motivo: parsed.data.motivo ?? null,
    },
  });
  return ok(inserida, { requestId, status: 201 });
}
