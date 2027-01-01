/**
 * Cola HTTP do BFF de rastreio P4.2-08 (`/api/v1/expedicao/rastreio/**` —
 * contrato `p4208-v1`, consumido pelo console Live Operations).
 *
 * Regras:
 *  - sessão de console obrigatória (`autenticarConsole` no handler): leitura
 *    com `expedicao:read` (viewer+), escrita com `expedicao:manage`
 *    (manager+; viewer/agent → 403 `forbidden_role` no servidor); Origin/CSRF
 *    do guard; `company_uuid` só da sessão (nunca body/query/header);
 *  - TODA resposta desta superfície usa o envelope do contrato: sucesso
 *    `{ data, meta? }`; erro **flat** `{ error: <string>, codigo: <slug>,
 *    erros?: { campo: motivo } }` — inclusive as respostas do guard de
 *    sessão/CSRF (o `fail()` local `{error:{code,message}}` é convertido);
 *  - headers `Cache-Control: no-store, private`, `Pragma: no-cache`,
 *    `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` e
 *    `X-Request-Id` em sucesso e erro;
 *  - corpo JSON estrito: `application/json` (415), ≤ 16 KiB (413), JSON
 *    objeto (400/422); `POST .../links` aceita só `validade_minutos`,
 *    `exigir_pin`, `pin`, `expor_provas` (chave extra/tenant → 422
 *    `payload_invalido` com `erros` por campo antes de qualquer chamada);
 *  - 4xx de negócio da zona preservado (inclusive 429 + `Retry-After`);
 *    indisponibilidade vira 503 fixo `indisponivel` sem detalhe;
 *  - nada aqui loga corpo, query, credencial ou resposta.
 */
