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
 *   - proposta expirada não consome e não chama nada externo;
 *   - só o self-chat do dono confirma; mensagem para cliente e inbound de
 *     terceiro = recusa + evento (uma vez por proposta), nunca consumo;
 *   - o número solto NÃO é tentativa: a mensagem tem de trazer verbo explícito.
 *
 * O ingest chama `interceptarCodigoDeConfirmacao` antes do INSERT em `messages`
 * e grava um corpo redigido. Sem isso, o código ficaria no histórico, no
 * preview da conversa e no contexto do modelo. Como a rota do canal arquiva o
 * corpo cru ANTES do ingest, `redigirCodigoNoWebhookLog` apaga o código também
 * de `webhook_events_log` — a tabela é legível por `authenticated`.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** O que fica em `messages.body` e no preview quando o código é interceptado. */
export const CORPO_REDIGIDO = "[código de confirmação]";

/** Teto de tentativas erradas. A terceira errada mata a proposta. */
export const MAX_TENTATIVAS = 3;

export type AcaoFiscal = "corrigir" | "cancelar" | "carta_correcao";

/** De onde veio a mensagem. Só o self-chat do dono consome; `inbound` nunca. */
export type OrigemDaConfirmacao = "fromMe" | "inbound";

export type VerboDeConfirmacao = "confirmar" | "cancelar";

export interface IntencaoDeConfirmacao {
  codigo: string;
  verbo: VerboDeConfirmacao;
}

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
  | { interceptado: true; resultado: "verbo_incompativel" }
  | { interceptado: true; resultado: "recusada"; motivo: "origem_nao_dono" }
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
  created_at: string;
}

/**
 * A intenção tem que ser EXPLÍCITA: verbo + código (`confirmo 123456`,
 * `confirmar 123456`, `cancela 123456`).
 *
 * Um número solto NÃO é tentativa. Na primeira versão qualquer 6 dígitos numa
 * conversa com proposta pendente era interceptado: o preço "150000" redigia a
 * mensagem, o agente não respondia, e três números seguidos matavam a proposta.
 * O verbo é o que separa "o dono está confirmando" de "o cliente mandou um
 * valor".
 */
export function intencaoDeConfirmacao(
  texto: string | null | undefined,
): IntencaoDeConfirmacao | null {
  if (typeof texto !== "string") return null;
  const casou = /^\s*(confirmo|confirmar|cancela|cancelar)\s+(\d{6})\s*$/i.exec(texto);
  if (!casou) return null;
  return {
    codigo: casou[2]!,
    verbo: /^cancel/i.test(casou[1]!) ? "cancelar" : "confirmar",
  };
}

/**
 * Substitui o código por marcador em QUALQUER lugar onde ele tenha sido
 * gravado antes do ingest — inclusive `webhook_events_log`, que arquiva o corpo
 * cru do provedor antes de o handler rodar.
 */
function redigirTexto(texto: string, codigo: string): string {
  return texto.split(codigo).join(CORPO_REDIGIDO);
}

function redigirValor(valor: unknown, codigo: string): unknown {
  if (typeof valor === "string") return redigirTexto(valor, codigo);
  if (Array.isArray(valor)) return valor.map((item) => redigirValor(item, codigo));
  if (valor && typeof valor === "object") {
    const saida: Record<string, unknown> = {};
    for (const [chave, item] of Object.entries(valor as Record<string, unknown>)) {
      saida[chave] = redigirValor(item, codigo);
    }
    return saida;
  }
  return valor;
}

/**
 * Apaga o código do `webhook_events_log`.
 *
 * A rota do canal grava `raw_body` e `payload_parsed` ANTES de chamar o ingest
 * (route.ts:153-157). Sem esta redação, o código que o dono digitou continuaria
 * no corpo cru — e essa tabela é legível por `authenticated` (baseline, grant de
 * SELECT), então o segredo sobreviveria fora de `messages`. A linha é achada
 * pelo índice `idx_webhook_events_external_id` (org, provider, external_id).
 *
 * Falha aqui não derruba a confirmação: o código já foi redigido em `messages`
 * pelo chamador. O erro é logado porque significa que a cópia crua ficou.
 */
