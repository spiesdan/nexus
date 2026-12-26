/**
 * Gate fail-closed de publicação/despacho (P1, C-08/A-05).
 *
 * Regras:
 *  - complemento de checagem indisponível, resposta nula ou timeout → 503
 *    (nunca libera por omissão);
 *  - qualquer pendência (Google check, seleção/limite 200, separação,
 *    equipe, versão/CAS) → 422 JSON estruturado com motivo por pendência;
 *  - versão obsoleta/concorrente → 409;
 *  - só com zero pendências o BFF assina um grant curto (HMAC-SHA256, exp
 *    <=60 s, ligado a org/company/order/ação/versão) que a zona exige no
 *    endpoint de publicação — chamada direta sem grant é recusada pela zona.
 *
 * O segredo vive só no env (`EXPEDICAO_GATE_SIGNING_SECRET`, >=32 chars);
 * ausente/curto fecha o gate (503), sem fallback.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import { env } from "@/lib/env";

export const GATE_GRANT_TTL_SEGUNDOS = 60;

export class GateIndisponivelError extends Error {
  constructor(message = "Gate de publicação indisponível.") {
    super(message);
    this.name = "GateIndisponivelError";
  }
}

export interface PendenciaPublicacao {
  regra: string;
  recurso: string;
  motivo: string;
  como_resolver: string;
}

export interface EntradaAvaliacaoGate {
  acao: "publicar" | "despachar";
  pendencias: PendenciaPublicacao[] | null;
  complementoDisponivel: boolean;
  versaoAtual?: number | null;
  versaoInformada?: number | null;
}

export type ResultadoAvaliacaoGate =
  | { ok: true }
  | {
      ok: false;
      status: 422 | 409 | 503;
      codigo: "gate_publicacao" | "state_conflict" | "unavailable";
      pendencias: PendenciaPublicacao[];
    };

function pendencia(regra: string, motivo: string, como_resolver: string): PendenciaPublicacao {
  return { regra, recurso: "ordem", motivo, como_resolver };
}

export function avaliarGatePublicacao(entrada: EntradaAvaliacaoGate): ResultadoAvaliacaoGate {
  if (!entrada.complementoDisponivel || entrada.pendencias === null) {
    return {
      ok: false,
      status: 503,
      codigo: "unavailable",
      pendencias: [
        pendencia(
          "complemento_indisponivel",
          "A checagem de regras da Expedição está indisponível.",
          "Tente novamente quando o complemento responder.",
        ),
      ],
    };
  }
  const pendencias = [...entrada.pendencias];
  if (
    typeof entrada.versaoAtual === "number" &&
    typeof entrada.versaoInformada === "number" &&
    entrada.versaoInformada !== entrada.versaoAtual
  ) {
    pendencias.unshift(
      pendencia(
        "versao_cas",
        "A versão informada não é a versão atual da ordem.",
        "Recarregue a ordem e repita com a versão atual.",
      ),
    );
  }
  if (pendencias.length > 0) {
    const soCas =
      pendencias.length === 1 && pendencias[0]?.regra === "versao_cas";
    return {
      ok: false,
      status: soCas ? 409 : 422,
      codigo: soCas ? "state_conflict" : "gate_publicacao",
      pendencias,
    };
  }
  return { ok: true };
}

const grantSchema = z
  .object({
    v: z.literal(1),
    org_id: z.string().uuid(),
    company_uuid: z.string().uuid(),
    order_id: z.string().min(1).max(200),
    acao: z.enum(["publicar", "despachar"]),
    versao: z.number().int().nonnegative(),
    jti: z.string().uuid(),
    iat: z.number().int(),
    exp: z.number().int(),
  })
  .strict();

export type GrantGate = z.infer<typeof grantSchema>;

function segredoGate(): Buffer {
  const bruto = env.EXPEDICAO_GATE_SIGNING_SECRET?.trim() ?? "";
  if (bruto.length < 32) throw new GateIndisponivelError();
  return Buffer.from(bruto, "utf8");
}

function assinar(payloadB64: string, segredo: Buffer): string {
  return createHmac("sha256", segredo).update(payloadB64, "utf8").digest("base64url");
}

export function assinarAutorizacaoGate(input: {
  organizationId: string;
  companyUuid: string;
  orderId: string;
  acao: "publicar" | "despachar";
  versao: number;
  agora?: number;
}): { grant: string; exp: number } {
  const segredo = segredoGate();
  const agora = input.agora ?? Math.floor(Date.now() / 1000);
  const claims: GrantGate = {
    v: 1,
    org_id: input.organizationId,
    company_uuid: input.companyUuid,
    order_id: input.orderId,
    acao: input.acao,
    versao: input.versao,
    jti: randomUUID(),
    iat: agora,
    exp: agora + GATE_GRANT_TTL_SEGUNDOS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const grant = `${payloadB64}.${assinar(payloadB64, segredo)}`;
  return { grant, exp: claims.exp };
}

export function validarAutorizacaoGate(
  grant: string,
  esperado: {
    organizationId: string;
    companyUuid: string;
    orderId: string;
    acao: "publicar" | "despachar";
    versao: number;
    agora?: number;
  },
): boolean {
  if (typeof grant !== "string") return false;
  const partes = grant.split(".");
  if (partes.length !== 2) return false;
  const [payloadB64, assinatura] = partes as [string, string];
  let segredo: Buffer;
  try {
    segredo = segredoGate();
  } catch {
    return false;
  }
  const esperada = Buffer.from(assinar(payloadB64, segredo), "utf8");
  const recebida = Buffer.from(assinatura, "utf8");
  if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) return false;
  let bruto: unknown;
  try {
    bruto = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return false;
  }
  const parsed = grantSchema.safeParse(bruto);
  if (!parsed.success) return false;
  const claims = parsed.data;
  const agora = esperado.agora ?? Math.floor(Date.now() / 1000);
  if (claims.exp <= agora || claims.iat > agora + 5 || claims.exp - claims.iat > 65) return false;
  return (
    claims.org_id === esperado.organizationId &&
    claims.company_uuid === esperado.companyUuid &&
    claims.order_id === esperado.orderId &&
    claims.acao === esperado.acao &&
    claims.versao === esperado.versao
  );
}

const respostaComplementoSchema = z
  .object({
    versao_atual: z.number().int().nonnegative().nullable().optional(),
    pendencias: z
      .array(
        z
          .object({
            regra: z.string().min(1).max(80),
            recurso: z.string().min(1).max(200),
            motivo: z.string().min(1).max(300),
            como_resolver: z.string().min(1).max(300),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

export interface ContextoComplementoGate {
  organizationId: string;
  companyUuid: string;
  orderId: string;
  acao: "publicar" | "despachar";
  versaoInformada: number;
}

export interface ResultadoComplementoGate {
  complementoDisponivel: boolean;
  versaoAtual: number | null;
  pendencias: PendenciaPublicacao[] | null;
}

export type VerificadorComplementoGate = (
  ctx: ContextoComplementoGate,
) => Promise<ResultadoComplementoGate>;

/**
 * Verificador HTTP padrão do complemento Nexus (servidor-a-servidor, timeout
 * curto, sem redirect, resposta estrita). Sem URL configurada ou qualquer
 * erro/timeout → indisponível (fail-closed) — nunca libera por omissão.
 */
