/**
 * Cola HTTP do BFF P4.2-09 (`/api/v1/expedicao-bff/{settings*,flags*,relatorios*}`
 * — contrato `p4209-v1`, o mesmo consumido pela UI do console).
 *
 * Regras:
 *  - sessão de console obrigatória (`autenticarConsole` no handler): GET com
 *    `expedicao:read` (viewer+), PUT com `expedicao:manage` (manager+); Origin/
 *    CSRF do console já aplicados pelo guard; tenant (header/query) → 400;
 *  - corpo JSON estrito: `application/json` (senão 415), ≤ 16 KiB (413), JSON
 *    objeto (lista/null → 422), chaves de tenant/protótipo proibidas no BFF
 *    (422) — o resto da allowlist fecha na zona; PUT exige `Idempotency-Key`
 *    `[A-Za-z0-9._:-]{8,200}` (validado, sem corpo/segredo em log);
 *  - sucesso repassa `{ data, meta? }` em 200 com `Cache-Control: no-store,
 *    private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff` e
 *    `X-Request-Id`; erro de negócio da zona preserva status + envelope
 *    `{ error, codigo, erros? }`; indisponibilidade vira 503 fixo sem detalhe;
 *  - nada aqui loga corpo, query, credencial ou resposta.
 */
import { NextResponse, type NextRequest } from "next/server";

import { fail, ok, type ApiSuccess } from "@/lib/api/wrappers";

import { lerCorpoComTeto } from "./corpo";
import {
  P4209_AUDITORIA_LIMITE_MAX,
  P4209_AUDITORIA_LIMITE_MIN,
  P4209_CATEGORIA_RE,
  P4209_DATA_RE,
  P4209_FLAG_RE,
  P4209_MAX_CORPO_BYTES,
  P4209ErroZonaError,
  type P4209Resposta,
} from "./p4-2-09-settings";

/** Headers de todas as respostas P4.2-09 (mesmo contrato da zona). */
export const P4209_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
};

export const P4209_IDEM_RE = /^[A-Za-z0-9._:-]{8,200}$/;

const MAX_CHAVES_CORPO = 64;
const MAX_CHAVE_CORPO = 80;

/**
 * Chaves que nunca podem entrar em corpo de settings/flags: tenant/segredo de
 * consulta herdado de `requestTentaTenant` + poluição de protótipo. As demais
 * chaves seguem para a allowlist fechada da zona (que responde `erros` por
 * campo, código `configuracao_invalida`/`chave_secreta_proibida`).
 */
const CHAVES_PROIBIDAS_CORPO: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "company",
  "company_uuid",
  "companyuuid",
  "company_id",
  "companyid",
  "organization",
  "organization_id",
  "organizationid",
  "org",
  "org_id",
  "orgid",
  "organizacao",
  "organizacao_id",
  "tenant",
  "tenant_id",
  "tenantid",
  "filter",
  "filters",
  "with",
  "expand",
  "include",
  "fields",
  "sort",
  "morph",
  "debug",
  "api_credential",
  "access_token",
  "token",
]);

export function erroP4209(
  codigo: string,
  mensagem: string,
  status: number,
  requestId: string,
  details?: unknown,
): NextResponse {
  return fail(codigo, mensagem, status, {
    requestId,
    headers: { ...P4209_HEADERS },
    ...(details !== undefined ? { details } : {}),
  });
}

export function respostaIndisponivelP4209(requestId: string): NextResponse {
  return erroP4209("unavailable", "Serviço da Expedição indisponível.", 503, requestId);
}

export function respostaCategoriaDesconhecidaP4209(requestId: string): NextResponse {
  return erroP4209("categoria_desconhecida", "Categoria de configuração desconhecida.", 404, requestId);
}

export function respostaFlagDesconhecidaP4209(requestId: string): NextResponse {
  return erroP4209("flag_desconhecida", "Flag desconhecida no catálogo.", 404, requestId);
}

/** Mapeia erro do serviço P4.2-09 para HTTP: 4xx da zona preservado; resto 503. */
export function responderErroP4209(erro: unknown, requestId: string): NextResponse {
  if (erro instanceof P4209ErroZonaError) {
    return NextResponse.json(erro.corpo, {
      status: erro.status,
      headers: { ...P4209_HEADERS, "X-Request-Id": requestId },
    });
  }
  return respostaIndisponivelP4209(requestId);
}

/** Aguarda a chamada à zona e responde no envelope `{ data, meta? }` ou erro. */
export async function responderZonaP4209(
  promessa: Promise<P4209Resposta>,
  requestId: string,
): Promise<NextResponse> {
  try {
    const resposta = await promessa;
    return ok(resposta.data, {
      requestId,
      headers: { ...P4209_HEADERS },
      ...(resposta.meta !== undefined
        ? { meta: resposta.meta as ApiSuccess<unknown>["meta"] }
        : {}),
    });
  } catch (erro) {
    return responderErroP4209(erro, requestId);
  }
}

export function validarIdempotencyKeyP4209(
  req: NextRequest,
  requestId: string,
): NextResponse | null {
  const chave = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!P4209_IDEM_RE.test(chave)) {
    return erroP4209("payload_invalido", "Idempotency-Key obrigatório.", 422, requestId);
  }
  return null;
}

export function categoriaP4209Valida(valor: string): boolean {
  return P4209_CATEGORIA_RE.test(valor);
}

export function flagP4209Valida(valor: string): boolean {
  return P4209_FLAG_RE.test(valor);
}

type LeituraCorpo = { ok: true; corpo: Record<string, unknown> } | { ok: false; response: NextResponse };

