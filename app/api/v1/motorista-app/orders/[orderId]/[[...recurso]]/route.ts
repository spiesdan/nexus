/**
 * Rotas do pedido no app motorista:
 *   GET  orders/:orderId                          — projeção do pedido
 *   GET  orders/:orderId/proofs                   — metadados + URL assinada da foto
 *   POST orders/:orderId/update-activity          — chegar/entregar/devolver
 *   POST orders/:orderId/fail                     — devolver com motivo do Nexus
 *   POST orders/:orderId/capture-photo            — 1 foto por pedido (base64, ≤10 MB)
 * Demais sub-rotas (capture-signature, capture-qr, returned, files/base64…) → 501.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { detectarTipoImagem, mimeDaImagem } from "@/lib/comercial/imagem";
import { logger } from "@/lib/logger";
import { MOTIVOS_DEVOLUCAO, type MotivoDevolucao } from "@/lib/schemas/expedicao";
import {
  aplicarAtividadeDoPedido,
  carregarPedidoDoMotorista,
  normalizarAtividade,
  ocorridoEmValido,
  type StatusAtividade,
} from "@/lib/motorista-app/entregas";
import { resolverEscopoCarga } from "@/lib/motorista-app/expedicao";
import { failApp, lerJsonLimitado, okApp } from "@/lib/motorista-app/http";
import {
  limitarRotaMotorista,
  requireMotoristaApp,
  type ContextoMotorista,
} from "@/lib/motorista-app/guard";
import {
  finalizarRespostaIdempotente,
  iniciarIdempotenciaMotorista,
} from "@/lib/motorista-app/idempotencia";
import { projetarPedidos } from "@/lib/motorista-app/pedidos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const MAX_FOTO_BYTES = 10 * 1024 * 1024;
const MAX_FOTO_BODY_BYTES = 15 * 1024 * 1024;

const atualizarSchema = z.object({
  activity: z.string().optional(),
  status: z.string().optional(),
  motivo: z.enum(MOTIVOS_DEVOLUCAO).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  ocorrido_em: z.string().optional(),
  proof: z.unknown().optional(),
  proof_id: z.string().uuid().optional(),
});

const failSchema = z.object({
  motivo: z.enum(MOTIVOS_DEVOLUCAO).optional(),
  reason: z.enum(MOTIVOS_DEVOLUCAO).optional(),
  note: z.string().max(1000).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  ocorrido_em: z.string().optional(),
});

const fotoSchema = z.object({
  photo: z.string().optional(),
  photos: z.array(z.string()).max(4).optional(),
  foto_base64: z.string().optional(),
  observacao: z.string().trim().max(500).optional(),
});

async function carregarLinhaAtribuida(
  admin: ReturnType<typeof createAdminClient>,
  ctx: ContextoMotorista,
  orderId: string,
) {
  const { data } = await admin
    .from("shipment_orders")
    .select("id, shipment_id, order_id, status, sequencia, destination_id")
    .eq("organization_id", ctx.organizationId)
    .eq("order_id", orderId)
    .maybeSingle();
  if (!data) return null;
  const linha = data as unknown as {
    id: string;
    shipment_id: string;
    order_id: string;
    status: string;
    sequencia: number;
    destination_id: string | null;
  };
  const escopo = await resolverEscopoCarga(admin, ctx.organizationId, ctx.driverId, linha.shipment_id);
  if (!escopo || !escopo.pedidosPermitidos.has(linha.id)) return null;
  return linha;
}

function fotosDoCorpo(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const v = data as { photo?: unknown; photos?: unknown; foto_base64?: unknown };
  if (Array.isArray(v.photos)) return v.photos.length === 1 && typeof v.photos[0] === "string" ? v.photos[0] : null;
  if (typeof v.photo === "string" && v.photo) return v.photo;
  if (typeof v.foto_base64 === "string" && v.foto_base64) return v.foto_base64;
  return null;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string; recurso?: string[] }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "orders/detalhe" });
  if (!auth.ok) return auth.response;

  const { orderId, recurso } = await params;
  const admin = createAdminClient();
  const linha = await carregarLinhaAtribuida(admin, auth.ctx, orderId);
  if (!linha) return failApp("not_found", "Pedido não encontrado.", 404, { requestId });

  if (!recurso || recurso.length === 0) {
    const [projecao] = await projetarPedidos(admin, auth.ctx.organizationId, [linha]);
    return okApp(projecao, { requestId });
  }
  if (recurso.length === 1 && recurso[0] === "proofs") {
    const { data: prova } = await admin
      .from("shipment_proofs")
      .select("id, order_id, storage_path, observacao, created_at")
      .eq("organization_id", auth.ctx.organizationId)
      .eq("order_id", orderId)
      .maybeSingle();
    if (!prova) return okApp([], { requestId });
    const p = prova as unknown as {
      id: string;
      order_id: string;
      storage_path: string;
      observacao: string | null;
      created_at: string;
    };
    const { data: assinada, error } = await admin.storage
      .from("delivery-proofs")
      .createSignedUrl(p.storage_path, 300);
    if (error || !assinada?.signedUrl) {
      logger.error("[motorista-app] falha ao assinar comprovante", { requestId });
      return failApp("internal_error", "Erro ao abrir o comprovante.", 500, { requestId });
    }
    return okApp(
      [
        {
          id: p.id,
          order_id: p.order_id,
          method: "photo",
          created_at: p.created_at,
          ...(p.observacao ? { observacao: p.observacao } : {}),
          url: assinada.signedUrl,
          url_expira_em: new Date(Date.now() + 300_000).toISOString(),
        },
      ],
      { requestId },
    );
  }
  return failApp("n2_nao_habilitado", "Disponível em fase posterior.", 501, { requestId });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string; recurso?: string[] }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "orders/mutacao" });
  if (!auth.ok) return auth.response;

  const { orderId, recurso } = await params;
  const acao = recurso?.length === 1 ? recurso[0] : null;
  if (acao !== "update-activity" && acao !== "fail" && acao !== "capture-photo") {
    return failApp("n2_nao_habilitado", "Disponível em fase posterior.", 501, { requestId });
  }

  const limiteRota =
    acao === "capture-photo"
      ? await limitarRotaMotorista(auth.ctx, "orders/capture-photo", 30, 3600)
      : await limitarRotaMotorista(auth.ctx, `orders/${acao}`, 120, 60);
  if (limiteRota !== null) {
    return failApp("rate_limited", "Muitas requisições. Tente de novo em instantes.", 429, {
      requestId,
      headers: { "Retry-After": String(limiteRota) },
    });
  }

  const maxBytes = acao === "capture-photo" ? MAX_FOTO_BODY_BYTES : 300 * 1024;
  const lido = await lerJsonLimitado(req, maxBytes);
  if (!lido.ok) return failApp(lido.code, lido.message, lido.status, { requestId });

  const admin = createAdminClient();

  if (acao === "update-activity") {
    const parsed = atualizarSchema.safeParse(lido.data);
    if (!parsed.success) {
      return failApp("validation_failed", "Dados inválidos.", 422, {
        requestId,
        details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      });
    }
    const bruto = parsed.data.activity ?? parsed.data.status;
    const status = bruto ? normalizarAtividade(bruto) : null;
    if (!status) {
      return failApp("validation_failed", "Atividade inválida.", 422, { requestId });
    }
    const ocorrido = ocorridoEmValido(parsed.data.ocorrido_em);
    if (!ocorrido.ok) return failApp("validation_failed", ocorrido.message, 422, { requestId });
    if (status === "devolvido" && !parsed.data.motivo) {
      return failApp("validation_failed", "Devolução pede o motivo.", 422, { requestId });
    }
    const proofId =
      parsed.data.proof_id ??
      (typeof parsed.data.proof === "string" ? parsed.data.proof : null);

    const inicio = await iniciarIdempotenciaMotorista(req, admin, auth.ctx, {
      endpoint: `POST orders/${orderId}/update-activity`,
      body: parsed.data,
      requestId,
    });
    if (!inicio.ok) return inicio.response;
    try {
      const carregado = await carregarPedidoDoMotorista(admin, auth.ctx, orderId);
      if (!carregado) {
        await inicio.reserva.abortar();
        return failApp("not_found", "Pedido não encontrado.", 404, { requestId });
      }
      const resultado = await aplicarAtividadeDoPedido(
        admin,
        auth.ctx,
        carregado.pedido,
        carregado.cargaStatus,
        {
          status: status as StatusAtividade,
          motivo: parsed.data.motivo ?? null,
          ocorridoEm: ocorrido.iso,
          latitude: parsed.data.latitude ?? null,
          longitude: parsed.data.longitude ?? null,
          proofId,
          requestId,
        },
      );
      if (!resultado.ok) {
        await inicio.reserva.abortar();
        return failApp(resultado.code, resultado.message, resultado.status, { requestId });
      }
      const res = okApp(resultado.data, { requestId });
      return finalizarRespostaIdempotente(inicio.reserva, res, requestId);
    } catch (err) {
      await inicio.reserva.abortar();
      logger.error("[motorista-app] erro em update-activity", {
        requestId,
        error: err instanceof Error ? err.name : "unknown",
      });
      return failApp("internal_error", "Erro ao registrar atividade.", 500, { requestId });
    }
  }

  if (acao === "fail") {
    const parsed = failSchema.safeParse(lido.data);
    if (!parsed.success) {
      return failApp("validation_failed", "Dados inválidos.", 422, {
        requestId,
        details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      });
    }
    const motivo = (parsed.data.motivo ?? parsed.data.reason) as MotivoDevolucao | undefined;
    if (!motivo) {
      return failApp("validation_failed", "Informe um motivo de devolução válido.", 422, {
        requestId,
      });
    }
    const ocorrido = ocorridoEmValido(parsed.data.ocorrido_em);
    if (!ocorrido.ok) return failApp("validation_failed", ocorrido.message, 422, { requestId });

    const inicio = await iniciarIdempotenciaMotorista(req, admin, auth.ctx, {
      endpoint: `POST orders/${orderId}/fail`,
      body: parsed.data,
      requestId,
    });
    if (!inicio.ok) return inicio.response;
    try {
      const carregado = await carregarPedidoDoMotorista(admin, auth.ctx, orderId);
      if (!carregado) {
        await inicio.reserva.abortar();
        return failApp("not_found", "Pedido não encontrado.", 404, { requestId });
      }
      const resultado = await aplicarAtividadeDoPedido(
        admin,
        auth.ctx,
        carregado.pedido,
        carregado.cargaStatus,
        {
          status: "devolvido",
          motivo,
          ocorridoEm: ocorrido.iso,
          latitude: parsed.data.latitude ?? null,
          longitude: parsed.data.longitude ?? null,
          requestId,
        },
      );
      if (!resultado.ok) {
        await inicio.reserva.abortar();
        return failApp(resultado.code, resultado.message, resultado.status, { requestId });
      }
      const res = okApp(resultado.data, { requestId });
      return finalizarRespostaIdempotente(inicio.reserva, res, requestId);
    } catch (err) {
      await inicio.reserva.abortar();
      logger.error("[motorista-app] erro em fail", {
        requestId,
        error: err instanceof Error ? err.name : "unknown",
      });
      return failApp("internal_error", "Erro ao registrar devolução.", 500, { requestId });
    }
  }

  // capture-photo: somente foto única, base64 sem data URI, <=10 MB decodificados.
  const parsed = fotoSchema.safeParse(lido.data);
  if (!parsed.success) {
    return failApp("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const temMaisDeUmaFonte =
    Boolean(parsed.data.photos) && (Boolean(parsed.data.photo) || Boolean(parsed.data.foto_base64));
  const b64 = temMaisDeUmaFonte ? null : fotosDoCorpo(parsed.data);
  if (!b64) {
    return failApp(
      "validation_failed",
      "Envie exatamente uma foto por pedido (photos:[1] ou foto_base64).",
      422,
      { requestId },
    );
  }
  if (/^data:/i.test(b64) || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    return failApp("validation_failed", "Foto em base64 inválida (sem data URI).", 422, {
      requestId,
    });
  }
  if (b64.length > Math.ceil((MAX_FOTO_BYTES * 4) / 3) + 4) {
    return failApp("validation_failed", "Foto de até 10 MB.", 422, { requestId });
  }
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length <= 0 || bytes.length > MAX_FOTO_BYTES) {
    return failApp("validation_failed", "Foto de até 10 MB.", 422, { requestId });
  }
  const ext = detectarTipoImagem(bytes);
  if (!ext) {
    return failApp("validation_failed", "Só foto (JPEG, PNG ou WebP).", 422, { requestId });
  }

  const inicio = await iniciarIdempotenciaMotorista(req, admin, auth.ctx, {
    endpoint: `POST orders/${orderId}/capture-photo`,
    body: parsed.data,
    requestId,
  });
  if (!inicio.ok) return inicio.response;
  try {
    const carregado = await carregarPedidoDoMotorista(admin, auth.ctx, orderId);
    if (!carregado) {
      await inicio.reserva.abortar();
      return failApp("not_found", "Pedido não encontrado.", 404, { requestId });
    }
    if (carregado.cargaStatus !== "em_rota") {
      await inicio.reserva.abortar();
      return failApp("state_conflict", "A carga não está em rota.", 409, { requestId });
    }
    if (carregado.pedido.status === "entregue" || carregado.pedido.status === "devolvido") {
      await inicio.reserva.abortar();
      return failApp("state_conflict", "Pedido já finalizado.", 409, { requestId });
    }
    const caminho = `${auth.ctx.organizationId}/${orderId}/${randomUUID()}.${ext}`;
    const { error: erroUpload } = await admin.storage
      .from("delivery-proofs")
      .upload(caminho, bytes, { contentType: mimeDaImagem(ext), upsert: false });
    if (erroUpload) {
      await inicio.reserva.abortar();
      logger.error("[motorista-app] erro no upload da foto", { requestId });
      return failApp("internal_error", "Erro ao guardar a foto.", 500, { requestId });
    }
    const { data: prova, error: erroProva } = await admin
      .from("shipment_proofs")
      .upsert(
        {
          organization_id: auth.ctx.organizationId,
          shipment_id: carregado.pedido.shipment_id,
          order_id: orderId,
          storage_path: caminho,
          observacao: parsed.data.observacao ?? null,
          created_by: auth.ctx.userId,
        },
        { onConflict: "order_id" },
      )
      .select("id, created_at")
      .single();
    if (erroProva || !prova) {
      await admin.storage.from("delivery-proofs").remove([caminho]);
      await inicio.reserva.abortar();
      logger.error("[motorista-app] erro ao registrar prova", { requestId, code: erroProva?.code });
      return failApp("internal_error", "Erro ao registrar o comprovante.", 500, { requestId });
    }
    const linhaProva = prova as unknown as { id: string; created_at: string };
    await audit({
      action: "motorista_app.proof_uploaded",
      actorUserId: auth.ctx.userId,
      organizationId: auth.ctx.organizationId,
      resourceType: "shipment_proofs",
      resourceId: linhaProva.id,
      requestId,
      metadata: {
        driver_id: auth.ctx.driverId,
        order_id: orderId,
        shipment_id: carregado.pedido.shipment_id,
        method: "photo",
        canal: "motorista_app",
      },
    });
    const res = okApp(
      {
        id: linhaProva.id,
        order_id: orderId,
        shipment_id: carregado.pedido.shipment_id,
        method: "photo",
        created_at: linhaProva.created_at,
      },
      { requestId, status: 201 },
    );
    return finalizarRespostaIdempotente(inicio.reserva, res, requestId);
  } catch (err) {
    await inicio.reserva.abortar();
    logger.error("[motorista-app] erro em capture-photo", {
      requestId,
      error: err instanceof Error ? err.name : "unknown",
    });
    return failApp("internal_error", "Erro ao enviar a foto.", 500, { requestId });
  }
}
