/**
 * O PEPPER DO CÓDIGO CURTO — explícito, DERIVADO do segredo interno, ou bloqueado.
 *
 * Medido antes desta correção: nenhuma tag publicada tinha o gerador de
 * `ORCAMENTO_CODE_PEPPER` (3.2.7, 3.2.8 e 3.2.9 — zero ocorrências), e o
 * `update.sh` que roda numa atualização é sempre o da versão ANTIGA. Resultado:
 * toda instalação existente que atualizasse para a próxima release subia em 500
 * (o boot exigia a variável e não havia quem a gerasse).
 *
 * Regras, nesta ordem:
 *
 * 1. **Pepper explícito de 32+ bytes vence** e nunca é substituído.
 * 2. Pepper **ausente/vazio** deriva com HKDF-SHA256 a partir do
 *    `INTERNAL_SECRET` (≥ 32 bytes). O derivado é estável entre reinícios e
 *    igual em app e worker (mesmo segredo, mesmo salt/info versionados); a
 *    chave não é reutilizada para nada mais.
 * 3. Pepper explícito **abaixo de 32 bytes** é má configuração e o valor NUNCA
 *    entra em HMAC: com o banco vazado o atacante não adivinha o código, ele
 *    testa o pepper (recalcula semente → código → hash e compara). Dez
 *    caracteres caem em minutos — e aí ele aprova orçamento pela superfície
 *    pública. Nesse estado o app sobe, mas emissor/resolvedor/approve do link
 *    público respondem 503 e o health fica `invalid` (fail-closed escopado).
 *    Corrigir para 32+ volta a emitir; os links do valor curto morrem, como em
 *    qualquer rotação de chave comprometida.
 *
 * Sem nenhum dos dois — ou com `INTERNAL_SECRET` < 32 bytes na hora de derivar
 * — **lança**. Nunca cai em string vazia, constante, timestamp ou
 * `Math.random`.
 *
 * O log de boot é UM por processo e leva só origem + fingerprint — nunca o
 * pepper nem o segredo. O fingerprint (8 hex de HMAC(pepper, "fingerprint"))
 * existe para comparar app e worker: a origem sozinha não prova que os dois
 * derivaram o mesmo valor. No estado `invalid` não há fingerprint, porque isso
 * exigiria usar o valor curto como chave.
 */
import { createHmac, hkdfSync } from "node:crypto";

import { logger } from "@/lib/logger";

import { pepperDoOrcamentoInvalido, segredoInternoCurto } from "./pepper-config";

export { pepperDoOrcamentoInvalido };

/** 32 bytes é o piso da doutrina, para o pepper e para o segredo de origem. */
export const BYTES_MINIMOS_DO_PEPPER = 32;
export const BYTES_MINIMOS_DO_SEGREDO = 32;

/** Fixos e versionados de propósito: mudar qualquer um invalida TODO link. */
const SALT = "nexus:orcamento-code:v1";
const INFO = "orcamento-code:pepper:v1";

export type OrigemDoPepper = "env" | "derived" | "invalid";

export interface PepperDoOrcamento {
  pepper: string;
  origem: OrigemDoPepper;
  /** 8 hex de HMAC(pepper, "fingerprint"); não secreto, só compara versões. */
  fingerprint: string;
}

/** Pepper explícito abaixo do piso: a chave não pode ser usada (fail-closed). */
export class PepperInvalidoError extends Error {
  constructor(
    motivo = `ORCAMENTO_CODE_PEPPER com menos de ${BYTES_MINIMOS_DO_PEPPER} bytes: o link público do orçamento está indisponível até a chave ser corrigida.`,
  ) {
    super(motivo);
    this.name = "PepperInvalidoError";
  }
}

function bytes(valor: string): number {
  return Buffer.byteLength(valor, "utf8");
}

/**
 * HKDF-SHA256(segredo, salt fixo, info versionada) → 32 bytes em base64url.
 *
 * Determinístico por construção: a mesma instalação deriva o mesmo valor em
 * qualquer processo e em qualquer reinício, sem persistir nada.
 */
export function derivarPepperDoOrcamento(segredoInterno: string): string {
  if (bytes(segredoInterno) < BYTES_MINIMOS_DO_SEGREDO) {
    throw new Error(
      `INTERNAL_SECRET ausente ou com menos de ${BYTES_MINIMOS_DO_SEGREDO} bytes: não há como derivar o pepper do link curto.`,
    );
  }
  const derivado = hkdfSync(
    "sha256",
    Buffer.from(segredoInterno, "utf8"),
    Buffer.from(SALT, "utf8"),
    Buffer.from(INFO, "utf8"),
    BYTES_MINIMOS_DO_PEPPER,
  );
  return Buffer.from(derivado).toString("base64url");
}

/** 8 hex; muda com o pepper e não revela nada dele. */
export function fingerprintDoPepper(pepper: string): string {
  return createHmac("sha256", pepper).update("fingerprint").digest("hex").slice(0, 8);
}

