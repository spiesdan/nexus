/**
 * Cola HTTP das mutações do Recorte 2 (escrita de cargas no BFF do console).
 *
 * `Idempotency-Key` obrigatória com reserva forte em `idempotency_keys`
 * (org, endpoint, chave, hash de payload): a mesma chave + mesmo payload
 * devolve a resposta gravada com `Idempotency-Replayed: true`; mesma chave +
 * outro payload → 409 `idempotency_conflict`; requisição concorrente com a
 * mesma chave → espera o vencedor ou 409 `idempotency_in_progress`. Só
 * sucesso (200/201) é gravado; erro aborta a reserva para não travar a chave.
 * Nenhum corpo/segredo é logado.
 */
import { NextResponse, type NextRequest } from "next/server";

import { hashDaRequisicao, reservarIdempotencia } from "@/lib/api/idempotencia";
import { fail, ok } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";

import { CARGAS_CONSOLE_HEADERS, comHeadersCargasConsole } from "./cargas-console";
import { responderErroCargaEscrita } from "./cargas-escrita";

type ClienteBanco = ReturnType<typeof createAdminClient>;

export type ResultadoEscritaCarga = {
  status: 200 | 201;
  data: unknown;
  meta?: Record<string, unknown>;
};

function erroIdem(
  codigo: string,
  mensagem: string,
  status: number,
  requestId: string,
): NextResponse {
  return comHeadersCargasConsole(
    fail(codigo, mensagem, status, {
      requestId,
      headers: { ...CARGAS_CONSOLE_HEADERS },
    }),
  );
}

export async function responderEscritaComIdempotencia(input: {
  requestId: string;
  organizationId: string;
  endpoint: string;
  chave: string;
  payloadHash: unknown;
  admin?: ClienteBanco;
  executar: () => Promise<ResultadoEscritaCarga>;
}): Promise<NextResponse> {
  const admin = input.admin ?? createAdminClient();
  let reserva;
  try {
    reserva = await reservarIdempotencia(admin, {
      orgId: input.organizationId,
      endpoint: input.endpoint,
      chave: input.chave,
      requestHash: hashDaRequisicao(input.payloadHash),
    });
  } catch {
    return erroIdem("unavailable", "Serviço indisponível.", 503, input.requestId);
  }

  if (reserva.estado === "conflito") {
    return erroIdem(
      "idempotency_conflict",
      "Idempotency-Key reutilizada com outro payload.",
      409,
      input.requestId,
    );
  }
  if (reserva.estado === "em_andamento") {
    return erroIdem(
      "idempotency_in_progress",
      "Requisição em andamento para esta Idempotency-Key.",
      409,
      input.requestId,
    );
  }
  if (reserva.estado === "erro") {
    return erroIdem("unavailable", "Serviço indisponível.", 503, input.requestId);
  }
  if (reserva.estado === "replay") {
    const resposta = reserva.resposta;
    return comHeadersCargasConsole(
      NextResponse.json(resposta.body as Record<string, unknown>, {
        status: resposta.status,
        headers: {
          ...CARGAS_CONSOLE_HEADERS,
          "X-Request-Id": input.requestId,
          "Idempotency-Replayed": "true",
        },
      }),
    );
  }

  try {
    const resultado = await input.executar();
    const body = resultado.meta
      ? { data: resultado.data, meta: resultado.meta }
      : { data: resultado.data };
    await reserva.finalizar({ status: resultado.status, body });
    return comHeadersCargasConsole(
      ok(resultado.data, {
        status: resultado.status,
        ...(resultado.meta ? { meta: resultado.meta } : {}),
        requestId: input.requestId,
        headers: { ...CARGAS_CONSOLE_HEADERS },
      }),
    );
  } catch (erro) {
    await reserva.abortar();
    return comHeadersCargasConsole(responderErroCargaEscrita(erro, input.requestId));
  }
}

export function temQueryCargaEscrita(req: NextRequest): boolean {
  return [...req.nextUrl.searchParams.keys()].length > 0;
}

export function respostaPapelNegadoCargaEscrita(
  requestId: string,
  mensagem = "Permissão insuficiente para esta ação.",
): NextResponse {
  return comHeadersCargasConsole(
    fail("forbidden_role", mensagem, 403, {
      requestId,
      headers: { ...CARGAS_CONSOLE_HEADERS },
    }),
  );
}
