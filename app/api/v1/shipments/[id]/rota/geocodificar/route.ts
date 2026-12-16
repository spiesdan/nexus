/**
 * POST /api/v1/shipments/[id]/rota/geocodificar — resolve endereços no servidor.
 *
 * Body `{ contact_ids?: string[] }` (vazio = todos os pendentes da carga,
 * máx 20 por chamada — ritmo justo de 1,1s com a instância pública). Grava o
 * cache em `contacts` (ok|nao_encontrado|ambiguo|erro) e devolve os estados
 * para a tela mostrar "corrigir" ou "marcar no mapa".
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { geocodificarComFallback } from "@/lib/rotas/geocodificacao";
import {
  camposFaltandoDoEndereco,
  motivoDoEnderecoIncompleto,
  partesEfetivas,
} from "@/lib/rotas/geocodificacao-automatica";
import { patchDeGeocodificacao } from "@/lib/rotas/geocodificacao-patch";
import { FONTE_ENTRADA, FONTE_POI_GOOGLE } from "@/lib/rotas/entradas";
import { createClient } from "@/lib/supabase/server";

import { carregarCargaComParadas } from "../_carga";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  /**
   * Alvos por DESTINO (migration 0308) — é o endereço que tem coordenada, não
   * o cliente. `contact_ids` continua aceito para carga anterior à migration.
   */
  destination_ids: z.array(z.string().uuid()).max(20).optional(),
  contact_ids: z.array(z.string().uuid()).max(20).optional(),
});

