/**
 * VÍNCULO ENTRE O TELEFONE DO DONO E O USUÁRIO — ato 1 (emissão) e ato 2
 * (recebimento do código).
 *
 * O desenho tem três atos, e este módulo cobre os dois primeiros:
 *
 *   1. emissão   — usuário autenticado, com MFA provada no turno, pede um código
 *                  curto. O código nasce ligado a user + org + sessão de auth,
 *                  NUNCA ao telefone: quem ainda não vinculou não tem telefone.
 *   2. recebimento — uma mensagem do telefone P com o código cria o vínculo
 *                  `pending` em E.164. Ainda não autoriza nada.
 *   3. aprovação — o app mostra o número e o dono aprova com MFA de novo.
 *                  Fica para o PR seguinte; aqui o vínculo nasce `pending`.
 *
 * ═══ O que este arquivo garante ═══
 *
 *   - o código em claro NUNCA é gravado: só `code_hash` = HMAC-SHA256 com salt
 *     por proposta e segredo só do servidor;
 *   - o consumo é atômico (`UPDATE ... WHERE status='pending' AND expires_at >
 *     now() RETURNING`): duas entregas não criam dois vínculos;
 *   - 3 tentativas erradas matam a proposta; a 4ª já encontra `dead`;
 *   - a mensagem de código NÃO pode criar contato nem conversa. O ingest chama
 *     `interceptarVinculoDeTelefone` ANTES de `upsertContact` e, quando há
 *     código, devolve sem gravar nada — nem `messages`, nem lead;
 *   - a rota do canal arquiva o corpo cru em `webhook_events_log` antes do
 *     ingest; `redigirCodigoNoWebhookLog` apaga o código de lá também;
 *   - o número já ativo de outra pessoa é recusado com a MESMA mensagem de
 *     qualquer outra recusa. Não existe oráculo de "este número existe";
 *   - o telefone é PII: E.164 no banco, mascarado em log e auditoria.
 *
 * ═══ Por que a intenção explícita também é aceita ═══
 *
 * O código solto (`123456`) é a interface mais curta, e funciona quando ele
 * casa com uma proposta viva. Mas qualquer número de 6 dígitos numa conversa
 * de cliente é comum (preço, CEP, pedido). Por isso a tentativa ERRADA só é
 * contada quando a mensagem traz o verbo (`vincular 123456`); um número solto
 * que não casa segue o fluxo normal e vira mensagem, não tentativa. É a mesma
 * lição do código fiscal: o verbo separa "o dono está vinculando" de "o cliente
 * mandou um número".
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { logger } from "@/lib/logger";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";

/** Validade do código. O desenho manda <= 10 min; o relógio do banco decide. */
export const VALIDADE_DO_CODIGO_MS = 10 * 60 * 1000;

/** Teto de tentativas erradas. A terceira errada mata a proposta. */
export const MAX_TENTATIVAS = 3;

export type ResultadoDoVinculo =
  | { interceptado: false }
  | {
      interceptado: true;
      resultado: "vinculo_pendente";
      user_id: string;
      telefone_e164: string;
    }
  | { interceptado: true; resultado: "ja_consumido" | "codigo_expirado" | "proposta_morta" }
  | { interceptado: true; resultado: "numero_em_uso" | "rate_limited" | "sem_secret" }
  | {
      interceptado: true;
      resultado: "codigo_errado";
      tentativas_restantes: number | null;
    };

export interface IntencaoDeVinculo {
  codigo: string;
  /** `true` quando veio com o verbo `vincular`. Só a tentativa explícita conta. */
  explicita: boolean;
}

/**
 * Lê a intenção de vínculo de uma mensagem.
 *
 * `vincular 123456` (explícito) ou `123456` (solto). Qualquer outra coisa é
 * `null` e o fluxo do canal segue normal.
 */