import { NextResponse, type NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";

import { lerCorpoComTeto } from "./corpo";
import {
  P4208ErroZonaError,
  P4208IndisponivelError,
  P4208MuitasRequisicoesError,
} from "./p4-2-08-erros";
import {
  P4208_IDEM_RE,
  P4208_MAX_CORPO_BYTES,
  type P4208Resposta,
} from "./p4-2-08-rastreio";

/** Headers de todas as respostas P4.2-08 do console (contrato §2). */
export const P4208_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export const P4208_CHAVES_CORPO_LINK: ReadonlySet<string> = new Set([
  "validade_minutos",
  "exigir_pin",
  "pin",
  "expor_provas",
]);

const MAX_CHAVE = 80;
const QUERY_VALOR_RE = /^[A-Za-z0-9._:+,~-]{1,120}$/;

export interface OpcoesErroP4208 {
  erros?: Record<string, string>;
  retryAfterSec?: number;
  headers?: Record<string, string>;
}

/** Erro flat `{ error, codigo, erros? }` com os headers do contrato. */
export function erroP4208(
  codigo: string,
  mensagem: string,
  status: number,
  requestId: string,
  opts: OpcoesErroP4208 = {},
): NextResponse {
  const corpo: Record<string, unknown> = { error: mensagem, codigo };
  if (opts.erros && Object.keys(opts.erros).length > 0) corpo.erros = opts.erros;
  const headers: Record<string, string> = {
    ...P4208_HEADERS,
    ...(opts.headers ?? {}),
    "X-Request-Id": requestId,
  };
  if (opts.retryAfterSec !== undefined) {
    headers["Retry-After"] = String(Math.max(1, Math.trunc(opts.retryAfterSec)));
  }
  return NextResponse.json(corpo, { status, headers });
}

export function respostaIndisponivelP4208(requestId: string): NextResponse {
  return erroP4208("indisponivel", "Rastreamento indisponível.", 503, requestId);
}

export function respostaNaoEncontradoP4208(
  requestId: string,
  mensagem = "Rastreamento não encontrado.",
): NextResponse {
  return erroP4208("nao_encontrado", mensagem, 404, requestId);
}

/** Mapeia o erro do serviço para HTTP: 4xx da zona preservado; resto 503/429. */
export function responderErroP4208(erro: unknown, requestId: string): NextResponse {
  if (erro instanceof P4208ErroZonaError) {
    const headers: Record<string, string> = { ...P4208_HEADERS, "X-Request-Id": requestId };
    if (erro.retryAfterSec !== null) headers["Retry-After"] = String(Math.max(1, erro.retryAfterSec));
    return NextResponse.json(erro.corpo, { status: erro.status, headers });
  }
  if (erro instanceof P4208MuitasRequisicoesError) {
    return erroP4208("muitas_requisicoes", "Muitas requisições.", 429, requestId, {
      retryAfterSec: erro.retryAfterSec,
    });
  }
  return respostaIndisponivelP4208(requestId);
}

/**
 * Aguarda a chamada à zona e responde `{ data, meta? }` (200/201), `204` sem
 * corpo na revogação, ou o erro mapeado (4xx preservado / 503 fixo).
 */
export async function responderZonaP4208(
  promessa: Promise<P4208Resposta>,
  requestId: string,
): Promise<NextResponse> {
  try {
    const resposta = await promessa;
    if (resposta.status === 204) {
      return new NextResponse(null, {
        status: 204,
        headers: { ...P4208_HEADERS, "X-Request-Id": requestId },
      });
    }
    const opcoes = {
      requestId,
      headers: { ...P4208_HEADERS },
      ...(resposta.meta !== undefined ? { meta: resposta.meta as Record<string, unknown> } : {}),
    };
    if (resposta.status === 201) {
      return ok(resposta.data ?? null, { ...opcoes, status: 201 });
    }
    return ok(resposta.data ?? null, opcoes);
  } catch (erro) {
    if (erro instanceof P4208IndisponivelError) return respostaIndisponivelP4208(requestId);
    return responderErroP4208(erro, requestId);
  }
}

/**
 * Converte a resposta do guard de console (`fail()` local
 * `{error:{code,message}}`, `Cache-Control: no-store`) para o envelope flat
 * `{error, codigo}` com os headers completos do P4.2-08. Preserva status e
 * headers do guard (ex.: `Retry-After`, `Set-Cookie`).
 */
export async function respostaErroGuardP4208(
  response: NextResponse,
  requestId: string,
): Promise<NextResponse> {
  // 503 do guard (ex.: CSRF/console indisponível) sai no vocabulário do
  // contrato P4.2-08, sem detalhe interno.
  if (response.status === 503) return respostaIndisponivelP4208(requestId);
  let codigo = "invalid_request";
  let mensagem = "Requisição inválida.";
  try {
    const corpo = (await response.clone().json()) as unknown;
    if (corpo && typeof corpo === "object" && !Array.isArray(corpo)) {
      const erro = (corpo as Record<string, unknown>).error;
      if (erro && typeof erro === "object" && !Array.isArray(erro)) {
        const obj = erro as Record<string, unknown>;
        if (typeof obj.code === "string" && /^[a-z][a-z0-9_]{1,59}$/.test(obj.code)) codigo = obj.code;
        if (typeof obj.message === "string" && obj.message.length > 0 && obj.message.length <= 400) {
          mensagem = obj.message;
        }
      }
    }
  } catch {
    // corpo não-JSON: cai no erro genérico
  }
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(P4208_HEADERS)) headers.set(k, v);
  headers.set("X-Request-Id", requestId);
  return NextResponse.json({ error: mensagem, codigo }, { status: response.status, headers });
}

export type LeituraCorpoP4208 =
  | { ok: true; corpo: Record<string, unknown> }
  | { ok: false; response: NextResponse };

/**
 * Lê objeto JSON estrito com os mesmos códigos da zona: 415
 * `content_type_invalido`, 413 `payload_muito_grande`, 400 `json_invalido`,
 * 422 `payload_invalido`.
 */