/**
 * Lê um objeto JSON estrito (espelha os códigos da zona): 415
 * `content_type_invalido`, 413 `payload_muito_grande`, 400 `json_invalido`,
 * 422 `payload_invalido`. `bloquearChavesProibidas` rejeita chaves de
 * tenant/protótipo (PUT de settings) antes de qualquer chamada à zona.
 */
export async function lerObjetoEstritoP4209(
  req: NextRequest,
  requestId: string,
  opts: { bloquearChavesProibidas?: boolean } = {},
): Promise<LeituraCorpo> {
  const tipo = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (tipo !== "application/json") {
    return {
      ok: false,
      response: erroP4209("content_type_invalido", "Unsupported Media Type.", 415, requestId),
    };
  }
  const leitura = await lerCorpoComTeto(req, P4209_MAX_CORPO_BYTES);
  if (!leitura.ok) {
    if (leitura.motivo === "muito_grande") {
      return {
        ok: false,
        response: erroP4209("payload_muito_grande", "Payload Too Large.", 413, requestId),
      };
    }
    return { ok: false, response: erroP4209("json_invalido", "Bad Request.", 400, requestId) };
  }
  if (leitura.bytes.byteLength === 0) {
    return { ok: false, response: erroP4209("json_invalido", "Bad Request.", 400, requestId) };
  }
  let bruto: unknown;
  try {
    bruto = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(leitura.bytes));
  } catch {
    return { ok: false, response: erroP4209("json_invalido", "Bad Request.", 400, requestId) };
  }
  if (bruto === null || typeof bruto !== "object" || Array.isArray(bruto)) {
    return {
      ok: false,
      response: erroP4209("payload_invalido", "Envie um objeto JSON.", 422, requestId),
    };
  }
  const corpo = bruto as Record<string, unknown>;
  const chaves = Object.keys(corpo);
  if (opts.bloquearChavesProibidas) {
    if (chaves.length > MAX_CHAVES_CORPO) {
      return {
        ok: false,
        response: erroP4209("payload_invalido", "Chave não permitida.", 422, requestId),
      };
    }
    for (const chave of chaves) {
      if (chave.length === 0 || chave.length > MAX_CHAVE_CORPO || /[\u0000-\u001f]/.test(chave)) {
        return {
          ok: false,
          response: erroP4209("payload_invalido", "Chave não permitida.", 422, requestId),
        };
      }
      if (CHAVES_PROIBIDAS_CORPO.has(chave.trim().toLowerCase())) {
        return {
          ok: false,
          response: erroP4209("payload_invalido", "Chave não permitida.", 422, requestId),
        };
      }
    }
  }
  return { ok: true, corpo };
}

/** Valida o corpo estrito de `PUT .../flags/:flag`: apenas `{ habilitada: bool }`. */
export function corpoFlagP4209Valido(corpo: Record<string, unknown>): boolean {
  const chaves = Object.keys(corpo);
  return chaves.length === 1 && chaves[0] === "habilitada" && typeof corpo.habilitada === "boolean";
}

export type LeituraQuery<T> = { ok: true; valor: T } | { ok: false; response: NextResponse };

/** `?limite=` opcional, inteiro 1..200, sem repetição; ausente → null (zona aplica 50). */
export function lerLimiteAuditoriaP4209(req: NextRequest, requestId: string): LeituraQuery<number | null> {
  const params = req.nextUrl.searchParams;
  // O guard de console compara chaves em minúsculas; aqui a query é
  // case-sensitive — `?LIMITE=` não pode virar default silencioso.
  for (const chave of params.keys()) {
    if (chave !== "limite") {
      return {
        ok: false,
        response: erroP4209("invalid_request", "Requisição inválida.", 400, requestId),
      };
    }
  }
  const valores = params.getAll("limite");
  if (valores.length === 0) return { ok: true, valor: null };
  const invalido = {
    ok: false as const,
    response: erroP4209("payload_invalido", "Parâmetros inválidos.", 422, requestId),
  };
  if (valores.length > 1) return invalido;
  const bruto = valores[0] ?? "";
  if (!/^\d{1,3}$/.test(bruto)) return invalido;
  const limite = Number(bruto);
  if (limite < P4209_AUDITORIA_LIMITE_MIN || limite > P4209_AUDITORIA_LIMITE_MAX) return invalido;
  return { ok: true, valor: limite };
}

/** `?de=&ate=` opcionais em `YYYY-MM-DD`, sem repetição; regra de período é da zona. */
export function lerPeriodoRelatorioP4209(
  req: NextRequest,
  requestId: string,
): LeituraQuery<{ de?: string; ate?: string }> {
  const params = req.nextUrl.searchParams;
  // Case-sensitive: `?DE=`/`?ATE=` não podem ser ignorados em silêncio.
  for (const chave of params.keys()) {
    if (chave !== "de" && chave !== "ate") {
      return {
        ok: false,
        response: erroP4209("invalid_request", "Requisição inválida.", 400, requestId),
      };
    }
  }
  const invalido = {
    ok: false as const,
    response: erroP4209("periodo_invalido", "Parâmetros de período inválidos.", 422, requestId),
  };
  const de = params.get("de");
  const ate = params.get("ate");
  if (params.getAll("de").length > 1 || params.getAll("ate").length > 1) return invalido;
  if (de !== null && !P4209_DATA_RE.test(de)) return invalido;
  if (ate !== null && !P4209_DATA_RE.test(ate)) return invalido;
  return {
    ok: true,
    valor: {
      ...(de !== null ? { de } : {}),
      ...(ate !== null ? { ate } : {}),
    },
  };
}