export function intencaoDeVinculo(texto: string | null | undefined): IntencaoDeVinculo | null {
  if (typeof texto !== "string") return null;

  const explicita = /^\s*vincular(?:\s+telefone)?\s+(\d{6})\s*$/i.exec(texto);
  if (explicita) return { codigo: explicita[1]!, explicita: true };

  const solta = /^\s*(\d{6})\s*$/.exec(texto);
  if (solta) return { codigo: solta[1]!, explicita: false };

  return null;
}

/** Telefone mascarado para log/auditoria. `+5511987654321` → `+5511*****4321`. */
export function telefoneMascarado(phone: string): string {
  const digitos = phone.replace(/\D/g, "");
  if (digitos.length < 8) return "***";
  return `+${digitos.slice(0, 4)}${"*".repeat(Math.max(0, digitos.length - 8))}${digitos.slice(-4)}`;
}

/**
 * O segredo do HMAC. `PHONE_LINK_CODE_SECRET` é o dedicado; `INTERNAL_SECRET`
 * é o fallback que já é obrigatório no boot. Sem nenhum dos dois, o módulo
 * falha fechado: não emite, não consome.
 */
function segredoDoCodigo(): string | null {
  const dedicado = process.env.PHONE_LINK_CODE_SECRET?.trim();
  if (dedicado) return dedicado;
  const interno = process.env.INTERNAL_SECRET?.trim();
  return interno || null;
}

export function hashComSegredo(codigo: string, salt: string, segredo: string): string {
  return createHmac("sha256", segredo).update(`${salt}:${codigo}`).digest("hex");
}

export function hashDoCodigo(codigo: string, salt: string): string {
  const segredo = segredoDoCodigo();
  if (!segredo) throw new Error("sem segredo para o código de vínculo");
  return hashComSegredo(codigo, salt, segredo);
}

/** Gera o código e o material que a proposta guarda. O claro vai só para o app. */
export function gerarCodigoDeVinculo(): { codigo: string; salt: string; hash: string } {
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  return { codigo, salt, hash: hashDoCodigo(codigo, salt) };
}

function hashesIguais(a: string, b: string): boolean {
  const esquerda = Buffer.from(a, "hex");
  const direita = Buffer.from(b, "hex");
  return esquerda.length === direita.length && timingSafeEqual(esquerda, direita);
}

interface Proposta {
  id: string;
  user_id: string;
  session_id: string | null;
  code_hash: string;
  code_salt: string;
  attempts: number;
  status: "pending" | "consumed" | "expired" | "dead";
  expires_at: string;
}

/**
 * Emite um código novo. Invalida o anterior do MESMO usuário/org, como o
 * desenho manda: pedir outro código invalida o primeiro.
 */
export async function emitirCodigoDeVinculo(args: {
  admin: SupabaseClient;
  organizationId: string;
  userId: string;
  sessionId: string | null;
  requestId?: string;
}): Promise<{ codigo: string; expiraEm: string }> {
  const segredo = segredoDoCodigo();
  if (!segredo) throw new Error("sem segredo para o código de vínculo");

  const { codigo, salt, hash } = gerarCodigoDeVinculo();
  const expiraEm = new Date(Date.now() + VALIDADE_DO_CODIGO_MS).toISOString();

  const invalidaAnterior = async () =>
    args.admin
      .from("user_phone_challenges")
      .update({ status: "expired" })
      .eq("organization_id", args.organizationId)
      .eq("user_id", args.userId)
      .eq("status", "pending");

  const inserir = async () =>
    args.admin.from("user_phone_challenges").insert({
      organization_id: args.organizationId,
      user_id: args.userId,
      session_id: args.sessionId,
      code_hash: hash,
      code_salt: salt,
      attempts: 0,
      status: "pending",
      expires_at: expiraEm,
    });

  await invalidaAnterior();
  let { error } = await inserir();

  // Corrida entre duas emissões do mesmo usuário: a segunda encontra o índice
  // parcial `um pendente por usuário`. Invalida de novo e tenta UMA vez; se
  // ainda colidir, o chamador recebe o erro e o app pede para repetir.
  if (error?.code === "23505") {
    await invalidaAnterior();
    ({ error } = await inserir());
  }
  if (error) throw new Error(error.message);

  return { codigo, expiraEm };
}