// 10 por chamada: cada contato pode custar até 8 consultas (cadeia de
// fallback + CEP/município × 1,1s de ritmo justo). O cliente espera até 180s
// por lote (ver _roteirizador); lotes maiores alongam o "Localizando…" sem
// progresso e aproximam o limite.
const MAXIMO_POR_CHAMADA = 10;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const { id } = await params;
  const supabase = await createClient();
  const d = await carregarCargaComParadas(supabase, authz.org.orgId, id);
  if (!d) return fail("not_found", "Carga não encontrada.", 404, { requestId });
  if (d.paradas.length === 0) return fail("validation_failed", "Carga sem pedidos.", 422, { requestId });

  // Alvos: quem ainda não tem coordenada — e, quando o operador pede um
  // contato EXPLICITAMENTE ("Tentar de novo" numa parada aproximada), também
  // quem está num ponto aproximado. Sem isso, o pino de cidade/prefeitura
  // ficava congelado para sempre: a geocodificação só olhava lat/lng nulos e
  // nunca revisitava uma parada marcada como "ok" mas aproximada.
  const pedidosDestino = parsed.data.destination_ids;
  const pedidosContato = parsed.data.contact_ids;
  const pedidos = pedidosDestino ?? pedidosContato;
  const alvos = d.paradas.filter((p) => {
    if (!(p.destination_id ?? p.contact_id) || !p.endereco) return false;
    if (pedidosDestino && (!p.destination_id || !pedidosDestino.includes(p.destination_id))) return false;
    if (pedidosContato && (!p.contact_id || !pedidosContato.includes(p.contact_id))) return false;
    // Pino marcado à mão é decisão do humano — geocodificação nunca o desfaz.
    //
    // `entrada` entrou aqui na 0311 junto com `manual` (0311 substituiu
    // `manual` por `entrada` para o pino marcado). Sem esta linha, rodar a
    // geocodificação de novo apagaria a porta que alguém marcou e devolveria o
    // pino de rua — o trabalho de campo sumiria em silêncio, que é exatamente
    // o defeito que a entrada veio consertar.
    if (
      p.geo_fonte === "manual" ||
      p.geo_fonte === FONTE_ENTRADA ||
      p.geo_fonte === FONTE_POI_GOOGLE ||
      p.entrada
    ) {
      return false;
    }
    const semCoord = p.latitude == null || p.longitude == null;
    const aproximado =
      p.geo_status === "aproximado" ||
      (p.geo_status === "ok" &&
        (p.geo_fonte === "nominatim:rua" ||
          p.geo_fonte === "nominatim:bairro" ||
          p.geo_fonte === "nominatim:cidade" ||
          p.geo_fonte === "nominatim" ||
          (p.geo_fonte ?? "").startsWith("aproximado:")));
    return semCoord || (pedidos != null && aproximado);
  });

  // Só contatos desta carga — o body não inventa destino.
  const idsContatosDosAlvos = alvos
    .map((a) => a.contact_id)
    .filter((c): c is string => Boolean(c))
    .slice(0, MAXIMO_POR_CHAMADA);
  const { data: contatos } = idsContatosDosAlvos.length
    ? await supabase
        .from("contacts")
        .select("id, logradouro, numero_end, complemento, bairro, cidade, uf, cep")
        .eq("organization_id", authz.org.orgId)
        .in("id", idsContatosDosAlvos)
    : { data: [] as unknown[] };
  const porId = new Map(
    ((contatos ?? []) as unknown as Record<string, string | null>[]).map((c) => [c.id as string, c]),
  );

  const estados: { destination_id: string | null; contact_id: string | null; estado: string }[] = [];
  // Endereço incompleto não vira consulta: a tela recebe o campo que falta e o
  // operador corrige o cadastro. É a diferença entre "não localizado" (o
  // provedor não achou) e "não dá para localizar" (falta dado).
  const incompletos: { destination_id: string | null; contact_id: string | null; campos_faltando: string[]; motivo: string }[] = [];
  for (const alvo of alvos.slice(0, MAXIMO_POR_CHAMADA)) {
    // Sem contato (avulso) a cadeia trabalha só com a linha do endereço — as
    // partes viram null, e `geocodificarComFallback` extrai da própria linha.
    const c = alvo.contact_id ? porId.get(alvo.contact_id) : undefined;
    const s = (k: string) => (c?.[k] as string | null) ?? null;
    // Cadeia de fallback (rua+número → expandida → sem número): cada fase
    // existe por um envenenamento medido — número com "sala03", "65, 65"
    // colado, "R CEL" abreviado, "LOJA" no bairro.
    const partes = partesEfetivas(
      {
        logradouro: s("logradouro"),
        numero_end: s("numero_end"),
        bairro: s("bairro"),
        cidade: s("cidade"),
        uf: s("uf"),
        cep: s("cep"),
      },
      alvo.endereco as string,
    );
    const faltando = camposFaltandoDoEndereco(partes);
    if (faltando.length > 0) {
      incompletos.push({
        destination_id: alvo.destination_id ?? null,
        contact_id: alvo.contact_id,
        campos_faltando: faltando,
        motivo: motivoDoEnderecoIncompleto(faltando) ?? "",
      });
      continue;
    }
    const r = await geocodificarComFallback(partes, alvo.endereco as string);
    // Erro do provedor não apaga pino válido (P1-22): só o aviso é gravado.
    const patch = patchDeGeocodificacao(r, new Date().toISOString());
    // Grava no DESTINO. O cadastro do contato só é tocado em carga legada
    // (sem `destination_id`) — gravar sempre no contato era o defeito que
    // fazia dois endereços do mesmo cliente compartilharem um pino.
    if (alvo.destination_id) {
      await supabase
        .from("shipment_destinations")
        .update(patch)
        .eq("id", alvo.destination_id)
        .eq("organization_id", authz.org.orgId);
    } else {
      await supabase
        .from("contacts")
        .update(patch)
        .eq("id", alvo.contact_id as string)
        .eq("organization_id", authz.org.orgId);
    }
    estados.push({ destination_id: alvo.destination_id ?? null, contact_id: alvo.contact_id, estado: r.estado });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "shipment.rota.geocodificada",
    resourceType: "shipments",
    resourceId: id,
    requestId,
  });

  return ok({ estados, incompletos, restantes: Math.max(0, alvos.length - estados.length - incompletos.length) }, { requestId });
}
