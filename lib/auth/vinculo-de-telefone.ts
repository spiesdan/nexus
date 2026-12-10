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
 *     código, devolve sem gravar nada — nem `messages`, nem lead. Vale também
 *     para `fromMe` no self-chat (o número da empresa é o do dono no self-host)
 *     e para chat `@lid`, cujo telefone real vem em `remoteJidAlt`;
 *   - a rota do canal arquiva o corpo cru em `webhook_events_log` antes do
 *     ingest; `redigirCodigoNoWebhookLog` apaga o código de lá também;
 *   - o número já ativo de outra pessoa é recusado com a MESMA mensagem de
 *     qualquer outra recusa. Não existe oráculo de "este número existe";
 *   - o telefone é PII: E.164 no banco, mascarado em log e auditoria.
 *
 * ═══ O que só a mensagem explícita faz ═══
 *
 * Só `vincular AB12 123456` (verbo + discriminador público + código) consome
 * uma proposta. O código solto (`123456`) NUNCA confirma: qualquer número de 6
 * dígitos numa conversa de cliente é comum (preço, CEP, pedido) e o vínculo
 * nasce desligado por padrão. O discriminador resolve a tentativa para UMA
 * proposta — sem ele, com duas propostas abertas o erro não era atribuível e as
 * 3 tentativas viravam rotacionáveis. O prefixo não é segredo: ele só identifica
 * a proposta, e o código continua provando a posse do app.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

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
  | {
      interceptado: true;
      resultado: "ja_consumido" | "codigo_expirado" | "proposta_morta";
      tentativas_restantes?: number | null;
    }
  | { interceptado: true; resultado: "numero_em_uso" | "rate_limited" | "sem_secret" }
  | {
      interceptado: true;
      resultado: "codigo_errado";
      tentativas_restantes: number | null;
    };

export interface IntencaoDeVinculo {
  codigo: string;
  /** Discriminador público da proposta; só a mensagem explícita o carrega. */
  prefixo: string | null;
  /** `true` quando veio com o verbo e o prefixo. Só a explícita confirma. */
  explicita: boolean;
}

/** Alfabeto Crockford sem I/L/O/U: 32 símbolos, sem ambiguidade ao digitar. */
const ALFABETO_PUBLICO = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Lê a intenção de vínculo de uma mensagem.
 *
 * `vincular AB12 123456` é a ÚNICA forma que confirma. O código solto é
 * reconhecido para o ingest saber que ele não deve ser tratado como vínculo, mas
 * segue o fluxo normal do canal: sem verbo e sem prefixo, não há como provar que
 * a pessoa está vinculando em vez de mandando um número qualquer.
 */
export function intencaoDeVinculo(texto: string | null | undefined): IntencaoDeVinculo | null {
  if (typeof texto !== "string") return null;

  const explicita = /^\s*vincular(?:\s+telefone)?\s+([0-9A-HJKMNP-TV-Z]{4})\s+(\d{6})\s*$/i.exec(texto);
  if (explicita) {
    return { codigo: explicita[2]!, prefixo: explicita[1]!.toUpperCase(), explicita: true };
  }

  const solta = /^\s*(\d{6})\s*$/.exec(texto);
  if (solta) return { codigo: solta[1]!, prefixo: null, explicita: false };

  return null;
}

/** Telefone mascarado para log/auditoria. `+5511987654321` → `+5511*****4321`. */
export function telefoneMascarado(phone: string): string {
  const digitos = phone.replace(/\D/g, "");
  if (digitos.length < 8) return "***";
  return `+${digitos.slice(0, 4)}${"*".repeat(Math.max(0, digitos.length - 8))}${digitos.slice(-4)}`;
}

/**
 * O segredo do HMAC, exclusivamente de `PHONE_LINK_CODE_SECRET` (validado em
 * `lib/env.ts`: 32+ chars quando definido). Vazio = recurso desligado. Não há
 * fallback para `INTERNAL_SECRET` — segredo emprestado invalidaria os códigos
 * pendentes quando o interno mudasse, sem ninguém ter pedido.
 */
function segredoDoCodigo(): string | null {
  const dedicado = env.PHONE_LINK_CODE_SECRET.trim();
  return dedicado || null;
}

export function hashComSegredo(codigo: string, salt: string, segredo: string): string {
  return createHmac("sha256", segredo).update(`${salt}:${codigo}`).digest("hex");
}

export function hashDoCodigo(codigo: string, salt: string): string {
  const segredo = segredoDoCodigo();
  if (!segredo) throw new Error("sem segredo para o código de vínculo");
  return hashComSegredo(codigo, salt, segredo);
}

/** Um discriminador público de 4 chars (não é segredo, só identifica a proposta). */
export function gerarPublicId(): string {
  let saida = "";
  for (let i = 0; i < 4; i++) saida += ALFABETO_PUBLICO[randomInt(0, ALFABETO_PUBLICO.length)];
  return saida;
}