export async function lerObjetoEstritoP4208(
  req: NextRequest,
  requestId: string,
): Promise<LeituraCorpoP4208> {
  const tipo = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (tipo !== "application/json") {
    return {
      ok: false,
      response: erroP4208("content_type_invalido", "Unsupported Media Type.", 415, requestId),
    };
  }
  const leitura = await lerCorpoComTeto(req, P4208_MAX_CORPO_BYTES);
  if (!leitura.ok) {
    if (leitura.motivo === "muito_grande") {
      return {
        ok: false,
        response: erroP4208("payload_muito_grande", "Payload Too Large.", 413, requestId),
      };
    }
    return { ok: false, response: erroP4208("json_invalido", "Bad Request.", 400, requestId) };
  }
  if (leitura.bytes.byteLength === 0) {
    return { ok: false, response: erroP4208("json_invalido", "Bad Request.", 400, requestId) };
  }
  let bruto: unknown;
  try {
    bruto = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(leitura.bytes));
  } catch {
    return { ok: false, response: erroP4208("json_invalido", "Bad Request.", 400, requestId) };
  }
  if (bruto === null || typeof bruto !== "object" || Array.isArray(bruto)) {
    return {
      ok: false,
      response: erroP4208("payload_invalido", "Envie um objeto JSON.", 422, requestId),
    };
  }
  return { ok: true, corpo: bruto as Record<string, unknown> };
}

/**
 * Chaves do corpo de `POST .../links`: só as 4 do contrato. Qualquer chave
 * extra (inclusive tenant/protótipo) → mapa de `erros` para 422
 * `payload_invalido` antes de chamar a zona.
 */
export function chavesInvalidasCorpoLinkP4208(
  corpo: Record<string, unknown>,
): Record<string, string> | null {
  // Mapa sem protótipo: uma chave hostil `__proto__` não vira o protótipo do
  // objeto de erros nem some do `Object.keys` (own property sempre).
  const erros: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const chave of Object.keys(corpo)) {
    if (chave.length === 0 || chave.length > MAX_CHAVE || /[\u0000-\u001f]/.test(chave)) {
      erros["payload"] = "Chave inválida.";
      continue;
    }
    if (!P4208_CHAVES_CORPO_LINK.has(chave)) {
      const segura = /^[A-Za-z0-9_.-]{1,40}$/.test(chave) && chave !== "__proto__" ? chave : "payload";
      erros[segura] = "Chave desconhecida.";
    }
  }
  return Object.keys(erros).length > 0 ? erros : null;
}

/** `Idempotency-Key` opcional: ausente passa; presente fora do formato → 422. */
export function validarIdempotencyKeyOpcionalP4208(
  req: NextRequest,
  requestId: string,
): NextResponse | null {
  const bruto = req.headers.get("idempotency-key");
  if (bruto === null) return null;
  const chave = bruto.trim();
  if (!P4208_IDEM_RE.test(chave)) {
    return erroP4208("payload_invalido", "Idempotency-Key inválido.", 422, requestId);
  }
  return null;
}

export type LeituraQueryP4208 =
  | { ok: true; valor: Record<string, string> }
  | { ok: false; response: NextResponse };

/**
 * Query do console P4.2-08: chaves EXATAS (case-sensitive; `?LIMITE=` não vira
 * default silencioso), sem repetição; valor fora do charset/length → 422
 * `filtro_invalido`. A regra de negócio (faixa de limite, janela ISO, cursor)
 * é da zona, que responde 422 `filtro_invalido`/`janela_invalida`/
 * `cursor_invalido` com o envelope preservado.
 */
export function lerQueryP4208(
  req: NextRequest,
  requestId: string,
  permitidas: readonly string[],
): LeituraQueryP4208 {
  const params = req.nextUrl.searchParams;
  const conjunto = new Set(permitidas);
  const saida: Record<string, string> = {};
  for (const chave of params.keys()) {
    if (!conjunto.has(chave)) {
      return {
        ok: false,
        response: erroP4208("invalid_request", "Requisição inválida.", 400, requestId),
      };
    }
    if (params.getAll(chave).length > 1) {
      return {
        ok: false,
        response: erroP4208("invalid_request", "Requisição inválida.", 400, requestId),
      };
    }
    const valor = params.get(chave) ?? "";
    if (!QUERY_VALOR_RE.test(valor)) {
      return {
        ok: false,
        response: erroP4208("filtro_invalido", "Parâmetros inválidos.", 422, requestId),
      };
    }
    saida[chave] = valor;
  }
  return { ok: true, valor: saida };
}