export async function redigirCodigoNoWebhookLog(args: {
  admin: SupabaseClient;
  organizationId: string;
  externalId: string | null;
  provider: string;
  codigo: string;
}): Promise<void> {
  if (!args.externalId) return;

  const { data, error } = await args.admin
    .from("webhook_events_log")
    .select("id, raw_body, payload_parsed")
    .eq("organization_id", args.organizationId)
    .eq("provider", args.provider)
    .eq("external_id", args.externalId)
    .order("received_at", { ascending: false })
    .limit(20);

  if (error) {
    logger.error("fiscal.confirmacao: leitura do webhook_events_log falhou", {
      organization_id: args.organizationId,
      external_id: args.externalId,
      detail: error.message,
    });
    return;
  }

  // A reentrega do mesmo evento cria mais de uma linha; TODAS precisam perder o
  // código. Atualizar só a mais recente deixaria a cópia antiga legível.
  for (const linha of (data ?? []) as unknown as Array<{
    id: string;
    raw_body: string;
    payload_parsed: unknown;
  }>) {
    const { error: erroUpdate } = await args.admin
      .from("webhook_events_log")
      .update({
        raw_body: redigirTexto(linha.raw_body, args.codigo),
        payload_parsed: redigirValor(linha.payload_parsed, args.codigo),
      })
      .eq("id", linha.id)
      .eq("organization_id", args.organizationId);

    if (erroUpdate) {
      logger.error("fiscal.confirmacao: redação do webhook_events_log falhou", {
        organization_id: args.organizationId,
        external_id: args.externalId,
        detail: erroUpdate.message,
      });
    }
  }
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
 * A recusa também deixa rastro. Recusar em silêncio faria "o dono tentou
 * confirmar e nada aconteceu" indistinguível de "nunca houve tentativa".
 *
 * UMA linha por proposta, não por mensagem: `fiscal_events` é trilha imutável
 * (o trigger de append-only bloqueia UPDATE e DELETE), e um cliente curioso
 * mandando "confirmo 123456" dez vezes não pode virar dez linhas.
 */
async function registrarRecusaDeConfirmacao(
  admin: SupabaseClient,
  organizationId: string,
  proposta: PropostaLida,
  origem: OrigemDaConfirmacao,
): Promise<void> {
  const { data: jaRegistrada } = await admin
    .from("fiscal_events")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("invoice_id", proposta.invoice_id)
    .eq("status", "recusada")
    .gte("created_at", proposta.created_at)
    .limit(1);

  if ((jaRegistrada ?? []).length > 0) return;

  const { error } = await admin.from("fiscal_events").insert({
    organization_id: organizationId,
    invoice_id: proposta.invoice_id,
    tipo: "erro",
    status: "recusada",
    mensagem: `Confirmação fiscal recusada: mensagem de ${origem} que não é o self-chat do dono. Nada foi transmitido.`,
    created_by: null,
    created_at: new Date().toISOString(),
  });
  if (error) {
    logger.error("fiscal.confirmacao: evento da recusa não gravado", {
      organization_id: organizationId,
      proposal_id: proposta.id,
      detail: error.message,
    });
  }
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
  origem: OrigemDaConfirmacao;
  /**
   * Só o self-chat do dono confirma. Mensagem enviada para um cliente e
   * inbound de terceiro redigem o código e recusam, sem consumir.
   */
  podeConfirmar: boolean;
  agora?: Date;
}): Promise<ResultadoDoCodigo | null> {
  const intencao = intencaoDeConfirmacao(args.texto);
  if (!intencao) return null;
  const codigo = intencao.codigo;

  const agora = args.agora ?? new Date();

  const { data, error } = await args.admin
    .from("fiscal_action_proposals")
    .select(
      "id, status, token_hash, token_salt, attempts, expires_at, invoice_id, action, payload, estado_antes, created_at",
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

  // Quem confirma é o SELF-CHAT do dono, não o telefone que recebeu a
  // mensagem. No `fromMe` a mensagem vai PARA o cliente; se o dono digitar o
  // código ali, o cliente vê o código e ele deixa de ser segredo. Inbound é
  // sempre terceiro. Os dois casos redigem e recusam, sem consumir.
  if (!args.podeConfirmar) {
    await registrarRecusaDeConfirmacao(args.admin, args.organizationId, proposta, args.origem);
    return { interceptado: true, resultado: "recusada", motivo: "origem_nao_dono" };
  }

  if (proposta.status === "dead" || proposta.attempts >= MAX_TENTATIVAS) {
    return { interceptado: true, resultado: "proposta_morta" };
  }

  if (intencao.verbo === "cancelar" && proposta.action !== "cancelar") {
    // O código está certo, o verbo não. Não conta tentativa: não foi erro de
    // digitação, foi pedido de uma ação que esta proposta não é.
    return { interceptado: true, resultado: "verbo_incompativel" };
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
  // recebe a linha; quem perde a corrida não age. `consumed_from` é sempre
  // `fromMe`: inbound não chega aqui (é recusa), e o CHECK do banco cobra isso.
  const { data: consumida } = await args.admin
    .from("fiscal_action_proposals")
    .update({
      consumed_at: agora.toISOString(),
      status: "consumed",
      consumed_from: "fromMe",
    })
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