/**
 * O ingest chama isto ANTES de criar contato/conversa.
 *
 * Devolve `interceptado: false` quando a mensagem não é código ou quando o
 * código solto não casa com proposta viva — nesses casos o fluxo normal do
 * canal continua e a mensagem vira mensagem.
 */
export async function interceptarVinculoDeTelefone(args: {
  admin: SupabaseClient;
  organizationId: string;
  /** `channel_sessions.id` do número que recebeu a mensagem. */
  channelSessionId: string;
  telefone: string | null;
  texto: string | null | undefined;
  externalId: string | null;
  origem: "inbound" | "fromMe";
}): Promise<ResultadoDoVinculo> {
  const resultado = await executarInterceptacao(args);

  // Qualquer desfecho interceptado carrega um código que já foi para o arquivo
  // cru do canal. A redação acontece aqui, uma vez, para nenhum caller
  // esquecer. Falha é logada dentro do helper e não derruba a ingestão.
  const intencao = intencaoDeVinculo(args.texto);
  if (resultado.interceptado && intencao) {
    await redigirCodigoNoWebhookLog({
      admin: args.admin,
      organizationId: args.organizationId,
      externalId: args.externalId,
      provider: "waha",
      codigo: intencao.codigo,
    });
  }

  return resultado;
}

