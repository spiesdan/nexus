/**
 * Cifra de credenciais e segredos da ponte MIT da Expedição (P1, C-11).
 *
 * AES-256-GCM com AAD = `organization_id`: o mesmo ciphertext/iv/tag de uma
 * organização não decifra como outra (o contexto autenticado entra no GCM).
 * A chave fica FORA do banco (`EXPEDICAO_CRED_AES_KEYS`, JSON `{ kid: base64 }`
 * com 32 bytes por chave) e o `kid` ativo vem de `EXPEDICAO_CRED_AES_KID`.
 * Assim a rotação é adicionar o `kid` novo, trocar o ativo e re-cifrar sob
 * demanda; chaves antigas continuam decifrando o que estava gravado com elas.
 *
 * Fail-closed: sem chave válida, todo `cifrar`/`decifrar` lança erro tipado —
 * o chamador responde 503/500 e NUNCA grava plaintext, nem cai para uma chave
 * padrão. Plaintext só vive na memória da requisição; nunca é logado nem
 * retornado ao browser.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { bufToBytea, byteaToBuffer } from "@/lib/crypto/aes_gcm";
import { env } from "@/lib/env";

const TAMANHO_CHAVE = 32;
const TAMANHO_IV = 12;
const TAMANHO_TAG = 16;

export class CriptoIndisponivelError extends Error {
  constructor(message = "Cifra da ponte Expedição indisponível: chave AES não configurada ou inválida.") {
    super(message);
    this.name = "CriptoIndisponivelError";
  }
}

export class CifraInvalidaError extends Error {
  constructor() {
    super("Não foi possível decifrar o segredo desta organização.");
    this.name = "CifraInvalidaError";
  }
}

/** Material cifrado como fica no banco (bytea). */
export interface SegredoCifrado {
  cifra: Buffer;
  iv: Buffer;
  tag: Buffer;
  kid: string;
}

/** Material cifrado no formato que o PostgREST grava/lê (literal `\x`). */
export interface SegredoCifradoBytea {
  cifrado: string;
  iv: string;
  tag: string;
  kid: string;
}

function lerChaves(): Record<string, Buffer> {
  const bruto = env.EXPEDICAO_CRED_AES_KEYS?.trim() ?? "";
  if (!bruto) throw new CriptoIndisponivelError();
  let json: unknown;
  try {
    json = JSON.parse(bruto);
  } catch {
    throw new CriptoIndisponivelError("EXPEDICAO_CRED_AES_KEYS não é um JSON válido.");
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    throw new CriptoIndisponivelError("EXPEDICAO_CRED_AES_KEYS deve ser um objeto { kid: base64 }.");
  }
  const chaves: Record<string, Buffer> = {};
  for (const [kid, valor] of Object.entries(json as Record<string, unknown>)) {
    const nome = kid.trim();
    if (!nome || nome.length > 64) {
      throw new CriptoIndisponivelError("kid de chave inválido em EXPEDICAO_CRED_AES_KEYS.");
    }
    if (typeof valor !== "string") {
      throw new CriptoIndisponivelError(`Chave "${nome}" não é uma string base64.`);
    }
    const buf = Buffer.from(valor.trim(), "base64");
    if (buf.length !== TAMANHO_CHAVE) {
      throw new CriptoIndisponivelError(
        `Chave "${nome}" deve ter exatamente ${TAMANHO_CHAVE} bytes em base64 (lido: ${buf.length}).`,
      );
    }
    chaves[nome] = buf;
  }
  if (Object.keys(chaves).length === 0) {
    throw new CriptoIndisponivelError("EXPEDICAO_CRED_AES_KEYS não tem nenhuma chave.");
  }
  return chaves;
}

export function kidAtivo(): string {
  return env.EXPEDICAO_CRED_AES_KID?.trim() || "v1";
}

function chavePara(kid: string): Buffer {
  const chaves = lerChaves();
  const chave = chaves[kid];
  if (!chave) throw new CriptoIndisponivelError(`Chave "${kid}" não está em EXPEDICAO_CRED_AES_KEYS.`);
  return chave;
}

function validarAad(aad: string): Buffer {
  const texto = aad?.trim();
  if (!texto) throw new CriptoIndisponivelError("AAD (organization_id) é obrigatório para cifrar/decifrar.");
  return Buffer.from(texto, "utf8");
}

/** true se há pelo menos uma chave configurada e válida (para health/prontidão). */
export function cifraDisponivel(): boolean {
  try {
    lerChaves();
    chavePara(kidAtivo());
    return true;
  } catch {
    return false;
  }
}

/**
 * Cifra um segredo com AAD = organization_id.
 * Lança `CriptoIndisponivelError` se a chave não estiver configurada.
 */
export function cifrarSegredo(plaintext: string, organizationId: string): SegredoCifrado {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new Error("Segredo vazio não pode ser cifrado.");
  }
  const kid = kidAtivo();
  const chave = chavePara(kid);
  const aad = validarAad(organizationId);
  const iv = randomBytes(TAMANHO_IV);
  const cipher = createCipheriv("aes-256-gcm", chave, iv);
  cipher.setAAD(aad);
  const cifra = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  if (tag.length !== TAMANHO_TAG) {
    throw new Error(`tag length inesperada: ${tag.length}`);
  }
  return { cifra, iv, tag, kid };
}

/**
 * Decifra um segredo da organização. Chave errada, `kid` ausente, IV/tag
 * adulterados ou AAD de OUTRA organização → `CifraInvalidaError` (mensagem
 * única, sem detalhe que ajude a distinguir o motivo).
 */
export function decifrarSegredo(segredo: SegredoCifrado, organizationId: string): string {
  // Configuração ausente/inválida é indisponibilidade operacional (não vira
  // "segredo inválido"): propaga CriptoIndisponivelError. Já um `kid` que não
  // está no mapa é tratado como cifra inválida, sem revelar detalhe.
  const chaves = lerChaves();
  const chave = chaves[segredo.kid];
  if (!chave) throw new CifraInvalidaError();
  const aad = validarAad(organizationId);
  try {
    const decipher = createDecipheriv("aes-256-gcm", chave, segredo.iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(segredo.tag);
    const plaintext = Buffer.concat([decipher.update(segredo.cifra), decipher.final()]);
    return plaintext.toString("utf8");
  } catch {
    throw new CifraInvalidaError();
  }
}

/** Converte o material cifrado para os literais bytea que o PostgREST aceita. */
export function paraBytea(segredo: SegredoCifrado): SegredoCifradoBytea {
  return {
    cifrado: bufToBytea(segredo.cifra),
    iv: bufToBytea(segredo.iv),
    tag: bufToBytea(segredo.tag),
    kid: segredo.kid,
  };
}

/** Lê do PostgREST (literal `\x…`, hex puro ou Buffer) e devolve o material. */
export function deBytea(linha: {
  cifrado: unknown;
  iv: unknown;
  tag: unknown;
  kid: string;
}): SegredoCifrado {
  return {
    cifra: byteaToBuffer(linha.cifrado),
    iv: byteaToBuffer(linha.iv),
    tag: byteaToBuffer(linha.tag),
    kid: linha.kid,
  };
}

/** Últimos 4 caracteres para identificação visual. Nunca devolve segredo inteiro. */
export function ultimos4(plaintext: string): string {
  const limpo = plaintext.trim();
  return limpo.length <= 4 ? limpo : limpo.slice(-4);
}

/** Token opaco de rota de webhook (vai na URL; o banco guarda só o hash). */
export function gerarTokenRota(): string {
  return randomBytes(32).toString("base64url");
}
