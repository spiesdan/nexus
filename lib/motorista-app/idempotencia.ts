/**
 * Idempotência da superfície do app motorista.
 *
 * Tabela própria (`motorista_app_idempotency`): unique por
 * `(organization_id, driver_id, endpoint, key)` — a chave é do principal
 * org+driver+rota, não do aparelho/token; re-login na mesma fila não duplica o
 * efeito. TTL mínimo de 7 dias (default 168 h) e claim atômico com
 * `status_code = 0` (mesmo protocolo de `lib/api/idempotencia.ts`, agora
 * escopado por motorista).
 */
import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { hashDaRequisicao } from "@/lib/api/idempotencia";

import { failApp, NO_STORE } from "./http";
import type { ContextoMotorista } from "./guard";

export type RespostaGravadaMotorista = { status: number; body: unknown };

export type ReservaMotorista =
  | {
      estado: "livre";
      finalizar: (resposta: RespostaGravadaMotorista) => Promise<void>;
      abortar: () => Promise<void>;
    }
  | { estado: "replay"; resposta: RespostaGravadaMotorista }
  | { estado: "conflito" }
  | { estado: "em_andamento" }
  | { estado: "erro"; erro: string };

const STATUS_EM_ANDAMENTO = 0;
const ESPERA_MS = 150;
const TENTATIVAS_DE_ESPERA = 20;
const TTL_MINIMO_HORAS = 7 * 24;

type Leitura = { estado: "ausente" } | { estado: "replay"; resposta: RespostaGravadaMotorista } | { estado: "conflito" } | { estado: "em_andamento" };

function normalizarLinha(linha: {
  request_hash: string;
  status_code: number;
  response_body: unknown;
}, requestHash: string): Leitura {
  if (String(linha.request_hash ?? "") !== requestHash) return { estado: "conflito" };
  if (linha.status_code === STATUS_EM_ANDAMENTO) return { estado: "em_andamento" };
  return {
    estado: "replay",
    resposta: { status: linha.status_code, body: linha.response_body },
  };
}

export async function reservarIdempotenciaMotorista(
  admin: SupabaseClient,
  args: {
    organizationId: string;
    driverId: string;
    endpoint: string;
    key: string;
    requestHash: string;
  },
): Promise<ReservaMotorista> {
  const ler = async (): Promise<Leitura | { estado: "erro"; erro: string }> => {
    const { data, error } = await admin
      .from("motorista_app_idempotency")
      .select("request_hash, status_code, response_body")
      .eq("organization_id", args.organizationId)
      .eq("driver_id", args.driverId)
      .eq("endpoint", args.endpoint)
      .eq("key", args.key)
      .maybeSingle();
    if (error) return { estado: "erro", erro: error.message };
    if (!data) return { estado: "ausente" };
    return normalizarLinha(data as unknown as { request_hash: string; status_code: number; response_body: unknown }, args.requestHash);
  };

  const esperar = async (): Promise<ReservaMotorista> => {
    for (let i = 0; i < TENTATIVAS_DE_ESPERA; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, ESPERA_MS));
      const leitura = await ler();
      if (leitura.estado === "replay") return leitura;
      if (leitura.estado === "conflito") return leitura;
      if (leitura.estado === "erro") return leitura;
      if (leitura.estado === "ausente") break; // vencedor abortou
    }
    return { estado: "em_andamento" };
  };

  const leitura = await ler();
  if (leitura.estado === "erro") return leitura;
  if (leitura.estado === "replay" || leitura.estado === "conflito") return leitura;
  if (leitura.estado === "em_andamento") return esperar();

  const { error } = await admin.from("motorista_app_idempotency").insert({
    organization_id: args.organizationId,
    driver_id: args.driverId,
    endpoint: args.endpoint,
    key: args.key,
    request_hash: args.requestHash,
    status_code: STATUS_EM_ANDAMENTO,
    response_body: null,
  });
  if (error?.code === "23505") return esperar();
  if (error) return { estado: "erro", erro: error.message };

  return {
    estado: "livre",
    finalizar: async (resposta) => {
      await admin
        .from("motorista_app_idempotency")
        .update({ status_code: resposta.status, response_body: resposta.body as never })
        .eq("organization_id", args.organizationId)
        .eq("driver_id", args.driverId)
        .eq("endpoint", args.endpoint)
        .eq("key", args.key)
        .eq("status_code", STATUS_EM_ANDAMENTO);
    },
    abortar: async () => {
      await admin
        .from("motorista_app_idempotency")
        .delete()
        .eq("organization_id", args.organizationId)
        .eq("driver_id", args.driverId)
        .eq("endpoint", args.endpoint)
        .eq("key", args.key)
        .eq("status_code", STATUS_EM_ANDAMENTO);
    },
  };
}

export type InicioIdempotencia =
  | { ok: true; reserva: Extract<ReservaMotorista, { estado: "livre" }> }
  | { ok: false; response: NextResponse };

export async function iniciarIdempotenciaMotorista(
  req: NextRequest,
  admin: SupabaseClient,
  ctx: ContextoMotorista,
  args: { endpoint: string; body: unknown; requestId: string },
): Promise<InicioIdempotencia> {
  const chaveBruta = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!chaveBruta || chaveBruta.length > 200) {
    return {
      ok: false,
      response: failApp("validation_failed", "Informe Idempotency-Key (1 a 200 caracteres).", 422, {
        requestId: args.requestId,
      }),
    };
  }

  const requestHash = hashDaRequisicao(args.body);
  const reserva = await reservarIdempotenciaMotorista(admin, {
    organizationId: ctx.organizationId,
    driverId: ctx.driverId,
    endpoint: args.endpoint,
    key: chaveBruta,
    requestHash,
  });

  if (reserva.estado === "replay") {
    const resposta = NextResponse.json(reserva.resposta.body, {
      status: reserva.resposta.status,
      headers: {
        "Cache-Control": NO_STORE,
        "X-Request-Id": args.requestId,
        "Idempotency-Replayed": "true",
      },
    });
    return { ok: false, response: resposta };
  }
  if (reserva.estado === "conflito") {
    return {
      ok: false,
      response: failApp(
        "idempotency_conflict",
        "A mesma Idempotency-Key foi usada com outro corpo.",
        409,
        { requestId: args.requestId },
      ),
    };
  }
  if (reserva.estado === "em_andamento") {
    return {
      ok: false,
      response: failApp(
        "idempotency_in_progress",
        "Esta operação ainda está em andamento. Tente novamente.",
        409,
        { requestId: args.requestId },
      ),
    };
  }
  if (reserva.estado === "erro") {
    return {
      ok: false,
      response: failApp("internal_error", "Erro ao controlar idempotência.", 500, {
        requestId: args.requestId,
      }),
    };
  }
  return { ok: true, reserva };
}

/** Conclui uma resposta canônica já montada e guarda o corpo para replay. */
export async function finalizarRespostaIdempotente(
  reserva: Extract<ReservaMotorista, { estado: "livre" }>,
  response: NextResponse,
  requestId: string,
): Promise<NextResponse> {
  const corpo = (await response.clone().json().catch(() => null)) as unknown;
  if (response.status >= 200 && response.status < 300 && corpo) {
    await reserva.finalizar({ status: response.status, body: corpo });
  } else {
    await reserva.abortar();
  }
  response.headers.set("X-Request-Id", requestId);
  return response;
}

export const TTL_IDEMPOTENCIA_HORAS = TTL_MINIMO_HORAS;