async function executarInterceptacao(args: {
  admin: SupabaseClient;
  organizationId: string;
  /** `channel_sessions.id` do número que recebeu a mensagem. */
  channelSessionId: string;
  telefone: string | null;
  texto: string | null | undefined;
  externalId: string | null;
  origem: "inbound" | "fromMe";
}): Promise<ResultadoDoVinculo> {
  if (!args.telefone) return { interceptado: false };
  const intencao = intencaoDeVinculo(args.texto);
  if (!intencao) return { interceptado: false };

  const segredo = segredoDoCodigo();
  if (!segredo) {
    // Sem segredo não há como comparar. A mensagem EXPLÍCITA é engolida para o
    // código não virar contato/lead; a solta segue o fluxo normal.
    return intencao.explicita ? { interceptado: true, resultado: "sem_secret" } : { interceptado: false };
  }

  const agora = Date.now();
  const agoraIso = new Date(agora).toISOString();

  // Propostas que ainda podem ser desta mensagem: as vivas e as já consumidas
  // (a reentrega do webhook não pode criar contato nem segundo vínculo). A
  // limpeza de propostas velhas não é pré-requisito do vínculo; entra numa poda
  // própria quando houver volume que justifique.
  const { data, error } = await args.admin
    .from("user_phone_challenges")
    .select("id, user_id, session_id, code_hash, code_salt, attempts, status, expires_at")
    .eq("organization_id", args.organizationId)
    .in("status", ["pending", "consumed"])
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    logger.error("telefone.vinculo: leitura das propostas falhou", {
      organization_id: args.organizationId,
      detail: error.message,
    });
    return intencao.explicita ? { interceptado: true, resultado: "sem_secret" } : { interceptado: false };
  }

  const propostas = (data ?? []) as unknown as Proposta[];
  const casada = propostas.find((p) => hashesIguais(p.code_hash, hashComSegredo(intencao.codigo, p.code_salt, segredo)));

  if (!casada) {
    if (!intencao.explicita) return { interceptado: false };
    return contarTentativaErrada(args, propostas, agoraIso);
  }

  if (casada.status === "consumed") {
    // Reentrega do mesmo evento: já virou vínculo, não cria outro nem contato.
    return { interceptado: true, resultado: "ja_consumido" };
  }
  if (new Date(casada.expires_at).getTime() <= agora) {
    return { interceptado: true, resultado: "codigo_expirado" };
  }
  if (casada.attempts >= MAX_TENTATIVAS) {
    return { interceptado: true, resultado: "proposta_morta" };
  }

  // Consumo ATÔMICO: só uma entrega consome; a outra cai em `ja_consumido`.
  const { data: consumida, error: erroConsumo } = await args.admin
    .from("user_phone_challenges")
    .update({ status: "consumed", consumed_at: agoraIso })
    .eq("id", casada.id)
    .eq("organization_id", args.organizationId)
    .eq("status", "pending")
    .is("consumed_at", null)
    .gt("expires_at", agoraIso)
    .select("id, user_id")
    .maybeSingle();

  if (erroConsumo) {
    logger.error("telefone.vinculo: consumo do código falhou", {
      organization_id: args.organizationId,
      challenge_id: casada.id,
      detail: erroConsumo.message,
    });
    return { interceptado: true, resultado: "proposta_morta" };
  }
  if (!consumida) return { interceptado: true, resultado: "ja_consumido" };

  const telefone = canonicalPhoneBR(args.telefone);
  const userId = (consumida as { user_id: string }).user_id;

  // Um pending por usuário/org: o vínculo pendente anterior é revogado.
  await args.admin
    .from("user_phones")
    .update({ status: "revoked", revoked_at: agoraIso })
    .eq("organization_id", args.organizationId)
    .eq("user_id", userId)
    .eq("status", "pending");

  // Número já reivindicado (pending ou active) por OUTRA pessoa: recusa
  // genérica. A mensagem não distingue "é de outro usuário" de "já é seu".
  const { data: existente } = await args.admin
    .from("user_phones")
    .select("id, user_id, status")
    .eq("organization_id", args.organizationId)
    .eq("phone_e164", telefone)
    .in("status", ["pending", "active"])
    .limit(1)
    .maybeSingle();

  if (existente) {
    const dono = (existente as { user_id: string; status: string }).user_id;
    if (dono === userId && (existente as { status: string }).status === "active") {
      return { interceptado: true, resultado: "ja_consumido" };
    }
    return { interceptado: true, resultado: "numero_em_uso" };
  }

  const { error: erroInsert } = await args.admin.from("user_phones").insert({
    organization_id: args.organizationId,
    user_id: userId,
    phone_e164: telefone,
    status: "pending",
    proof_method: "whatsapp_code",
    // `verified_session_id` é a sessão de CANAL que recebeu o código, não a
    // sessão de auth que o pediu: se a organização trocar de número, isto fica
    // histórico e o vínculo continua válido (é org-level).
    verified_session_id: args.channelSessionId,
    verified_at: agoraIso,
    created_by_user_id: userId,
  });

  if (erroInsert) {
    // Corrida com outra entrega/outro usuário: o índice parcial decide. A
    // resposta é a mesma recusa genérica.
    return { interceptado: true, resultado: "numero_em_uso" };
  }

  return {
    interceptado: true,
    resultado: "vinculo_pendente",
    user_id: userId,
    telefone_e164: telefone,
  };
}

/**
 * Tentativa errada EXPLÍCITA.
 *
 * Só conta contra a proposta quando há exatamente UMA proposta viva na org —
 * com duas ou mais, não há como saber a qual o número pertencia, e deixar
 * qualquer um matar a proposta alheia seria DoS de custo zero. Nesse caso o
 * teto é o rate limit por telefone. O código não passa do ingest.
 */
