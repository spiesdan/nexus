/**
 * O PEPPER DO CÓDIGO CURTO — explícito, ou DERIVADO do segredo interno.
 *
 * Medido antes desta correção: nenhuma tag publicada tinha o gerador de
 * `ORCAMENTO_CODE_PEPPER` (3.2.7, 3.2.8 e 3.2.9 — zero ocorrências), e o
 * `update.sh` que roda numa atualização é sempre o da versão ANTIGA. Resultado:
 * toda instalação existente que atualizasse para a próxima release subia em 500
 * (o boot exigia a variável e não havia quem a gerasse). O fallback abaixo
 * remove essa ação do operador sem abrir mão de um pepper forte.
 *
 * Regras, nesta ordem:
 *
 * 1. **O valor explícito sempre vence** e nunca é sobrescrito — quem fixou um
 *    pepper continua com ele, e os links já emitidos continuam válidos.
 * 2. Sem valor válido (ausente ou < 32 bytes), deriva com HKDF-SHA256 a partir
 *    de `INTERNAL_SECRET`, que é obrigatório no boot. O derivado é estável
 *    entre reinícios e igual em app e worker (mesmo segredo, mesmo salt).
 * 3. Sem NENHUM dos dois, lança. Nunca cai em string vazia: um HMAC com chave
 *    vazia é o mesmo que hash sem pepper.
 *
 * O aviso de boot é UM por processo e não imprime valor nenhum — nem o pepper,
 * nem o segredo de origem.
 */
import { hkdfSync } from "node:crypto";

import { logger } from "@/lib/logger";

/** 32 bytes é o piso da doutrina (o mesmo que o install gera). */
export const BYTES_MINIMOS_DO_PEPPER = 32;

/** Fixos de propósito: mudar qualquer um invalida TODO link já emitido. */
const SALT = "nexus:orcamento-code:v1";
const INFO = "pepper";

export type OrigemDoPepper = "env" | "derivado";

export interface PepperDoOrcamento {
  pepper: string;
  origem: OrigemDoPepper;
}

/**
 * HKDF-SHA256(segredo, salt fixo, info "pepper") → 32 bytes em base64url.
 *
 * Determinístico por construção: a mesma instalação deriva o mesmo valor em
 * qualquer processo e em qualquer reinício, sem precisar persistir nada.
 */
export function derivarPepperDoOrcamento(segredoInterno: string): string {
  const bytes = hkdfSync(
    "sha256",
    Buffer.from(segredoInterno, "utf8"),
    Buffer.from(SALT, "utf8"),
    Buffer.from(INFO, "utf8"),
    BYTES_MINIMOS_DO_PEPPER,
  );
  return Buffer.from(bytes).toString("base64url");
}

function valido(valor: string | undefined): string | null {
  const limpo = (valor ?? "").trim();
  return Buffer.byteLength(limpo, "utf8") >= BYTES_MINIMOS_DO_PEPPER ? limpo : null;
}

/** Resolução pura, sem log e sem cache — a base testável. */
export function resolverPepperDoOrcamento(entrada: {
  explicito: string | undefined;
  segredoInterno: string | undefined;
}): PepperDoOrcamento {
  const explícito = valido(entrada.explicito);
  if (explícito !== null) return { pepper: explícito, origem: "env" };

  const segredo = (entrada.segredoInterno ?? "").trim();
  if (segredo === "") {
    throw new Error(
      "ORCAMENTO_CODE_PEPPER ausente e INTERNAL_SECRET vazio: não há como derivar o pepper do link curto.",
    );
  }

  return { pepper: derivarPepperDoOrcamento(segredo), origem: "derivado" };
}

let _avisouDerivado = false;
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

  const valor = resolverPepperDoOrcamento({ explicito, segredoInterno: segredo });
  _cache = { chave, valor };

  if (valor.origem === "derivado" && !_avisouDerivado) {
    _avisouDerivado = true;
    // Sem valor e sem segredo no texto: o log é público no Sentry/arquivo.
    logger.warn(
      "[orcamento] ORCAMENTO_CODE_PEPPER ausente ou curto — usando pepper DERIVADO de INTERNAL_SECRET (HKDF-SHA256). Links já emitidos continuam válidos; para fixar um pepper próprio, defina ORCAMENTO_CODE_PEPPER com 32+ bytes.",
    );
  }

  return valor;
}

/** Só a origem, para o health — não deriva nem loga. */
export function origemDoPepperDoOrcamento(): OrigemDoPepper {
  return valido(process.env.ORCAMENTO_CODE_PEPPER) !== null ? "env" : "derivado";
}