/** Gera o código e o material que a proposta guarda. O claro vai só para o app. */
export function gerarCodigoDeVinculo(): {
  codigo: string;
  publicId: string;
  salt: string;
  hash: string;
} {
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  return { codigo, publicId: gerarPublicId(), salt, hash: hashDoCodigo(codigo, salt) };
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
  public_id: string;
  code_hash: string;
  code_salt: string;
  attempts: number;
  last_attempt_external_id: string | null;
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
}): Promise<{ codigo: string; publicId: string; expiraEm: string }> {
  const segredo = segredoDoCodigo();
  if (!segredo) throw new Error("sem segredo para o código de vínculo");

  const invalidaAnterior = async () =>
    args.admin
      .from("user_phone_challenges")
      .update({ status: "expired" })
      .eq("organization_id", args.organizationId)
      .eq("user_id", args.userId)
      .eq("status", "pending");

  // 23505 cobre DUAS colisões: o `um pendente por usuário` (corrida entre duas
  // emissões) e o `public_id` único. Em ambas, invalidar o anterior e gerar
  // outro código resolve; depois de 3 tentativas, o chamador recebe o erro.
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const { codigo, publicId, salt, hash } = gerarCodigoDeVinculo();
    const expiraEm = new Date(Date.now() + VALIDADE_DO_CODIGO_MS).toISOString();

    await invalidaAnterior();
    const { error } = await args.admin.from("user_phone_challenges").insert({
      organization_id: args.organizationId,
      user_id: args.userId,
      session_id: args.sessionId,
      public_id: publicId,
      code_hash: hash,
      code_salt: salt,
      attempts: 0,
      status: "pending",
      expires_at: expiraEm,
    });

    if (!error) return { codigo, publicId, expiraEm };
    if (error.code !== "23505") throw new Error(error.message);
  }

  throw new Error("não foi possível gerar um código único para o vínculo");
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
  /** Nome do canal dono de `webhook_events_log`; vem de quem chama, não daqui. */
  provider: string;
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
      provider: args.provider,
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

  // CÓDIGO SOLTO NUNCA CONFIRMA. Sem verbo e sem discriminador não há como
  // saber se a pessoa está vinculando ou mandando um número qualquer; a
  // mensagem segue o fluxo normal do canal.
  if (!intencao.explicita || !intencao.prefixo) return { interceptado: false };

  const segredo = segredoDoCodigo();
  if (!segredo) return { interceptado: true, resultado: "sem_secret" };

  const agora = Date.now();
  const agoraIso = new Date(agora).toISOString();

  // O discriminador resolve UMA proposta. Inclui `consumed` (reentrega do
  // webhook), `expired` e `dead` para o motivo certo, em vez de "código errado"
  // genérico para uma proposta que já acabou.
  const { data, error } = await args.admin
    .from("user_phone_challenges")
    .select(
      "id, user_id, session_id, public_id, code_hash, code_salt, attempts, last_attempt_external_id, status, expires_at",
    )
    .eq("organization_id", args.organizationId)
    .eq("public_id", intencao.prefixo)
    .in("status", ["pending", "consumed", "expired", "dead"])
    .maybeSingle();

  if (error) {
    logger.error("telefone.vinculo: leitura das propostas falhou", {
      organization_id: args.organizationId,
      detail: error.message,
    });
    return { interceptado: true, resultado: "sem_secret" };
  }

  const casada = (data as unknown as Proposta | null) ?? null;

  if (!casada) {
    // Prefixo inexistente: não há proposta a debitar. O teto por telefone
    // continua valendo para impedir varredura de prefixos.
    return contarTentativaErrada(args, null, agoraIso);
  }

  if (!hashesIguais(casada.code_hash, hashComSegredo(intencao.codigo, casada.code_salt, segredo))) {
    return contarTentativaErrada(args, casada, agoraIso);
  }

  if (casada.status === "consumed") {
    // Reentrega do mesmo evento: já virou vínculo, não cria outro nem contato.
    return { interceptado: true, resultado: "ja_consumido" };
  }
  if (casada.status === "expired") return { interceptado: true, resultado: "codigo_expirado" };
  if (casada.status === "dead" || casada.attempts >= MAX_TENTATIVAS) {
    return { interceptado: true, resultado: "proposta_morta" };
  }
  if (new Date(casada.expires_at).getTime() <= agora) {
    // Expirada de fato: o estado acompanha o relógio, não só a recusa.
    await args.admin
      .from("user_phone_challenges")
      .update({ status: "expired" })
      .eq("id", casada.id)
      .eq("organization_id", args.organizationId)
      .eq("status", "pending");
    return { interceptado: true, resultado: "codigo_expirado" };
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
    // histórico e o vínculo continua válido (é org-level). `verified_at` NÃO é
    // preenchido aqui: só a aprovação in-app (ato 3) prova a posse do número.
    verified_session_id: args.channelSessionId,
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
 * O discriminador público (`AB12`) identifica a proposta, então a tentativa é
 * debitada nela — sem heurística de "só conta quando há uma proposta viva". O
 * incremento usa lock otimista em `attempts`: duas entregas concorrentes não
 * gastam a mesma tentativa duas vezes. O teto por telefone continua valendo
 * para prefixos inexistentes (varredura) e é a segunda barreira quando a
 * proposta não existe.
 */
async function contarTentativaErrada(
  args: {
    admin: SupabaseClient;
    organizationId: string;
    telefone: string | null;
    externalId: string | null;
    origem: "inbound" | "fromMe";
  },
  proposta: Proposta | null,
  agoraIso: string,
): Promise<ResultadoDoVinculo> {
  // Teto por telefone. Vale mesmo quando a tentativa não pode ser atribuída a
  // uma proposta: é o que impede varredura de prefixos/códigos do mesmo número.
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

  if (!proposta) return { interceptado: true, resultado: "codigo_errado", tentativas_restantes: null };

  if (proposta.status === "consumed") return { interceptado: true, resultado: "ja_consumido" };
  if (proposta.status === "dead" || proposta.attempts >= MAX_TENTATIVAS) {
    return { interceptado: true, resultado: "proposta_morta", tentativas_restantes: 0 };
  }
  if (proposta.status === "expired" || new Date(proposta.expires_at).getTime() <= Date.parse(agoraIso)) {
    if (proposta.status === "pending") {
      await args.admin
        .from("user_phone_challenges")
        .update({ status: "expired" })
        .eq("id", proposta.id)
        .eq("organization_id", args.organizationId)
        .eq("status", "pending");
    }
    return { interceptado: true, resultado: "codigo_expirado" };
  }

  // A reentrega do mesmo external_id não pode gastar duas tentativas.
  if (args.externalId && proposta.last_attempt_external_id === args.externalId) {
    return {
      interceptado: true,
      resultado: "codigo_errado",
      tentativas_restantes: MAX_TENTATIVAS - proposta.attempts,
    };
  }

  const tentativas = proposta.attempts + 1;
  const morta = tentativas >= MAX_TENTATIVAS;
  const { data: atualizada, error } = await args.admin
    .from("user_phone_challenges")
    .update({
      attempts: tentativas,
      last_attempt_external_id: args.externalId,
      ...(morta ? { status: "dead" } : {}),
    })
    .eq("id", proposta.id)
    .eq("organization_id", args.organizationId)
    .eq("status", "pending")
    // Lock otimista: só grava se ninguém incrementou desde a leitura.
    .eq("attempts", proposta.attempts)
    .select("id")
    .maybeSingle();

  if (error) {
    logger.error("telefone.vinculo: incremento de tentativa falhou", {
      organization_id: args.organizationId,
      challenge_id: proposta.id,
      detail: error.message,
    });
    return { interceptado: true, resultado: "codigo_errado", tentativas_restantes: null };
  }

  if (!atualizada) {
    // Outra entrega venceu o lock: relê e devolve o estado real, sem debitar
    // duas vezes a mesma tentativa.
    const { data: linha } = await args.admin
      .from("user_phone_challenges")
      .select("attempts, status")
      .eq("id", proposta.id)
      .maybeSingle();
    const atual = linha as { attempts: number; status: string } | null;
    if (!atual) return { interceptado: true, resultado: "codigo_errado", tentativas_restantes: null };
    if (atual.status === "dead") return { interceptado: true, resultado: "proposta_morta", tentativas_restantes: 0 };
    return {
      interceptado: true,
      resultado: "codigo_errado",
      tentativas_restantes: Math.max(0, MAX_TENTATIVAS - atual.attempts),
    };
  }

  return {
    interceptado: true,
    resultado: morta ? "proposta_morta" : "codigo_errado",
    tentativas_restantes: Math.max(0, MAX_TENTATIVAS - tentativas),
  };
}

/**
 * Apaga o código do `webhook_events_log`.
 *
 * A rota do canal grava `raw_body` e `payload_parsed` ANTES de chamar o ingest.
 * Sem esta redação, o código continuaria no corpo cru — e a tabela é legível
 * por `authenticated`. A linha é achada pelo índice `(org, provider,
 * external_id)`, e TODAS as reentregas do mesmo evento perdem o código.
 *
 * Falha aqui NÃO pode virar 200: a cópia crua ficou com o código, e engolir o
 * erro faz o provedor riscar o evento como entregue. O chamador recebe
 * `ErroDeRedacaoDoWebhook` e devolve 5xx para haver reentrega.
 */
export class ErroDeRedacaoDoWebhook extends Error {
  constructor(motivo: string) {
    super(`não foi possível redigir o código do webhook: ${motivo}`);
    this.name = "ErroDeRedacaoDoWebhook";
  }
}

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
    throw new ErroDeRedacaoDoWebhook("leitura falhou");
  }

  const redigirTexto = (texto: string | null): string | null =>
    typeof texto === "string" ? texto.split(args.codigo).join("[código de vínculo]") : null;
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
    raw_body: string | null;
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
      throw new ErroDeRedacaoDoWebhook("atualização falhou");
    }
  }
}