export async function verificarComplementoGateHttp(
  ctx: ContextoComplementoGate,
): Promise<ResultadoComplementoGate> {
  const base = env.EXPEDICAO_GATE_COMPLEMENTO_URL?.trim() ?? "";
  const segredo = env.EXPEDICAO_GATE_COMPLEMENTO_SECRET?.trim() ?? "";
  if (!base || segredo.length < 32) {
    return { complementoDisponivel: false, versaoAtual: null, pendencias: null };
  }
  try {
    const url = new URL("/api/internal/expedicao/gate/publicacao", base);
    const resp = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "content-type": "application/json",
        "x-internal-secret": segredo,
      },
      body: JSON.stringify({
        organization_id: ctx.organizationId,
        company_uuid: ctx.companyUuid,
        order_id: ctx.orderId,
        acao: ctx.acao,
        versao_informada: ctx.versaoInformada,
      }),
    });
    if (!resp.ok) return { complementoDisponivel: false, versaoAtual: null, pendencias: null };
    const parsed = respostaComplementoSchema.safeParse(await resp.json());
    if (!parsed.success) return { complementoDisponivel: false, versaoAtual: null, pendencias: null };
    return {
      complementoDisponivel: true,
      versaoAtual: parsed.data.versao_atual ?? null,
      pendencias: parsed.data.pendencias,
    };
  } catch {
    return { complementoDisponivel: false, versaoAtual: null, pendencias: null };
  }
}
