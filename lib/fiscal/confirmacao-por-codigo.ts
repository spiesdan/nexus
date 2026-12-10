/**
 * O CÓDIGO DE CONFIRMAÇÃO DA ESCRITA FISCAL — leitura e consumo no ingest.
 *
 * O agente propõe; o dono confirma com um código de 6 dígitos no WhatsApp. O
 * código é **sinal de intenção**, não autorização: cancelamento e CC-e ainda
 * exigem aprovação in-app com MFA. O que este módulo garante é o básico:
 *
 *   - o código em claro NUNCA é gravado (`token_hash` = HMAC-SHA256 com salt
 *     por proposta, segredo só no servidor);
 *   - o consumo é atômico (`UPDATE ... WHERE consumed_at IS NULL RETURNING`):
 *     dois cliques/duas entregas do mesmo código produzem UM efeito;
 *   - 3 tentativas erradas matam a proposta; a 4ª já encontra `dead`;
 *   - proposta expirada não consome e não chama nada externo.
 *
 * O ingest chama `interceptarCodigoDeConfirmacao` antes do INSERT em `messages`
 * e grava um corpo redigido. Sem isso, o código ficaria no histórico, no
 * preview da conversa e no contexto do modelo.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** O que fica em `messages.body` e no preview quando o código é interceptado. */
export const CORPO_REDIGIDO = "[código de confirmação]";

/** Teto de tentativas erradas. A terceira errada mata a proposta. */
export const MAX_TENTATIVAS = 3;

export type AcaoFiscal = "corrigir" | "cancelar" | "carta_correcao";

export interface PropostaConfirmada {
  id: string;
  invoice_id: string;
  action: AcaoFiscal;
  payload: Record<string, unknown>;
  estado_antes: Record<string, unknown>;
}

export type ResultadoDoCodigo =
  | { interceptado: true; resultado: "confirmada"; proposta: PropostaConfirmada }
  | { interceptado: true; resultado: "codigo_errado"; tentativas_restantes: number }
  | {
      interceptado: true;
      resultado: "expirada" | "proposta_morta" | "corrida_perdida" | "sem_secret";
    };

interface PropostaLida {
  id: string;
  status: string;
  token_hash: string;
  token_salt: string;
  attempts: number;
  expires_at: string;
  invoice_id: string;
  action: AcaoFiscal;
  payload: Record<string, unknown> | null;
  estado_antes: Record<string, unknown> | null;
}

/** O código é exatamente 6 dígitos; espaço em volta é tolerado. */
export function codigoDeConfirmacao(texto: string | null | undefined): string | null {
  if (typeof texto !== "string") return null;
  const limpo = texto.trim();
  return /^\d{6}$/.test(limpo) ? limpo : null;
}

/**
 * O segredo do HMAC. `FISCAL_CODE_SECRET` é o dedicado; `INTERNAL_SECRET` é o
 * fallback que já é obrigatório no boot. Sem nenhum dos dois, o módulo falha
 * fechado: não consome e o ingest redige o código.
 */
function segredoDoCodigo(): string | null {
  const dedicado = process.env.FISCAL_CODE_SECRET?.trim();
  if (dedicado) return dedicado;
  const interno = process.env.INTERNAL_SECRET?.trim();
  return interno || null;
}

export function hashDoCodigo(codigo: string, salt: string): string {
  const segredo = segredoDoCodigo();
  if (!segredo) throw new Error("sem segredo para o código de confirmação");
  return createHmac("sha256", segredo).update(`${salt}:${codigo}`).digest("hex");
}

/** Gera o código e o material que a proposta guarda. O claro vai só na mensagem. */
export function gerarCodigoDeConfirmacao(): { codigo: string; salt: string; hash: string } {
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  return { codigo, salt, hash: hashDoCodigo(codigo, salt) };
}

function hashesIguais(a: string, b: string): boolean {
  const esquerda = Buffer.from(a, "hex");
  const direita = Buffer.from(b, "hex");
  return esquerda.length === direita.length && timingSafeEqual(esquerda, direita);
}

/**
 * Lê a proposta pendente da conversa, compara o código e consome.
 *
 * Devolve `null` quando o texto não é código ou quando não há proposta viva —
 * nesse caso o ingest segue o fluxo normal e a mensagem não é redigida. Quando
 * há proposta (mesmo expirada/morta), devolve `interceptado: true`: o código
 * não pode cair em `messages`.
 */
