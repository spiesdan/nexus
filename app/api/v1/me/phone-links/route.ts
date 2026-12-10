/**
 * POST /api/v1/me/phone-links — ato 1 do vínculo telefone↔usuário.
 *
 * Emite um código de 6 dígitos para o owner/admin autenticado, ligado a
 * user + organização + sessão de auth. É o papel que o vínculo vai autorizar
 * depois; um agent não precisa (nem deve) vincular telefone. O código é mostrado UMA vez no app; a
 * pessoa o envia pelo WhatsApp para o número da empresa, e o ingest cria o
 * vínculo `pending` (ato 2). A aprovação in-app com MFA é o ato 3, em PR
 * separado.
 *
 * ═══ Prova de identidade no turno ═══
 *
 * Não basta estar logado: o gesto autoriza o telefone que depois vai confirmar
 * escrita pelo WhatsApp. Exigimos `aal2` com TOTP provado nos últimos 5 min.
 * Quem ainda não cadastrou segundo fator reconfirma a senha AGORA — o mínimo
 * explícito, sem inventar fator que o produto não tem. O `session_id` do JWT é
 * gravado para a trilha.
 *
 * ═══ Abuso ═══
 *
 * Três contadores independentes (usuário, organização, IP) antes de qualquer
 * trabalho caro. O código em claro não vai para log, auditoria nem banco.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { claimsDoAccessToken, mfaFrescoNoTurno } from "@/lib/auth/prova-de-mfa-no-turno";
import { authRateLimitedPorIdentificadores } from "@/lib/auth/rate-limit";
import { senhaConfere } from "@/lib/auth/reconfirmar-senha";
import { requireRole } from "@/lib/auth/require-role";
import { emitirCodigoDeVinculo } from "@/lib/auth/vinculo-de-telefone";
import { listarVinculosDoUsuario } from "@/lib/auth/vinculos-do-usuario";
import { validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const emitirSchema = z.object({
  /** Só para quem ainda não tem TOTP: reconfirmação da senha no turno. */
  password: z.string().min(1).max(200).optional(),
});

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "user_phones" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;

  const limitado = await authRateLimitedPorIdentificadores(
    "phone_link_issue",
    [
      { rotulo: "user", valor: user.id, limite: 5 },
      { rotulo: "org", valor: org.orgId, limite: 20 },
    ],
    { ip: 10, windowSec: 15 * 60 },
  );
  if (limitado) {
    await audit({
      action: "phone_link.refused",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "user_phone",
      requestId,
      metadata: { reason: "rate_limited" },
    });
    return fail("rate_limited", "Muitas tentativas. Aguarde alguns minutos.", 429, { requestId });
  }

  // `requireRole` acima já autenticou com `getUser()`. `getSession()` aqui NÃO
  // autentica: serve só para ler as claims do token que o cookie guarda
  // (`session_id`, `aal`, `amr`), o mesmo uso documentado em
  // `app/api/v1/auth/realtime-token/route.ts`.
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const claims = claimsDoAccessToken(session?.access_token);
  if (!claims) {
    // O vínculo tem de apontar para a sessão em que o código foi pedido. Sem
    // claims não há como provar QUAL turno pediu; falha fechado.
    return fail(
      "internal_error",
      "Não foi possível identificar a sessão. Entre novamente e repita o pedido.",
      500,
      { requestId },
    );
  }
  const sessionId = typeof claims.session_id === "string" ? claims.session_id : null;
  if (!sessionId) {
    return fail(
      "internal_error",
      "A sessão não trouxe identificador. Entre novamente e repita o pedido.",
      500,
      { requestId },
    );
  }

  let proofMethod: "totp" | "password" | null = null;
  if (mfaFrescoNoTurno(claims)) {
    proofMethod = "totp";
  } else {
    // Só chega aqui quem não provou TOTP agora. Quem TEM fator cadastrado não
    // troca a prova por senha: a sessão aal1 já teria sido barrada pelo
    // `requireRole`, e uma sessão aal2 antiga precisa de novo TOTP.
    const { data: fatores } = await supabase.auth.mfa.listFactors();
    const temTotp = Boolean(fatores?.totp?.some((f) => f.status === "verified"));

    if (!temTotp) {
      let input: z.infer<typeof emitirSchema> = {};
      try {
        input = await validateRequest(emitirSchema, req);
      } catch (err) {
        // Sem corpo é o caso normal de quem TEM TOTP e chegou aqui só porque a
        // prova expirou: a resposta certa é o 403 de MFA, não um 400 de JSON.
        if (err instanceof ApiError && err.code !== "body_malformed") {
          return fail(err.code, err.message, err.status, {
            details: err.details as Record<string, unknown> | undefined,
            requestId,
          });
        }
        if (!(err instanceof ApiError)) {
          return fail("internal_error", "Erro interno.", 500, { requestId });
        }
      }

      if (input.password && (await senhaConfere(user.email, input.password))) {
        proofMethod = "password";
      }
    }
  }

  if (!proofMethod) {
    await audit({
      action: "phone_link.refused",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "user_phone",
      requestId,
      metadata: { reason: "mfa_fresco_necessario" },
    });
    return fail(
      "mfa_required",
      "Confirme sua identidade agora: use o código do aplicativo autenticador ou reconfirme a senha.",
      403,
      { requestId, details: { window_seconds: 300 } },
    );
  }

  const admin = createAdminClient();
  let emitido: { codigo: string; publicId: string; expiraEm: string };
  try {
    emitido = await emitirCodigoDeVinculo({
      admin,
      organizationId: org.orgId,
      userId: user.id,
      sessionId,
      requestId,
    });
  } catch {
    // Nunca devolve o motivo cru: pode conter detalhe de configuração.
    return fail("internal_error", "Não foi possível gerar o código agora.", 500, { requestId });
  }

  await audit({
    action: "phone_link.code_issued",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "user_phone",
    requestId,
    metadata: {
      proof_method: proofMethod,
      session_id: sessionId,
      expires_at: emitido.expiraEm,
    },
  });

  // O CÓDIGO APARECE UMA VEZ E SÓ AQUI. Não vai para audit, log, Sentry nem
  // para o GET; gerar outro invalida este. `instructions` já traz o formato
  // exigido no WhatsApp (discriminador público + 6 dígitos).
  return ok(
    {
      code: emitido.codigo,
      expires_at: emitido.expiraEm,
      instructions:
        "Envie pelo WhatsApp da empresa a mensagem: vincular " +
        emitido.publicId +
        " " +
        emitido.codigo,
    },
    {
      status: 201,
      requestId,
      // Resposta com segredo curto não pode ficar em cache de proxy/navegador.
      headers: { "Cache-Control": "no-store" },
    },
  );
}

/**
 * GET /api/v1/me/phone-links — os vínculos do PRÓPRIO usuário.
 *
 * Sem MFA fresca de propósito: listar o que já é seu não autoriza nada. A
 * consulta filtra organização e usuário na própria cadeia; não existe parâmetro
 * de usuário no caminho nem no corpo. `no-store` porque a resposta tem telefone
 * (PII), mesmo mascarado na lista.
 */
export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "user_phones" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;

  try {
    const phone_links = await listarVinculosDoUsuario({
      admin: createAdminClient(),
      organizationId: org.orgId,
      userId: user.id,
    });
    return ok({ phone_links }, { requestId, headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("internal_error", "Não foi possível listar os vínculos agora.", 500, { requestId });
  }
}
