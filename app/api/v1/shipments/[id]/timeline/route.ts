/**
 * GET /api/v1/shipments/[id]/timeline — linha do tempo da carga (B1-2/F1).
 *
 * Leitura pura, `viewer`+:
 *  - `shipments`/`shipment_orders`/`shipment_destinations`/`shipment_proofs`/
 *    `shipment_closings`/`shipment_notices` e `event_log` via `createClient()`
 *    (RLS) + `.eq("organization_id", orgId)`;
 *  - `api_audit_log` via RPC `fn_expedicao_carga_timeline` (0396), porque a RLS
 *    do audit é admin-only e NÃO é afrouxada — a função definer estreita valida
 *    a org, projeta whitelist sem PII e clampa o limite;
 *  - carga fora da organização ativa → 404 uniforme, sem dados;
 *  - nenhuma escrita, nenhum service role.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  FONTES_TIMELINE,
  type AuditoriaCarregada,
  type FonteTimeline,
  montarTimelineDaCarga,
} from "@/lib/expedicao/timeline";
import { coletarEmLotes } from "@/lib/supabase/consultas-em-lote";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const timelineQuerySchema = z.object({
  // Inválido (não numérico) → 422; numérico fora da faixa é clampado 1..200.
  limite: z.coerce.number().int().default(100),
  ordem: z.enum(["asc", "desc"]).default("asc"),
  fontes: z.string().trim().optional(),
});

function interpretarFontes(bruto: string | undefined): FonteTimeline[] | null {
  if (!bruto) return [...FONTES_TIMELINE];
  const tokens = bruto
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) return [...FONTES_TIMELINE];
  if (tokens.some((t) => !(FONTES_TIMELINE as readonly string[]).includes(t))) return null;
  const pedidas = new Set(tokens);
  return FONTES_TIMELINE.filter((f) => pedidas.has(f));
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  if (!UUID.test(id)) {
    return fail("not_found", "Carga não encontrada.", 404, { requestId });
  }

  const sp = req.nextUrl.searchParams;
  const parsed = timelineQuerySchema.safeParse({
    limite: sp.get("limite") ?? undefined,
    ordem: sp.get("ordem") ?? undefined,
    fontes: sp.get("fontes") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", "Parâmetros inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const fontes = interpretarFontes(parsed.data.fontes);
  if (!fontes) {
    return fail("validation_failed", "fontes inválidas: use auditoria, event_log e/ou estado.", 422, {
      requestId,
      details: { fontes: [...FONTES_TIMELINE] },
    });
  }
  const limite = Math.min(200, Math.max(1, parsed.data.limite));
  const ordem = parsed.data.ordem;
  const orgId = authz.org.orgId;

  const supabase = await createClient();
  const { data: carga, error: erroCarga } = await supabase
    .from("shipments")
    .select(
      "id, numero, status, created_at, created_by, started_at, started_by, finished_at, " +
        "rota_versao, rota_versao_confirmada, rota_confirmada_em",
    )
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (erroCarga) return fail("internal_error", "Erro ao ler a carga.", 500, { requestId });
  if (!carga) return fail("not_found", "Carga não encontrada.", 404, { requestId });

  const [itensRes, provasRes, fechamentosRes, avisosRes, auditoriaRes] = await Promise.all([
    supabase
      .from("shipment_orders")
      .select(
        "id, order_id, status, separado_em, separado_por, entregue_em, entregue_lat, " +
          "entregue_lng, motivo, destination_id",
      )
      .eq("organization_id", orgId)
      .eq("shipment_id", id)
      .order("sequencia"),
    supabase
      .from("shipment_proofs")
      .select("id, order_id, created_at, created_by")
      .eq("organization_id", orgId)
      .eq("shipment_id", id)
      .order("created_at"),
    supabase
      .from("shipment_closings")
      .select("id, conferido_em, updated_at, conferente_user_id")
      .eq("organization_id", orgId)
      .eq("shipment_id", id),
    supabase
      .from("shipment_notices")
      .select("id, order_id, status, sent_at")
      .eq("organization_id", orgId)
      .eq("shipment_id", id),
    supabase.rpc("fn_expedicao_carga_timeline", { p_shipment: id, p_limite: limite }),
  ]);

  if (itensRes.error) {
    return fail("internal_error", "Erro ao ler os pedidos da carga.", 500, { requestId });
  }
  if (provasRes.error) {
    return fail("internal_error", "Erro ao ler os comprovantes da carga.", 500, { requestId });
  }
  if (fechamentosRes.error) {
    return fail("internal_error", "Erro ao ler o fechamento da carga.", 500, { requestId });
  }
  if (avisosRes.error) {
    return fail("internal_error", "Erro ao ler os avisos da carga.", 500, { requestId });
  }
  if (auditoriaRes.error) {
    return fail("internal_error", "Erro ao ler a auditoria da carga.", 500, { requestId });
  }
  if (auditoriaRes.data === null || auditoriaRes.data === undefined) {
    // A função devolve NULL para carga fora da org do chamador — 404 sem dados.
    return fail("not_found", "Carga não encontrada.", 404, { requestId });
  }

  const itens = (itensRes.data ?? []) as unknown as {
    id: string;
    order_id: string;
    status: string;
    separado_em: string | null;
    separado_por: string | null;
    entregue_em: string | null;
    entregue_lat: number | null;
    entregue_lng: number | null;
    motivo: string | null;
    destination_id: string | null;
  }[];
  const idsDestinos = [
    ...new Set(itens.map((i) => i.destination_id).filter(Boolean)),
  ] as string[];

  const [destinosRes, eventLogRes] = await Promise.all([
    coletarEmLotes<{ id: string; entrada_confirmada_em: string | null; entrada_confirmada_por: string | null }>(
      idsDestinos,
      async (lote) => {
        const r = await supabase
          .from("shipment_destinations")
          .select("id, entrada_confirmada_em, entrada_confirmada_por")
          .eq("organization_id", orgId)
          .in("id", lote);
        return {
          data: (r.data ?? null) as unknown as {
            id: string;
            entrada_confirmada_em: string | null;
            entrada_confirmada_por: string | null;
          }[] | null,
          error: r.error,
        };
      },
    ),
    coletarEmLotes<{
      id: string;
      created_at: string;
      event_type: string;
      entity_kind: string;
      entity_id: string | null;
      payload?: unknown;
    }>(idsDestinos, async (lote) => {
      const r = await supabase
        .from("event_log")
        .select("id, created_at, event_type, entity_kind, entity_id, payload")
        .eq("organization_id", orgId)
        .eq("event_type", "shipment.geocode_requested")
        .eq("entity_kind", "shipment_destination")
        .in("entity_id", lote)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      return {
        data: (r.data ?? null) as unknown as {
          id: string;
          created_at: string;
          event_type: string;
          entity_kind: string;
          entity_id: string | null;
          payload?: unknown;
        }[] | null,
        error: r.error,
      };
    }),
  ]);
  if (destinosRes.error) {
    return fail("internal_error", "Erro ao ler os destinos da carga.", 500, { requestId });
  }
  if (eventLogRes.error) {
    return fail("internal_error", "Erro ao ler a fila de geocodificação.", 500, { requestId });
  }

  const brutoAuditoria =
    auditoriaRes.data && typeof auditoriaRes.data === "object"
      ? (auditoriaRes.data as Record<string, unknown>)
      : {};
  const eventosAuditoria = Array.isArray(brutoAuditoria.eventos) ? brutoAuditoria.eventos : [];
  const eventosFim = Array.isArray(brutoAuditoria.eventos_fim)
    ? brutoAuditoria.eventos_fim
    : undefined;
  const presencasBrutas =
    brutoAuditoria.presencas &&
    typeof brutoAuditoria.presencas === "object" &&
    !Array.isArray(brutoAuditoria.presencas)
      ? brutoAuditoria.presencas
      : undefined;
  const auditoria: AuditoriaCarregada = {
    eventos: eventosAuditoria,
    ...(eventosFim ? { eventos_fim: eventosFim } : {}),
    total:
      typeof brutoAuditoria.total === "number"
        ? brutoAuditoria.total
        : eventosAuditoria.length,
    primeiro_em:
      typeof brutoAuditoria.primeiro_em === "string" ? brutoAuditoria.primeiro_em : null,
    ...(presencasBrutas
      ? { presencas: presencasBrutas as AuditoriaCarregada["presencas"] }
      : {}),
  };

  const { meta, ...data } = montarTimelineDaCarga({
    carga: carga as unknown as Parameters<typeof montarTimelineDaCarga>[0]["carga"],
    itens,
    destinos: (destinosRes.data ?? []) as unknown as Parameters<
      typeof montarTimelineDaCarga
    >[0]["destinos"],
    provas: (provasRes.data ?? []) as unknown as Parameters<
      typeof montarTimelineDaCarga
    >[0]["provas"],
    fechamentos: (fechamentosRes.data ?? []) as unknown as Parameters<
      typeof montarTimelineDaCarga
    >[0]["fechamentos"],
    avisos: (avisosRes.data ?? []) as unknown as Parameters<
      typeof montarTimelineDaCarga
    >[0]["avisos"],
    auditoria,
    eventLog: (eventLogRes.data ?? []) as unknown as Parameters<
      typeof montarTimelineDaCarga
    >[0]["eventLog"],
    fontes,
    limite,
    ordem,
  });

  return ok(data, { requestId, meta });
}
