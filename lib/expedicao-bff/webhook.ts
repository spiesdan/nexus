/**
 * Contrato de segurança do webhook ingress base->BFF da Expedição (P1, C-05).
 *
 * - Header ÚNICO: `X-Fleetbase-Signature: t=<unix>,v1=<hex hmac_sha256(t.body)>`.
 *   O header legado `Signature` (HMAC do corpo com segredo da API credential)
 *   é ignorado de propósito: aceitar os dois reabriria a validação fraca.
 * - Comparação em tempo constante (`timingSafeEqual`), segredo por endpoint/org.
 * - Janela de timestamp ≤ 300 s (passado ou futuro).
 * - Fail-closed: sem segredo, header malformado, HMAC errado ou fora da janela
 *   → rejeitado. O motivo fica para log/auditoria interna; a resposta é uniforme.
 * - O envelope só entrega `id` (event id) e `event`; nada de `company_uuid` do
 *   payload decide tenant — a organização vem da rota/endpoint no banco.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import { cifrarSegredo, gerarTokenRota, type SegredoCifradoBytea, paraBytea } from "./cripto";

export const TOLERANCIA_SEGUNDOS = 300;
export const LIMITE_CORPO_BYTES = 256 * 1024;

export type MotivoAssinaturaInvalida =
  | "sem_assinatura"
  | "formato_invalido"
  | "timestamp_fora_da_janela"
  | "hmac_invalido"
  | "segredo_ausente";

export type ResultadoAssinatura =
  | { ok: true; timestamp: number }
  | { ok: false; motivo: MotivoAssinaturaInvalida };

export interface AssinaturaFleetbase {
  timestamp: number;
  v1: string[];
}

/**
 * Lê o header `X-Fleetbase-Signature`. Formato estrito: pares `chave=valor`
 * separados por vírgula; `t` único (dígitos) e ao menos um `v1` hex de 64.
 * Qualquer sujeira → null (não tenta "salvar" header malformado).
 */
export function lerAssinaturaFleetbase(cabecalho: string | null | undefined): AssinaturaFleetbase | null {
  if (!cabecalho) return null;
  const texto = cabecalho.trim();
  if (!texto || texto.length > 1024) return null;

  let timestamp: number | null = null;
  const v1: string[] = [];
  for (const parte of texto.split(",")) {
    const item = parte.trim();
    const igual = item.indexOf("=");
    if (igual <= 0) return null;
    const chave = item.slice(0, igual).trim();
    const valor = item.slice(igual + 1).trim();
    if (chave === "t") {
      if (timestamp !== null) return null;
      if (!/^\d{1,12}$/.test(valor)) return null;
      timestamp = Number(valor);
    } else if (chave === "v1") {
      if (!/^[0-9a-fA-F]{64}$/.test(valor)) return null;
      v1.push(valor.toLowerCase());
    }
    // Outras versões/esquemas não são aceitos como fallback (v0/alg none).
  }
  if (timestamp === null || !Number.isFinite(timestamp) || v1.length === 0) return null;
  return { timestamp, v1 };
}

/**
 * Verifica a assinatura sobre o CORPO BRUTO (texto antes de qualquer parse).
 * `segredo` vazio/ausente → rejeitado (fail-closed).
 */
export function verificarAssinaturaFleetbase(args: {
  cabecalho: string | null | undefined;
  corpo: string | Buffer;
  segredo: string;
  agoraEmSegundos?: number;
  toleranciaSegundos?: number;
}): ResultadoAssinatura {
  const segredo = args.segredo ?? "";
  if (!segredo.trim()) return { ok: false, motivo: "segredo_ausente" };
  if (!args.cabecalho || !args.cabecalho.trim()) return { ok: false, motivo: "sem_assinatura" };

  const assinatura = lerAssinaturaFleetbase(args.cabecalho);
  if (!assinatura) return { ok: false, motivo: "formato_invalido" };

  const agora = args.agoraEmSegundos ?? Math.floor(Date.now() / 1000);
  const tolerancia = args.toleranciaSegundos ?? TOLERANCIA_SEGUNDOS;
  if (!Number.isFinite(agora) || Math.abs(agora - assinatura.timestamp) > tolerancia) {
    return { ok: false, motivo: "timestamp_fora_da_janela" };
  }

  const corpoBruto = typeof args.corpo === "string" ? Buffer.from(args.corpo, "utf8") : args.corpo;
  const esperado = createHmac("sha256", segredo)
    .update(Buffer.from(`${assinatura.timestamp}.`, "utf8"))
    .update(corpoBruto)
    .digest();
  let confere = false;
  for (const candidato of assinatura.v1) {
    const recebido = Buffer.from(candidato, "hex");
    // timingSafeEqual exige mesmo tamanho; aqui ambos têm 32 bytes (sha256).
    if (recebido.length === esperado.length && timingSafeEqual(recebido, esperado)) {
      confere = true;
    }
  }
  return confere ? { ok: true, timestamp: assinatura.timestamp } : { ok: false, motivo: "hmac_invalido" };
}

const envelopeSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(200)
      .refine((v) => !/\s/.test(v), "event id não pode ter espaço"),
    event: z.string().min(1).max(200),
  })
  .passthrough();

export type EnvelopeEvento = { id: string; event: string; companyUuid: string | null };

function companyDoPayload(bruto: Record<string, unknown>): string | null {
  const direto = bruto.company_uuid;
  if (typeof direto === "string" && direto.trim()) return direto.trim();
  const dados = bruto.data;
  if (dados && typeof dados === "object" && !Array.isArray(dados)) {
    const aninhado = (dados as Record<string, unknown>).company_uuid;
    if (typeof aninhado === "string" && aninhado.trim()) return aninhado.trim();
  }
  return null;
}

/**
 * Extrai `id`, `event` e (só para conferir contra o mapa da org) o
 * `company_uuid` declarado. Nenhum outro campo de `data` entra no banco;
 * tenant nunca é decidido pelo corpo — o `company_uuid`, quando presente,
 * só pode CONFIRMAR a company do endpoint, nunca trocar.
 */
export function lerEnvelopeEvento(corpo: string | Buffer): { ok: true; evento: EnvelopeEvento } | { ok: false } {
  let bruto: unknown;
  try {
    const texto =
      typeof corpo === "string"
        ? corpo
        : new TextDecoder("utf-8", { fatal: true }).decode(corpo);
    bruto = JSON.parse(texto);
  } catch {
    return { ok: false };
  }
  const parsed = envelopeSchema.safeParse(bruto);
  if (!parsed.success) return { ok: false };
  return {
    ok: true,
    evento: {
      id: parsed.data.id,
      event: parsed.data.event,
      companyUuid: companyDoPayload(parsed.data as Record<string, unknown>),
    },
  };
}

export function hashDoCorpo(corpo: string | Buffer): string {
  return createHash("sha256")
    .update(typeof corpo === "string" ? Buffer.from(corpo, "utf8") : corpo)
    .digest("hex");
}

export function hashDoTokenRota(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Decide o que fazer quando `(org, event.id)` já está na inbox. */
export function decidirEventoRepetido(args: {
  hashExistente: string;
  hashRecebido: string;
}): "replay" | "conflito" {
  return args.hashExistente === args.hashRecebido ? "replay" : "conflito";
}

export interface MaterialEndpointWebhook {
  rota: string;
  rotaTokenHash: string;
  segredo: string;
  segredoCampos: SegredoCifradoBytea;
}

/**
 * Gera material de um endpoint novo: token opaco de rota (só o SHA-256 vai
 * para o banco) e segredo HMAC aleatório cifrado com AAD = organization_id.
 * O retorno é mostrado UMA vez a quem provisiona (BFF/ops); nunca ao tenant.
 */
export function gerarMaterialEndpointWebhook(args: {
  organizationId: string;
  segredoExistente?: string;
}): MaterialEndpointWebhook {
  const rota = gerarTokenRota();
  const segredo = args.segredoExistente?.trim() || randomBytes(32).toString("hex");
  const cifrado = cifrarSegredo(segredo, args.organizationId);
  return {
    rota,
    rotaTokenHash: hashDoTokenRota(rota),
    segredo,
    segredoCampos: paraBytea(cifrado),
  };
}