export async function interceptarCodigoDeConfirmacao(args: {
  admin: SupabaseClient;
  organizationId: string;
  conversationId: string;
  texto: string | null | undefined;
  agora?: Date;
}): Promise<ResultadoDoCodigo | null> {
  const codigo = codigoDeConfirmacao(args.texto);
  if (!codigo) return null;

  const agora = args.agora ?? new Date();

  const { data, error } = await args.admin
    .from("fiscal_action_proposals")
    .select(
      "id, status, token_hash, token_salt, attempts, expires_at, invoice_id, action, payload, estado_antes",
    )
    .eq("organization_id", args.organizationId)
    .eq("conversation_id", args.conversationId)
    .in("status", ["pending", "dead"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    logger.error("fiscal.confirmacao: leitura da proposta falhou", {
      organization_id: args.organizationId,
      conversation_id: args.conversationId,
      detail: error.message,
    });
    return { interceptado: true, resultado: "corrida_perdida" };
  }

  const proposta = data as unknown as PropostaLida | null;
  if (!proposta) return null;

  if (proposta.status === "dead" || proposta.attempts >= MAX_TENTATIVAS) {
    return { interceptado: true, resultado: "proposta_morta" };
  }

  if (new Date(proposta.expires_at).getTime() <= agora.getTime()) {
    await args.admin
      .from("fiscal_action_proposals")
      .update({ status: "expired" })
      .eq("id", proposta.id)
      .eq("organization_id", args.organizationId)
      .eq("status", "pending")
      .is("consumed_at", null);
    return { interceptado: true, resultado: "expirada" };
  }

  const segredo = segredoDoCodigo();
  if (!segredo) {
    logger.error("fiscal.confirmacao: sem segredo para comparar o código", {
      organization_id: args.organizationId,
      proposal_id: proposta.id,
    });
    return { interceptado: true, resultado: "sem_secret" };
  }

  const esperado = hashDoCodigo(codigo, proposta.token_salt);
  if (!hashesIguais(esperado, proposta.token_hash)) {
    const proxima = Math.min(MAX_TENTATIVAS, proposta.attempts + 1);
    const { data: atualizada } = await args.admin
      .from("fiscal_action_proposals")
      .update({
        attempts: proxima,
        status: proxima >= MAX_TENTATIVAS ? "dead" : "pending",
      })
      .eq("id", proposta.id)
      .eq("organization_id", args.organizationId)
      .eq("status", "pending")
      .eq("attempts", proposta.attempts)
      .is("consumed_at", null)
      .select("attempts, status")
      .maybeSingle();

    // Outra entrega/outro número tentou ao mesmo tempo e venceu o incremento.
    if (!atualizada) return { interceptado: true, resultado: "corrida_perdida" };

    return {
      interceptado: true,
      resultado: "codigo_errado",
      tentativas_restantes: Math.max(0, MAX_TENTATIVAS - proxima),
    };
  }

  // Consumo atômico: só a primeira chamada que casar `consumed_at is null`
  // recebe a linha; quem perde a corrida não age.
  const { data: consumida } = await args.admin
    .from("fiscal_action_proposals")
    .update({ consumed_at: agora.toISOString(), status: "consumed" })
    .eq("id", proposta.id)
    .eq("organization_id", args.organizationId)
    .eq("status", "pending")
    .eq("attempts", proposta.attempts)
    .is("consumed_at", null)
    .gte("expires_at", agora.toISOString())
    .select("id, invoice_id, action, payload, estado_antes")
    .maybeSingle();

  if (!consumida) return { interceptado: true, resultado: "corrida_perdida" };

  const linha = consumida as unknown as {
    id: string;
    invoice_id: string;
    action: AcaoFiscal;
    payload: Record<string, unknown> | null;
    estado_antes: Record<string, unknown> | null;
  };

  return {
    interceptado: true,
    resultado: "confirmada",
    proposta: {
      id: linha.id,
      invoice_id: linha.invoice_id,
      action: linha.action,
      payload: linha.payload ?? {},
      estado_antes: linha.estado_antes ?? {},
    },
  };
}
