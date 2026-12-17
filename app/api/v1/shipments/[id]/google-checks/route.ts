/**
 * GET  /api/v1/shipments/[id]/google-checks — lê o gate e as checagens da carga.
 * POST /api/v1/shipments/[id]/google-checks — registra/atualiza checagens em lote.
 *
 * A tabela `shipment_destination_google_checks` (0388) é a evidência por
 * destino da carga. O POST aceita `{ checks: [...] }` (o mesmo formato que o
 * importador do JSON da Expedição usa) e faz CAS em `versao`: linha existente
 * só atualiza com a versão lida; sem ela (ou com versão velha) responde 409
 * em vez de sobrescrever a checagem de outra pessoa. Toda escrita gera audit.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  type GoogleCheck,
  avaliarGateGoogle,
  carregarGateGoogleDaCarga,
  checkParaGate,
  evidenciaConfirmadaCompleta,
  motivoBloqueioGoogle,
} from "@/lib/expedicao/google-checks";
import { googleChecksLoteSchema, type GoogleCheckItem } from "@/lib/schemas/expedicao";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function dadosDoItem(item: GoogleCheckItem): Record<string, unknown> {
  const dados: Record<string, unknown> = { status: item.status };
  const campos = {
    empresa_consultada: item.empresa_consultada,
    endereco_consultado: item.endereco_consultado,
    consulta: item.consulta,
    resultado_nome: item.resultado_nome,
    latitude_google: item.latitude_google,
    longitude_google: item.longitude_google,
    fonte: item.fonte,
    url_ref: item.url_ref,
    evidencia_path: item.evidencia_path,
    evidencia_sha256:
      typeof item.evidencia_sha256 === "string"
        ? item.evidencia_sha256.toLowerCase()
        : item.evidencia_sha256,
    checked_at: item.checked_at,
    checked_by: item.checked_by,
    justificativa_excecao: item.justificativa_excecao,
  };
  for (const [campo, valor] of Object.entries(campos)) {
    if (valor !== undefined) dados[campo] = valor;
  }
  return dados;
}

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  const supabase = await createClient();

  const { data: carga, error: erroCarga } = await supabase
    .from("shipments")
    .select("id")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (erroCarga) return fail("internal_error", "Erro ao ler a carga.", 500, { requestId });
  if (!carga) return fail("not_found", "Carga não encontrada.", 404, { requestId });

  const { gate, destinos, checks } = await carregarGateGoogleDaCarga(
    supabase,
    authz.org.orgId,
    id,
  );
  if (gate.erro_consulta) {
    return fail("internal_error", gate.erro_consulta, 500, { requestId });
  }

  const ids = destinos.map((d) => d.destination_id);
  const porDestinoCheck = new Map(checks.map((c) => [c.destination_id, c]));
  const infoPorDestino = new Map<
    string,
    { endereco: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null }
  >();
  if (ids.length > 0) {
    const { data: destinosInfo } = await supabase
      .from("shipment_destinations")
      .select("id, endereco, numero, bairro, cidade, uf")
      .eq("organization_id", authz.org.orgId)
      .in("id", ids);
    for (const d of (destinosInfo ?? []) as unknown as {
      id: string;
      endereco: string | null;
      numero: string | null;
      bairro: string | null;
      cidade: string | null;
      uf: string | null;
    }[]) {
      infoPorDestino.set(d.id, {
        endereco: d.endereco,
        numero: d.numero,
        bairro: d.bairro,
        cidade: d.cidade,
        uf: d.uf,
      });
    }
  }

  return ok(
    {
      shipment_id: id,
      gate,
      destinos: destinos.map((d) => {
        const check = porDestinoCheck.get(d.destination_id) ?? null;
        const motivo = motivoBloqueioGoogle(
          check ? checkParaGate(check) : undefined,
        );
        return {
          destination_id: d.destination_id,
          shipment_order_id: d.shipment_order_id,
          status: check?.status ?? "pendente",
          bloqueado: Boolean(motivo),
          motivo,
          ...(infoPorDestino.get(d.destination_id) ?? {
            endereco: null,
            numero: null,
            bairro: null,
            cidade: null,
            uf: null,
          }),
          check,
        };
      }),
      checks,
    },
    { requestId },
  );
}

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const parsed = googleChecksLoteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  // Defesa em profundidade: o schema já recusa `confirmado` sem evidência;
  // a rota repete a régua para nunca gravar liberação sem prova real.
  const semEvidencia = parsed.data.checks
    .filter((c) => c.status === "confirmado" && !evidenciaConfirmadaCompleta(c))
    .map((c) => c.destination_id);
  if (semEvidencia.length > 0) {
    return fail("validation_failed", "Confirmado no Google Maps exige evidência real completa.", 422, {
      requestId,
      details: { destinos_sem_evidencia: [...new Set(semEvidencia)] },
    });
  }

  const { id } = await params;
  const supabase = await createClient();

  const { data: carga } = await supabase
    .from("shipments")
    .select("id")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!carga) return fail("not_found", "Carga não encontrada.", 404, { requestId });

  const { data: itens, error: erroItens } = await supabase
    .from("shipment_orders")
    .select("id, destination_id")
    .eq("organization_id", authz.org.orgId)
    .eq("shipment_id", id)
    .order("sequencia");
  if (erroItens) return fail("internal_error", "Erro ao ler os destinos da carga.", 500, { requestId });

  // Um destino pode ter vários pedidos (mesma parada); guardamos o primeiro
  // `shipment_order_id` como referência da linha de checagem.
  const pedidoPorDestino = new Map<string, string>();
  for (const item of (itens ?? []) as unknown as { id: string; destination_id: string | null }[]) {
    if (!item.destination_id) continue;
    if (!pedidoPorDestino.has(item.destination_id)) {
      pedidoPorDestino.set(item.destination_id, item.id);
    }
  }

  const invalidos = parsed.data.checks
    .map((c) => c.destination_id)
    .filter((destinationId) => !pedidoPorDestino.has(destinationId));
  if (invalidos.length > 0) {
    return fail("validation_failed", "Destino não pertence a esta carga.", 422, {
      requestId,
      details: { destinos_invalidos: [...new Set(invalidos)] },
    });
  }

  const ids = [...new Set(parsed.data.checks.map((c) => c.destination_id))];
  const { data: atuaisDb, error: erroAtuais } = await supabase
    .from("shipment_destination_google_checks")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("shipment_id", id)
    .in("destination_id", ids);
  if (erroAtuais) {
    return fail("internal_error", "Erro ao ler as checagens Google Maps.", 500, { requestId });
  }
  const atuais = new Map<string, GoogleCheck>(
    ((atuaisDb ?? []) as unknown as GoogleCheck[]).map((c) => [c.destination_id, c]),
  );

  const agora = new Date().toISOString();
  const resultados: GoogleCheck[] = [];

  for (const item of parsed.data.checks) {
    const existente = atuais.get(item.destination_id) ?? null;
    const dados = dadosDoItem(item);

    if (!existente) {
      const { data: gravado, error: erroInsert } = await supabase
        .from("shipment_destination_google_checks")
        .insert({
          organization_id: authz.org.orgId,
          shipment_id: id,
          shipment_order_id: pedidoPorDestino.get(item.destination_id) ?? null,
          destination_id: item.destination_id,
          versao: 1,
          ...dados,
          checked_at: item.checked_at !== undefined ? item.checked_at : agora,
          checked_by: item.checked_by !== undefined ? item.checked_by : authz.user.id,
        })
        .select("*")
        .single();
      if (erroInsert || !gravado) {
        if ((erroInsert as { code?: string } | null)?.code === "23505") {
          return fail("state_conflict", "A checagem já foi criada por outra pessoa. Recarregue e tente de novo.", 409, {
            requestId,
            details: { destination_id: item.destination_id },
          });
        }
        return fail("internal_error", "Erro ao registrar a checagem Google Maps.", 500, { requestId });
      }
      const linha = gravado as unknown as GoogleCheck;
      atuais.set(item.destination_id, linha);
      resultados.push(linha);
      await audit({
        organizationId: authz.org.orgId,
        actorUserId: authz.user.id,
        action: "shipment.google_check.registrado",
        resourceType: "shipment_destination_google_checks",
        resourceId: linha.id,
        requestId,
        metadata: {
          shipment_id: id,
          destination_id: item.destination_id,
          status: linha.status,
          versao: linha.versao,
          campos: Object.keys(dados),
        },
      });
      continue;
    }

    // CAS: toda atualização exige a versão lida; sem ela ou com versão velha
    // responde 409 e devolve o estado atual para o cliente recalcular.
    if (item.versao !== existente.versao) {
      return fail("state_conflict", "A checagem foi alterada por outra pessoa. Recarregue e tente de novo.", 409, {
        requestId,
        details: { destination_id: item.destination_id, versao_atual: existente.versao },
      });
    }

    const { data: atualizado, error: erroUpdate } = await supabase
      .from("shipment_destination_google_checks")
      .update({
        ...dados,
        shipment_order_id: pedidoPorDestino.get(item.destination_id) ?? existente.shipment_order_id,
        versao: existente.versao + 1,
        atualizado_em: agora,
      })
      .eq("id", existente.id)
      .eq("organization_id", authz.org.orgId)
      .eq("shipment_id", id)
      .eq("versao", existente.versao)
      .select("*")
      .maybeSingle();
    if (erroUpdate) {
      return fail("internal_error", "Erro ao atualizar a checagem Google Maps.", 500, { requestId });
    }
    if (!atualizado) {
      return fail("state_conflict", "A checagem foi alterada por outra pessoa. Recarregue e tente de novo.", 409, {
        requestId,
        details: { destination_id: item.destination_id },
      });
    }
    const linha = atualizado as unknown as GoogleCheck;
    atuais.set(item.destination_id, linha);
    resultados.push(linha);
    await audit({
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      action: "shipment.google_check.atualizado",
      resourceType: "shipment_destination_google_checks",
      resourceId: linha.id,
      requestId,
      metadata: {
        shipment_id: id,
        destination_id: item.destination_id,
        status_antes: existente.status,
        status_depois: linha.status,
        versao_antes: existente.versao,
        versao_depois: linha.versao,
        campos: Object.keys(dados),
      },
    });
  }

  const gate = avaliarGateGoogle(
    [...pedidoPorDestino.keys()],
    [...atuais.values()].map((c) => checkParaGate(c)),
  );

  return ok({ shipment_id: id, checks: resultados, gate }, { requestId });
}