async function contarTentativaErrada(
  args: {
    admin: SupabaseClient;
    organizationId: string;
    telefone: string | null;
    externalId: string | null;
    origem: "inbound" | "fromMe";
  },
  propostas: Proposta[],
  agoraIso: string,
): Promise<ResultadoDoVinculo> {
  // Teto por telefone. Vale mesmo quando a tentativa não pode ser atribuída a
  // uma proposta: é o que impede varredura de 6 dígitos do mesmo número.
  const telefoneHash = createHash("sha256")
    .update(args.telefone ?? "sem-telefone")
    .digest("hex")
    .slice(0, 32);
  const { allowed } = await checkRateLimit(
    `phone-link:try:${args.organizationId}:${telefoneHash}`,
    5,
    10 * 60,
  );
  if (!allowed) return { interceptado: true, resultado: "rate_limited" };

  const vivas = propostas.filter(
    (p) => p.status === "pending" && p.attempts < MAX_TENTATIVAS && new Date(p.expires_at).getTime() > Date.parse(agoraIso),
  );

  // A reentrega do mesmo external_id não pode gastar duas tentativas.
  const externo = args.externalId;
  const unica = vivas.length === 1 ? vivas[0]! : null;
  if (unica && externo) {
    const { data: jaContada } = await args.admin
      .from("user_phone_challenges")
      .select("last_attempt_external_id")
      .eq("id", unica.id)
      .maybeSingle();

    if ((jaContada as { last_attempt_external_id?: string | null } | null)?.last_attempt_external_id === externo) {
      return { interceptado: true, resultado: "codigo_errado", tentativas_restantes: MAX_TENTATIVAS - unica.attempts };
    }
  }

  if (unica) {
    const tentativas = unica.attempts + 1;
    const morta = tentativas >= MAX_TENTATIVAS;
    await args.admin
      .from("user_phone_challenges")
      .update({
        attempts: tentativas,
        last_attempt_external_id: externo,
        ...(morta ? { status: "dead" } : {}),
      })
      .eq("id", unica.id)
      .eq("organization_id", args.organizationId)
      .eq("status", "pending");

    return {
      interceptado: true,
      resultado: morta ? "proposta_morta" : "codigo_errado",
      tentativas_restantes: Math.max(0, MAX_TENTATIVAS - tentativas),
    };
  }

  return { interceptado: true, resultado: "codigo_errado", tentativas_restantes: null };
}

/**
 * Apaga o código do `webhook_events_log`.
 *
 * A rota do canal grava `raw_body` e `payload_parsed` ANTES de chamar o ingest.
 * Sem esta redação, o código continuaria no corpo cru — e a tabela é legível
 * por `authenticated`. A linha é achada pelo índice `(org, provider,
 * external_id)`, e TODAS as reentregas do mesmo evento perdem o código.
 *
 * Falha aqui não derruba o vínculo: a mensagem já não foi gravada. O erro é
 * logado porque significa que a cópia crua ficou.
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
    logger.error("telefone.vinculo: leitura do webhook_events_log falhou", {
      organization_id: args.organizationId,
      external_id: args.externalId,
      detail: error.message,
    });
    return;
  }

  const redigirTexto = (texto: string) => texto.split(args.codigo).join("[código de vínculo]");
  const redigirValor = (valor: unknown): unknown => {
    if (typeof valor === "string") return redigirTexto(valor);
    if (Array.isArray(valor)) return valor.map(redigirValor);
    if (valor && typeof valor === "object") {
      const saida: Record<string, unknown> = {};
      for (const [chave, item] of Object.entries(valor as Record<string, unknown>)) {
        saida[chave] = redigirValor(item);
      }
      return saida;
    }
    return valor;
  };

  for (const linha of (data ?? []) as unknown as Array<{
    id: string;
    raw_body: string;
    payload_parsed: unknown;
  }>) {
    const { error: erroUpdate } = await args.admin
      .from("webhook_events_log")
      .update({
        raw_body: redigirTexto(linha.raw_body),
        payload_parsed: redigirValor(linha.payload_parsed),
      })
      .eq("id", linha.id)
      .eq("organization_id", args.organizationId);

    if (erroUpdate) {
      logger.error("telefone.vinculo: redação do webhook_events_log falhou", {
        organization_id: args.organizationId,
        external_id: args.externalId,
        detail: erroUpdate.message,
      });
    }
  }
}
