/**
 * POST /api/v1/assistente/executar — executa UMA proposta confirmada.
 *
 * O botão Confirmar do chat bate aqui com `{acao, payload}`. Tudo é refeito
 * do zero: ação conhecida? papel mínimo (`piso`) atendido? payload válido no
 * Zod? preço recalculado do catálogo? Só então executa, audita e responde com
 * a mensagem + link. O payload do navegador é DADO NÃO CONFIÁVEL — a
 * confiança vem da sessão e do banco, nunca dele.
 *
 * Idempotência (B-5): `Idempotency-Key` é OBRIGATÓRIA. A chave é reivindicada
 * ANTES do efeito; a mesma chave + o mesmo corpo devolve a resposta gravada
 * (`Idempotent-Replayed: true`) sem executar de novo, mesmo sob clique duplo.
 * Mesma chave + outro payload é 409 `idempotency_conflict`. 4xx antes do
 * efeito libera a chave para retry; 5xx/incerto depois de iniciar grava a
 * resposta 500, para que o retry da mesma chave não duplique efeito.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ApiError } from "@/lib/api/types";
import { hashDaRequisicao, reservarIdempotencia } from "@/lib/api/idempotencia";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  ACOES_DO_ASSISTENTE,
  ehAcaoConhecida,
  executarProposta,
} from "@/lib/assistente/propostas";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const executarSchema = z.object({
  acao: z.string().trim().min(1).max(40),
  payload: z.record(z.string(), z.unknown()),
});

/** Chave de idempotência: 8–128 chars seguros, só no header (nunca query/body). */
const CHAVE_IDEMPOTENCIA = /^[A-Za-z0-9._:-]{8,128}$/;

/** Corpo devolvido (e gravado) no 5xx depois de a chave ter sido reivindicada. */
const ERRO_INTERNO = { error: { code: "internal_error", message: "Erro interno." } };

function responderReplay(
  resposta: { status: number; body: unknown },
  requestId: string,
): Response {
  const headers = { "Idempotent-Replayed": "true" };
  if (resposta.status >= 200 && resposta.status < 300) {
    return ok(resposta.body, {
      status: resposta.status === 201 ? 201 : 200,
      requestId,
      headers,
    });
  }
  const corpo = resposta.body as { error?: { code?: string; message?: string } } | null;
  return fail(corpo?.error?.code ?? "internal_error", corpo?.error?.message ?? "Erro interno.", resposta.status, {
    requestId,
    headers,
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const parsed = executarSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !ehAcaoConhecida(parsed.data.acao)) {
    return fail("validation_failed", "Ação desconhecida.", 422, { requestId });
  }
  const acao = parsed.data.acao;
  const def = ACOES_DO_ASSISTENTE[acao];

  // Piso da ação (espelha a rota equivalente): viewer conversa, mas não
  // confirma escrita. A checagem é AQUI, antes de qualquer efeito ou replay —
  // um usuário rebaixado não reusa um sucesso antigo.
  const authz = await requireRole(def.piso, { requestId, resource: def.recurso });
  if (!authz.ok) return authz.response;

  const chaveBruta = req.headers.get("Idempotency-Key");
  const chave = chaveBruta?.trim() ?? "";
  if (!CHAVE_IDEMPOTENCIA.test(chave)) {
    return fail(
      "validation_failed",
      "Idempotency-Key obrigatória (8 a 128 caracteres, apenas letras, números, ponto, dois-pontos, hífen e sublinhado).",
      422,
      { requestId },
    );
  }

  let reserva: Awaited<ReturnType<typeof reservarIdempotencia>>;
  try {
    reserva = await reservarIdempotencia(createAdminClient(), {
      orgId: authz.org.orgId,
      // Namespace por usuário: duas pessoas da mesma org com a mesma chave
      // não colidem; a org já é o tenant da tabela.
      endpoint: `assistente.executar:${authz.user.id}`,
      chave,
      requestHash: hashDaRequisicao({
        userId: authz.user.id,
        acao,
        payload: parsed.data.payload,
      }),
    });
  } catch {
    return fail("internal_error", "Não foi possível reservar a chave de idempotência.", 500, {
      requestId,
    });
  }

  if (reserva.estado === "replay") return responderReplay(reserva.resposta, requestId);
  if (reserva.estado === "conflito") {
    return fail(
      "idempotency_conflict",
      "Esta Idempotency-Key já foi usada com outro pedido.",
      409,
      { requestId },
    );
  }
  if (reserva.estado === "em_andamento") {
    return fail("conflict", "Já existe uma execução em andamento com esta Idempotency-Key.", 409, {
      requestId,
    });
  }
  if (reserva.estado === "erro") {
    return fail("internal_error", "Não foi possível reservar a chave de idempotência.", 500, {
      requestId,
    });
  }

  const supabase = await createClient();
  try {
    const resultado = await executarProposta(
      {
        organizationId: authz.org.orgId,
        userId: authz.user.id,
        role: authz.org.role,
        requestId,
        supabase,
        admin: createAdminClient(),
      },
      acao,
      parsed.data.payload,
    );
    await reserva.finalizar({ status: 201, body: resultado });
    return ok(resultado, { requestId, status: 201 });
  } catch (err) {
    if (err instanceof ApiError) {
      const status =
        err.status === 404 ? 404 : err.status === 409 ? 409 : err.status === 422 ? 422 : 500;
      if (status < 500) {
        // 4xx antes do efeito: libera a chave para o retry legítimo.
        await reserva.abortar();
        return fail(
          err.code as "validation_failed" | "not_found" | "conflict" | "internal_error",
          err.message,
          status,
          { requestId },
        );
      }
    }
    // 5xx/incerto depois de iniciar: grava a resposta 500 para que o retry da
    // mesma chave não duplique o efeito (nunca abortar aqui).
    await reserva.finalizar({ status: 500, body: ERRO_INTERNO });
    return fail("internal_error", "Erro interno.", 500, { requestId });
  }
}
