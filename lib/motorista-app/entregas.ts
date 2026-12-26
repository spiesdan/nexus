/**
 * Mutações de entrega do app motorista: chegar, entregar e devolver.
 *
 * Reaproveita as réguas do PATCH de expedição (`MOTIVOS_DEVOLUCAO`,
 * `ocorrido_em` até +5 min e não antes de −7 dias, `entregue` avança
 * `commercial_orders.status='entregue'`). A identidade e a carga vêm do token;
 * o pedido só é encontrado se estiver numa carga atribuída ao driver. `entregue`
 * NÃO exige foto (regra atual do Nexus). Idempotência forte com replay é da rota;
 * aqui repetições no mesmo estado não sobrescrevem timestamps.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { MOTIVOS_DEVOLUCAO, type MotivoDevolucao } from "@/lib/schemas/expedicao";
import type { ContextoMotorista } from "@/lib/motorista-app/guard";
import { motoristaTemCarga } from "@/lib/motorista-app/expedicao";

export type StatusAtividade = "em_atendimento" | "entregue" | "devolvido";

export interface PedidoDoMotorista {
  id: string;
  shipment_id: string;
  order_id: string;
  status: string;
  em_atendimento_em: string | null;
  em_atendimento_por: string | null;
  entregue_em: string | null;
  motivo: string | null;
  destination_id: string | null;
}

export function normalizarAtividade(valor: string): StatusAtividade | null {
  if (valor === "em_atendimento" || valor === "arrived") return "em_atendimento";
  if (valor === "entregue" || valor === "completed" || valor === "delivered") return "entregue";
  if (valor === "devolvido") return "devolvido";
  return null;
}

export function ocorridoEmValido(
  valor: string | undefined | null,
): { ok: true; iso: string | null } | { ok: false; message: string } {
  if (!valor) return { ok: true, iso: null };
  const ms = Date.parse(valor);
  if (Number.isNaN(ms)) return { ok: false, message: "ocorrido_em inválido." };
  const agora = Date.now();
  if (ms > agora + 5 * 60 * 1000) {
    return { ok: false, message: "ocorrido_em está no futuro." };
  }
  if (ms < agora - 7 * 24 * 3600 * 1000) {
    return { ok: false, message: "ocorrido_em muito antigo (limite de 7 dias)." };
  }
  return { ok: true, iso: new Date(ms).toISOString() };
}

export async function carregarPedidoDoMotorista(
  admin: SupabaseClient,
  ctx: ContextoMotorista,
  orderId: string,
): Promise<{ pedido: PedidoDoMotorista; cargaStatus: string } | null> {
  const { data: pedido } = await admin
    .from("shipment_orders")
    .select(
      "id, shipment_id, order_id, status, em_atendimento_em, em_atendimento_por, entregue_em, motivo, destination_id",
    )
    .eq("organization_id", ctx.organizationId)
    .eq("order_id", orderId)
    .maybeSingle();
  if (!pedido) return null;
  const linha = pedido as unknown as PedidoDoMotorista;
  if (!(await motoristaTemCarga(admin, ctx.organizationId, ctx.driverId, linha.shipment_id))) {
    return null;
  }
  const { data: carga } = await admin
    .from("shipments")
    .select("status")
    .eq("organization_id", ctx.organizationId)
    .eq("id", linha.shipment_id)
    .maybeSingle();
  if (!carga) return null;
  return { pedido: linha, cargaStatus: (carga as unknown as { status: string }).status };
}

export type ResultadoAtividade =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; code: string; message: string };

export async function aplicarAtividadeDoPedido(
  admin: SupabaseClient,
  ctx: ContextoMotorista,
  pedido: PedidoDoMotorista,
  cargaStatus: string,
  input: {
    status: StatusAtividade;
    motivo?: MotivoDevolucao | null;
    ocorridoEm?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    proofId?: string | null;
    requestId?: string;
  },
): Promise<ResultadoAtividade> {
  if (cargaStatus !== "em_rota") {
    return {
      ok: false,
      status: 409,
      code: "state_conflict",
      message: "A carga não está em rota.",
    };
  }
  const agora = new Date().toISOString();
  const ocorrido = input.ocorridoEm ?? agora;

  if (input.status === "em_atendimento") {
    if (pedido.status === "em_atendimento") {
      return {
        ok: true,
        data: {
          order_id: pedido.order_id,
          shipment_order_id: pedido.id,
          shipment_id: pedido.shipment_id,
          status: "em_atendimento",
          ocorrido_em: pedido.em_atendimento_em ?? ocorrido,
          em_atendimento_em: pedido.em_atendimento_em,
        },
      };
    }
    if (pedido.status === "entregue" || pedido.status === "devolvido") {
      return {
        ok: false,
        status: 409,
        code: "state_conflict",
        message: "Este pedido já foi finalizado.",
      };
    }
    const quando = pedido.em_atendimento_em ?? ocorrido;
    const { error } = await admin
      .from("shipment_orders")
      .update({
        status: "em_atendimento",
        em_atendimento_em: quando,
        em_atendimento_por: pedido.em_atendimento_por ?? ctx.userId,
      })
      .eq("id", pedido.id)
      .eq("organization_id", ctx.organizationId);
    if (error) {
      return { ok: false, status: 500, code: "internal_error", message: "Erro ao registrar chegada." };
    }
    await audit({
      action: "motorista_app.order_status",
      actorUserId: ctx.userId,
      organizationId: ctx.organizationId,
      resourceType: "shipment_orders",
      resourceId: pedido.id,
      requestId: input.requestId,
      metadata: {
        driver_id: ctx.driverId,
        order_id: pedido.order_id,
        shipment_id: pedido.shipment_id,
        status: "em_atendimento",
        canal: "motorista_app",
      },
    });
    return {
      ok: true,
      data: {
        order_id: pedido.order_id,
        shipment_order_id: pedido.id,
        shipment_id: pedido.shipment_id,
        status: "em_atendimento",
        ocorrido_em: quando,
        em_atendimento_em: quando,
      },
    };
  }

  if (input.status === "entregue") {
    if (pedido.status === "entregue") {
      // Reparo idempotente: se uma tentativa anterior atualizou o item mas
      // falhou ao atualizar o pedido comercial, a repetição fecha a integração.
      await admin
        .from("commercial_orders")
        .update({ status: "entregue" })
        .eq("id", pedido.order_id)
        .eq("organization_id", ctx.organizationId);
      return {
        ok: true,
        data: {
          order_id: pedido.order_id,
          shipment_order_id: pedido.id,
          shipment_id: pedido.shipment_id,
          status: "entregue",
          ocorrido_em: pedido.entregue_em ?? ocorrido,
          entregue_em: pedido.entregue_em,
        },
      };
    }
    if (pedido.status === "devolvido") {
      return {
        ok: false,
        status: 409,
        code: "state_conflict",
        message: "Este pedido já foi devolvido.",
      };
    }
    if (input.proofId) {
      const { data: prova } = await admin
        .from("shipment_proofs")
        .select("id")
        .eq("organization_id", ctx.organizationId)
        .eq("order_id", pedido.order_id)
        .eq("id", input.proofId)
        .maybeSingle();
      if (!prova) {
        return {
          ok: false,
          status: 422,
          code: "validation_failed",
          message: "Comprovante não pertence a este pedido.",
        };
      }
    }
    const { error } = await admin
      .from("shipment_orders")
      .update({
        status: "entregue",
        entregue_em: ocorrido,
        ...(input.latitude != null ? { entregue_lat: input.latitude } : {}),
        ...(input.longitude != null ? { entregue_lng: input.longitude } : {}),
      })
      .eq("id", pedido.id)
      .eq("organization_id", ctx.organizationId);
    if (error) {
      return { ok: false, status: 500, code: "internal_error", message: "Erro ao registrar entrega." };
    }
    const { error: erroPedido } = await admin
      .from("commercial_orders")
      .update({ status: "entregue" })
      .eq("id", pedido.order_id)
      .eq("organization_id", ctx.organizationId);
    if (erroPedido) {
      return {
        ok: false,
        status: 500,
        code: "internal_error",
        message: "Entrega registrada, mas o pedido comercial não foi atualizado.",
      };
    }
    await audit({
      action: "motorista_app.order_status",
      actorUserId: ctx.userId,
      organizationId: ctx.organizationId,
      resourceType: "shipment_orders",
      resourceId: pedido.id,
      requestId: input.requestId,
      metadata: {
        driver_id: ctx.driverId,
        order_id: pedido.order_id,
        shipment_id: pedido.shipment_id,
        status: "entregue",
        proof_id: input.proofId ?? null,
        canal: "motorista_app",
      },
    });
    return {
      ok: true,
      data: {
        order_id: pedido.order_id,
        shipment_order_id: pedido.id,
        shipment_id: pedido.shipment_id,
        status: "entregue",
        ocorrido_em: ocorrido,
        entregue_em: ocorrido,
        proof_id: input.proofId ?? null,
      },
    };
  }

  // devolvido
  const motivo = input.motivo ?? null;
  if (!motivo || !MOTIVOS_DEVOLUCAO.includes(motivo)) {
    return {
      ok: false,
      status: 422,
      code: "validation_failed",
      message: "Informe um motivo de devolução válido.",
    };
  }
  if (pedido.status === "devolvido") {
    if (pedido.motivo === motivo) {
      return {
        ok: true,
        data: {
          order_id: pedido.order_id,
          shipment_order_id: pedido.id,
          shipment_id: pedido.shipment_id,
          status: "devolvido",
          motivo: pedido.motivo,
          ocorrido_em: ocorrido,
        },
      };
    }
    return {
      ok: false,
      status: 409,
      code: "state_conflict",
      message: "Este pedido já foi devolvido com outro motivo.",
    };
  }
  if (pedido.status === "entregue") {
    return {
      ok: false,
      status: 409,
      code: "state_conflict",
      message: "Este pedido já foi entregue.",
    };
  }
  const { error } = await admin
    .from("shipment_orders")
    .update({ status: "devolvido", motivo })
    .eq("id", pedido.id)
    .eq("organization_id", ctx.organizationId);
  if (error) {
    return { ok: false, status: 500, code: "internal_error", message: "Erro ao registrar devolução." };
  }
  await audit({
    action: "motorista_app.order_status",
    actorUserId: ctx.userId,
    organizationId: ctx.organizationId,
    resourceType: "shipment_orders",
    resourceId: pedido.id,
    requestId: input.requestId,
    metadata: {
      driver_id: ctx.driverId,
      order_id: pedido.order_id,
      shipment_id: pedido.shipment_id,
      status: "devolvido",
      motivo,
      canal: "motorista_app",
    },
  });
  return {
    ok: true,
    data: {
      order_id: pedido.order_id,
      shipment_order_id: pedido.id,
      shipment_id: pedido.shipment_id,
      status: "devolvido",
      motivo,
      ocorrido_em: ocorrido,
    },
  };
}