function montar(pepper: string, origem: OrigemDoPepper): PepperDoOrcamento {
  return { pepper, origem, fingerprint: fingerprintDoPepper(pepper) };
}

/** Resolução pura, sem log e sem cache — a base testável. */
export function resolverPepperDoOrcamento(entrada: {
  explicito: string | undefined;
  segredoInterno: string | undefined;
}): PepperDoOrcamento {
  const explícito = (entrada.explicito ?? "").trim();
  if (explícito !== "") {
    // Curto não é derivado por cima NEM usado: a chave não entra em HMAC.
    if (bytes(explícito) < BYTES_MINIMOS_DO_PEPPER) throw new PepperInvalidoError();
    return montar(explícito, "env");
  }

  const segredo = (entrada.segredoInterno ?? "").trim();
  if (bytes(segredo) < BYTES_MINIMOS_DO_SEGREDO) {
    throw new PepperInvalidoError(
      `INTERNAL_SECRET ausente ou com menos de ${BYTES_MINIMOS_DO_SEGREDO} bytes: não há como derivar o pepper do link curto.`,
    );
  }
  return montar(derivarPepperDoOrcamento(segredo), "derived");
}

let _avisou = false;
let _cache: { chave: string; valor: PepperDoOrcamento } | null = null;

/**
 * O pepper em vigor no processo. Cacheado pela ENTRADA (não só pelo resultado),
 * para teste e para quem troca a env em runtime não receber valor velho.
 */
export function pepperDoOrcamento(): PepperDoOrcamento {
  const explicito = process.env.ORCAMENTO_CODE_PEPPER ?? "";
  const segredo = process.env.INTERNAL_SECRET ?? "";
  const chave = `${explicito}\u0000${segredo}`;
  if (_cache?.chave === chave) return _cache.valor;

  let valor: PepperDoOrcamento;
  try {
    valor = resolverPepperDoOrcamento({ explicito, segredoInterno: segredo });
  } catch (erro) {
    if (erro instanceof PepperInvalidoError && !_avisou) {
      _avisou = true;
      // `erro.message` diz QUAL configuração está errada (pepper curto OU
      // INTERNAL_SECRET curto). Mensagem fixa do pepper apontaria a variável
      // errada no caso em que a derivação é que falta. Sem valor no texto.
      logger.error(
        `[orcamento] ${erro.message} Valor NÃO usado: emissor, resolvedor e approve do link público respondem 503 e o health fica invalid. Corrija a configuração (os links da chave anterior morrem, como em rotação).`,
      );
    }
    throw erro;
  }
  _cache = { chave, valor };

  if (!_avisou) {
    _avisou = true;
    // Sem valor e sem segredo no texto: o log é público no Sentry/arquivo.
    const contexto = `origem=${valor.origem} fingerprint=${valor.fingerprint}`;
    if (valor.origem === "env") {
      logger.info(`[orcamento] pepper do link curto: ${contexto}`);
    } else {
      logger.warn(
        `[orcamento] ORCAMENTO_CODE_PEPPER ausente — usando pepper DERIVADO do INTERNAL_SECRET (HKDF-SHA256); ${contexto}. O health fica degraded; defina ORCAMENTO_CODE_PEPPER com 32+ bytes para voltar a env.`,
      );
    }
  }

  return valor;
}

/**
 * Estado para o health — resolve (e loga uma vez), sem devolver o valor.
 *
 * No estado `invalid` não deriva, não imprime e não usa o valor curto. Se NEM
 * o pepper nem o segredo existem, o boot já lançou; aqui devolve `invalid` em
 * vez de derrubar a rota de saúde com 500.
 */
export function saudeDoPepperDoOrcamento(): Omit<PepperDoOrcamento, "pepper"> {
  if (pepperDoOrcamentoInvalido()) return { origem: "invalid", fingerprint: "" };
  try {
    const { origem, fingerprint } = pepperDoOrcamento();
    return { origem, fingerprint };
  } catch {
    return { origem: "invalid", fingerprint: "" };
  }
}

/** Aviso ÚNICO de segredo interno curto: o v1 e o bearer interno herdam o raio. */
let _avisouSegredo = false;

export function avisarSegredoInternoCurto(): void {
  if (!segredoInternoCurto() || _avisouSegredo) return;
  _avisouSegredo = true;
  logger.error(
    "[orcamento] INTERNAL_SECRET com menos de 32 bytes: o link v1 está bloqueado e o MESMO segredo é bearer de /api/internal/agents/run, fallback de cron e HMAC do estado do Google. O bearer só muda em 4.0.0, com ação do operador (ver issue de migração).",
  );
}

/**
 * Aquece o pepper no boot SEM derrubar o app: pepper curto é fail-closed
 * escopado (503 no link público), não crash. O log único já sai dentro de
 * `pepperDoOrcamento`.
 */
export function aquecerPepperDoOrcamento(): void {
  try {
    pepperDoOrcamento();
  } catch {
    // Esperado no estado invalid: /o/ responde 503 e o health fica invalid.
  }
  avisarSegredoInternoCurto();
}
