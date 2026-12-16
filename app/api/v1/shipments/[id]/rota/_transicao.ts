/**
 * Transições da rota (iniciar/finalizar) — a máquina mora num lugar só para
 * as duas rotas não divergirem nas regras.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { avisarClientesDaCarga } from "@/lib/expedicao/aviso-de-carga";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { carregarCargaComParadas } from "./_carga";
import { qtdNaoSeparados } from "@/lib/entregas/separacao";
import {
  camposDeEquipeFaltando,
  mensagemEquipeFaltando,
} from "@/lib/expedicao/equipe";
import { mensagemBloqueioGoogle } from "@/lib/expedicao/google-checks";

export async function transicaoDeRota(
  _req: NextRequest,
  id: string,
  para: "iniciar" | "finalizar",
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const d = await carregarCargaComParadas(supabase, authz.org.orgId, id);
  if (!d) return fail("not_found", "Carga não encontrada.", 404, { requestId });

  if (para === "iniciar") {
    if (d.carga.status !== "montando") {
      return fail("validation_failed", "Só carga montando inicia rota.", 422, { requestId });
    }
    // Publicar/iniciar é o ato em que a equipe precisa estar completa.
    const faltandoEquipe = camposDeEquipeFaltando(d.carga);
    if (faltandoEquipe.length > 0) {
      return fail("validation_failed", mensagemEquipeFaltando(), 422, {
        requestId,
        details: { campos: faltandoEquipe },
      });
    }
    if (d.paradas.length === 0) {
      return fail("validation_failed", "Carga sem pedidos.", 422, { requestId });
    }
    // Conferência §49 (0240): o romaneio diz o que deveria ir; o separado diz o que foi.
    const naoSeparados = qtdNaoSeparados(d.itens);
    if (naoSeparados > 0) {
      return fail("validation_failed", `${naoSeparados} pedido(s) ainda sem separação/conferência.`, 422, {
        requestId,
      });
    }
    // Gate Google Maps (0388): só na saída de `montando`; carga que já está
    // em rota nunca é consultada aqui. Erro de leitura falha fechado (500).
    const gateGoogle = d.google_checks?.gate;
    if (!gateGoogle) {
      return fail("internal_error", "Não foi possível verificar a checagem Google Maps.", 500, {
        requestId,
      });
    }
    if (gateGoogle.erro_consulta) {
      return fail("internal_error", gateGoogle.erro_consulta, 500, { requestId });
    }
    if (!gateGoogle.liberado) {
      return fail("validation_failed", mensagemBloqueioGoogle(gateGoogle), 422, {
        requestId,
        details: { google_checks: gateGoogle },
      });
    }
    const { error } = await supabase
      .from("shipments")
      .update({ status: "em_rota", started_at: new Date().toISOString(), started_by: authz.user.id })
      .eq("id", id)
      .eq("organization_id", authz.org.orgId);
    if (error) return fail("internal_error", "Erro ao iniciar a rota.", 500, { requestId });
    await supabase
      .from("shipment_orders")
      .update({ status: "em_rota" })
      .eq("shipment_id", id)
      .eq("organization_id", authz.org.orgId)
      .eq("status", "na_carga");
  } else {
    if (d.carga.status !== "em_rota") {
      return fail("validation_failed", "Só rota em andamento finaliza.", 422, { requestId });
    }
    // em_atendimento é pendência: chegou ≠ entregue.
    const pendentes = d.itens.filter((i) => ["na_carga", "em_rota", "em_atendimento"].includes(i.status)).length;
    if (pendentes > 0) {
      return fail("validation_failed", `${pendentes} parada(s) ainda sem desfecho (entregue ou devolvido).`, 422, {
        requestId,
      });
    }
    const { error } = await supabase
      .from("shipments")
      .update({ status: "concluida", finished_at: new Date().toISOString() })
      .eq("id", id)
      .eq("organization_id", authz.org.orgId);
    if (error) return fail("internal_error", "Erro ao finalizar a rota.", 500, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: para === "iniciar" ? "shipment.rota.iniciada" : "shipment.rota.finalizada",
    resourceType: "shipments",
    resourceId: id,
    requestId,
  });

  // É AQUI que o cliente fica sabendo — o botão "Sair para rota" é o fato, não
  // a criação da carga. Best-effort e nunca lança: a rota já virou `em_rota` e
  // já foi auditada; um envio que falhou não pode derrubar a resposta.
  // Aguardar é de propósito: com a resposta já enviada, a promise solta pode
  // ser cortada junto com o request.
  if (para === "iniciar") {
    // Admin client de propósito: quem aperta "Sair para rota" pode ser a conta
    // do comercial, e o isolamento por número (0296) esconderia dela a conversa
    // do número de expedição — `ensureConversation` não a acharia e o aviso
    // sairia pela conversa errada. O `organization_id` já foi resolvido por
    // `requireRole` acima, nunca do body.
    await avisarClientesDaCarga(createAdminClient(), {
      organizationId: authz.org.orgId,
      shipmentId: id,
      orderIds: [...new Set(d.itens.map((i) => i.order_id))],
    });
  }

  const atualizado = await carregarCargaComParadas(supabase, authz.org.orgId, id);
  return ok(atualizado, { requestId });
}
