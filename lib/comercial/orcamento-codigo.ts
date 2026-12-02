import { createHmac, randomBytes } from "node:crypto";

import { pepperDoOrcamento } from "./pepper";

/**
 * O CÓDIGO CURTO DO ORÇAMENTO — 12 chars base32 Crockford, determinístico.
 *
 * O parecer da Segurança fechou 60 bits + HMAC-SHA256 com pepper dedicado.
 * O código é SORTEADO com `crypto.randomBytes` — não deriva de id, versão ou
 * contador. O banco guarda só o HMAC; o código em claro só existe na resposta
 * que o operador recebe. Cada emissão cria um código novo e os anteriores
 * continuam válidos até vencer (não quebra link já enviado).
 *
 * O parser é ESTRITO e por formato, sem fallback: `v1.` só vai para o
 * verificador antigo; 12 chars do alfabeto canônico só vão para o código. Um
 * formato nunca é candidato no outro.
 */
export const ALFABETO_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const TAMANHO_DO_CODIGO = 12;
const REGEX_CANONICA = /^[0-9A-HJKMNP-TV-Z]{12}$/;

export type SegmentoDoOrcamento =
  | { tipo: "v1"; valor: string }
  | { tipo: "codigo"; codigo: string };

function pepper(): string {
  // Explícito (>= 32 bytes) vence; sem ele, o pepper é derivado do
  // INTERNAL_SECRET. Sem os dois, `pepperDoOrcamento` lança: nunca há HMAC com
  // chave vazia — um pepper fraco é o mesmo que hash sem pepper.
  return pepperDoOrcamento().pepper;
}

/** Forma canônica para o HMAC: maiúsculas e aliases Crockford. */
export function normalizarCodigo(bruto: string): string {
  return bruto.trim().toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0");
}

/** Semente aleatória da linha; NÃO é contador nem id previsível. */
export function gerarSementeDoOrcamento(): string {
  return randomBytes(16).toString("hex");
}

/**
 * Código = HMAC(pepper, pedido + semente), truncado em 60 bits. Sem o pepper
 * não se reconstrói nem se varre o espaço; a semente fica na linha para o
 * código poder ser reusado sem guardar o plaintext.
 */
export function codigoDoOrcamento(orderId: string, semente: string): string {
  const digest = createHmac("sha256", pepper())
    .update(`orcamento-codigo:geracao:v1:${orderId}:${semente}`)
    .digest();
  let n = digest.readBigUInt64BE(0) >> 4n;
  let saida = "";
  for (let i = 0; i < TAMANHO_DO_CODIGO; i += 1) {
    saida = ALFABETO_CROCKFORD[Number(n & 31n)]! + saida;
    n >>= 5n;
  }
  return saida;
}

/** HMAC do código; é o que vai para o banco. Domínio separado do v1. */
export function hashDoCodigo(codigo: string): string {
  return createHmac("sha256", pepper())
    .update(`orcamento-codigo:hash:v1:${normalizarCodigo(codigo)}`)
    .digest("hex");
}

/**
 * Classifica o segmento da URL. Estrito: nada de trim, lowercase criativo,
 * hífen, ponto no código ou fallback entre formatos.
 */
export function classificarSegmento(segmento: string): SegmentoDoOrcamento | null {
  if (segmento.startsWith("v1.")) return { tipo: "v1", valor: segmento };
  if (REGEX_CANONICA.test(segmento)) return { tipo: "codigo", codigo: segmento };
  return null;
}
