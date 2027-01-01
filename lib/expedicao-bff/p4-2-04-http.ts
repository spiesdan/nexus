/**
 * P4.2-04 Turnos/Horas — cola HTTP do BFF (`/api/v1/expedicao/turnos/**`,
 * contrato `p4204-v1`).
 *
 * Toda resposta (sucesso, erro, guard, 429, 503) leva `Cache-Control:
 * no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`,
 * `Referrer-Policy: no-referrer` e `X-Request-Id` opaco. Erros são FLAT
 * `{error, codigo, erros?}` (inclusive os do guard). Query allowlisted
 * case-sensitive sem repetição; corpo JSON estrito (415/413/400/422) com
 * chaves exatas, tenant/protótipo -> 422 antes da zona; GET/DELETE sem corpo
 * (400 `invalid_request`); `Idempotency-Key` obrigatória em mutação (422);
 * 4xx de negócio da zona preservados (429 com `Retry-After` inteiro >= 1,
 * `Idempotency-Replayed` repassado); 401/403/3xx/5xx/envelope estranho da
 * zona -> 503 fixo `{"error":"Turnos indisponível.","codigo":"indisponivel"}`.
 * Nada aqui loga corpo, query, credencial ou resposta.
 */
import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { autenticarConsole } from "./console-auth";
import {
  P4204ErroZonaError,
  P4204IndisponivelError,
  P4204MuitasRequisicoesError,
} from "./p4-2-04-erros";
import {
  consumirLimiteP4204,
  P4204_IDEM_RE,
  P4204_MAX_CORPO_BYTES,
  P4204_QUERY_VALOR_RE,
  type P4204Resposta,
} from "./p4-2-04-turnos";
import type { SessaoSsoValidada } from "./sessao";

export const P4204_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export const P4204_MENSAGEM_INDISPONIVEL = "Turnos indisponível.";

const TENANT_KEYS = new Set([
  "company_uuid",
  "organization_id",
  "tenant",
  "organization",
  "company",
  "empresa",
  "org",
]);
const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface OpcoesErroP4204 {
  erros?: Record<string, string>;
  retryAfterSec?: number;
}

export function erroP4204(
  codigo: string,
  mensagem: string,
  status: number,
  requestId: string,
  opts: OpcoesErroP4204 = {},
): NextResponse {
  const corpo: Record<string, unknown> = { error: mensagem, codigo };
  if (opts.erros && Object.keys(opts.erros).length > 0) corpo.erros = opts.erros;
  const headers: Record<string, string> = { ...P4204_HEADERS, "X-Request-Id": requestId };
  if (opts.retryAfterSec !== undefined) {
    headers["Retry-After"] = String(Math.max(1, Math.trunc(opts.retryAfterSec)));
  }
  return NextResponse.json(corpo, { status, headers });
}

export function respostaIndisponivelP4204(requestId: string): NextResponse {
  return erroP4204("indisponivel", P4204_MENSAGEM_INDISPONIVEL, 503, requestId);
}

export function responderErroP4204(erro: unknown, requestId: string): NextResponse {
  if (erro instanceof P4204ErroZonaError) {
    const headers: Record<string, string> = { ...P4204_HEADERS, "X-Request-Id": requestId };
    if (erro.retryAfterSec !== null) headers["Retry-After"] = String(Math.max(1, erro.retryAfterSec));
    return NextResponse.json(erro.corpo, { status: erro.status, headers });
  }
  if (erro instanceof P4204MuitasRequisicoesError) {
    return erroP4204("muitas_requisicoes", "Muitas requisições.", 429, requestId, {
      retryAfterSec: erro.retryAfterSec,
    });
  }
  return respostaIndisponivelP4204(requestId);
}

export async function responderZonaP4204(
  promessa: Promise<P4204Resposta>,
  requestId: string,
): Promise<NextResponse> {
  try {
    const resposta = await promessa;
    const headers: Record<string, string> = { ...P4204_HEADERS, "X-Request-Id": requestId };
    if (resposta.replayed) headers["Idempotency-Replayed"] = "true";
    if (resposta.status === 204) {
      return new NextResponse(null, { status: 204, headers });
    }
    const payload: Record<string, unknown> = { data: resposta.data ?? null };
    if (resposta.meta !== undefined) payload.meta = resposta.meta;
    return NextResponse.json(payload, { status: resposta.status, headers });
  } catch (erro) {
    return responderErroP4204(erro, requestId);
  }
}

/** Converte o guard (`fail()` local) para envelope flat + headers do contrato. */
export async function respostaErroGuardP4204(
  response: NextResponse,
  requestId: string,
): Promise<NextResponse> {
  if (response.status === 503) return respostaIndisponivelP4204(requestId);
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
    // corpo não-JSON: erro genérico
  }
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(P4204_HEADERS)) headers.set(k, v);
  headers.set("X-Request-Id", requestId);
  headers.delete("X-Powered-By");
  return NextResponse.json({ error: mensagem, codigo }, { status: response.status, headers });
}

export type LeituraQueryP4204 =
  | { ok: true; valor: Record<string, string> }
  | { ok: false; response: NextResponse };

/**
 * Query estrita: só chaves allowlisted (case-sensitive), sem repetição
 * (`?limite=1&limite=2`, `?LIMITE=`, `?timezone=` ou chave de tenant -> 400
 * `invalid_request`). Valor fora do charset/length -> 422 `filtro_invalido`.
 */
export function lerQueryP4204(
  req: NextRequest,
  requestId: string,
  permitidas: readonly string[],
): LeituraQueryP4204 {
  const params = req.nextUrl.searchParams;
  const conjunto = new Set(permitidas);
  const saida: Record<string, string> = {};
  for (const chave of params.keys()) {
    if (!conjunto.has(chave)) {
      return {
        ok: false,
        response: erroP4204("invalid_request", "Requisição inválida.", 400, requestId),
      };
    }
    if (params.getAll(chave).length > 1) {
      return {
        ok: false,
        response: erroP4204("invalid_request", "Requisição inválida.", 400, requestId),
      };
    }
    const valor = params.get(chave) ?? "";
    if (!P4204_QUERY_VALOR_RE.test(valor)) {
      return {
        ok: false,
        response: erroP4204("filtro_invalido", "Parâmetros inválidos.", 422, requestId),
      };
    }
    saida[chave] = valor;
  }
  return { ok: true, valor: saida };
}

function chaveSegura(chave: string): string {
  if (/^[A-Za-z0-9_.-]{1,40}$/.test(chave) && !PROTO_KEYS.has(chave) && !TENANT_KEYS.has(chave)) {
    return chave;
  }
  return "payload";
}

function procurarProibidas(valor: unknown, erros: Record<string, string>): void {
  if (Array.isArray(valor)) {
    for (const item of valor) procurarProibidas(item, erros);
    return;
  }
  if (valor === null || typeof valor !== "object") return;
  for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
    if (PROTO_KEYS.has(k)) {
      erros.payload = "Chave não permitida.";
    } else if (TENANT_KEYS.has(k)) {
      erros[k] = "Campo não permitido.";
    }
    procurarProibidas(v, erros);
  }
}

export type LeituraCorpoP4204 =
  | { ok: true; corpo: Record<string, unknown>; raw: string }
  | { ok: false; response: NextResponse };

/** Corpo JSON estrito com chaves top-level exatas (tenant/protótipo em qualquer nível -> 422). */
export function lerCorpoP4204(
  raw: string,
  contentType: string,
  requestId: string,
  chavesPermitidas: readonly string[],
  vazioPermitido: boolean,
): LeituraCorpoP4204 {
  if (raw === "") {
    if (vazioPermitido) return { ok: true, corpo: {}, raw: "" };
    const tipo = (contentType.split(";")[0] ?? "").trim().toLowerCase();
    if (tipo !== "application/json") {
      return {
        ok: false,
        response: erroP4204("content_type_invalido", "Unsupported Media Type.", 415, requestId),
      };
    }
    return { ok: false, response: erroP4204("json_invalido", "Bad Request.", 400, requestId) };
  }
  const tipo = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  if (tipo !== "application/json") {
    return {
      ok: false,
      response: erroP4204("content_type_invalido", "Unsupported Media Type.", 415, requestId),
    };
  }
  if (Buffer.byteLength(raw, "utf8") > P4204_MAX_CORPO_BYTES) {
    return {
      ok: false,
      response: erroP4204("payload_muito_grande", "Payload Too Large.", 413, requestId),
    };
  }
  let bruto: unknown;
  try {
    bruto = JSON.parse(raw);
  } catch {
    return { ok: false, response: erroP4204("json_invalido", "Bad Request.", 400, requestId) };
  }
  if (bruto === null || typeof bruto !== "object" || Array.isArray(bruto)) {
    return {
      ok: false,
      response: erroP4204("payload_invalido", "Envie um objeto JSON.", 422, requestId),
    };
  }
  const corpo = bruto as Record<string, unknown>;
  const permitidas = new Set(chavesPermitidas);
  const erros: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const chave of Object.keys(corpo)) {
    if (!permitidas.has(chave)) {
      if (TENANT_KEYS.has(chave)) erros[chaveSegura(chave)] = "Campo não permitido.";
      else erros[chaveSegura(chave)] = "Chave desconhecida.";
    }
  }
  procurarProibidas(corpo, erros);
  if (Object.keys(erros).length > 0) {
    return {
      ok: false,
      response: erroP4204("payload_invalido", "Payload inválido.", 422, requestId, { erros }),
    };
  }
  return { ok: true, corpo, raw };
}

export function validarIdempotencyKeyP4204(
  req: NextRequest,
  requestId: string,
): { ok: true; key: string } | { ok: false; response: NextResponse } {
  const bruto = req.headers.get("idempotency-key");
  if (bruto === null || bruto.trim() === "") {
    return {
      ok: false,
      response: erroP4204("idempotency_key_invalida", "Idempotency-Key inválida.", 422, requestId, {
        erros: { idempotency_key: "obrigatoria" },
      }),
    };
  }
  const chave = bruto.trim();
  if (!P4204_IDEM_RE.test(chave)) {
    return {
      ok: false,
      response: erroP4204("idempotency_key_invalida", "Idempotency-Key inválida.", 422, requestId, {
        erros: { idempotency_key: "formato_invalido" },
      }),
    };
  }
  return { ok: true, key: chave };
}

export interface ConfigRotaP4204 {
  escopo: "expedicao:read" | "expedicao:manage";
  /** chaves de query permitidas (default: nenhuma) */
  query?: readonly string[];
  mutacao?: boolean;
  /** chaves top-level do corpo (mutação); [] para ações sem payload */
  chavesCorpo?: readonly string[];
  /** corpo vazio/`{}` aceito (POST de ação) */
  vazioPermitido?: boolean;
  /**
   * DELETE (mutação sem corpo, como GET): corpo vazio segue o fluxo (ainda
   * exige Idempotency-Key e chama a zona); corpo não vazio -> 400
   * invalid_request antes da zona (§4.2), sem 415 por Content-Type ausente.
   */
  semCorpo?: boolean;
  /**
   * C-11: validação de níveis aninhados (chaves exatas/tipos) ANTES da zona.
   * Retorna mapa de erros por campo (vazio = ok); erros -> 422
   * `payload_invalido` com `erros` (sem eco de valores).
   */
  validarCorpo?: (corpo: Record<string, unknown>) => Record<string, string>;
}

const SEMANAL_CHAVES = new Set(["day", "available", "from", "to"]);
const HORA_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * C-11/§4.2: validação estrita do `PUT /disponibilidade/{motorista}`
 * (`semanal`: array de exatamente 7 `WeekdayHours` com chaves exatas
 * `day`,`available`,`from`,`to`; `day` 1..7 uma vez cada; `available`
 * bool|null; `available=true` exige `from`/`to` HH:MM com `from < to`;
 * `false|null` exige `from`/`to` nulos). Chave extra (inclusive `timezone`
 * aninhado), tenant/protótipo ou elemento inválido -> erro por campo.
 */
export function validarSemanalDisponibilidadeP4204(
  corpo: Record<string, unknown>,
): Record<string, string> {
  const erros: Record<string, string> = Object.create(null) as Record<string, string>;
  const semanal = Object.prototype.hasOwnProperty.call(corpo, "semanal") ? corpo.semanal : undefined;
  if (!Array.isArray(semanal)) {
    erros.semanal = "Lista obrigatória.";
    return erros;
  }
  if (semanal.length !== 7) erros.semanal = "Lista deve conter 7 dias.";
  const dias = new Set<number>();
  for (let i = 0; i < semanal.length; i++) {
    const prefixo = `semanal[${i}]`;
    const item = semanal[i];
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      erros[prefixo] = "Objeto inválido.";
      continue;
    }
    const obj = item as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (SEMANAL_CHAVES.has(k)) continue;
      if (PROTO_KEYS.has(k)) erros.payload = "Chave não permitida.";
      else if (TENANT_KEYS.has(k)) erros[`${prefixo}.${chaveSegura(k)}`] = "Campo não permitido.";
      else erros[`${prefixo}.${chaveSegura(k)}`] = "Chave desconhecida.";
    }
    const tem = (k: string) => Object.prototype.hasOwnProperty.call(obj, k);
    for (const k of ["day", "available", "from", "to"]) {
      if (!tem(k)) erros[`${prefixo}.${k}`] = "Campo obrigatório.";
    }
    const day = obj.day;
    if (tem("day")) {
      if (typeof day !== "number" || !Number.isInteger(day) || day < 1 || day > 7) {
        erros[`${prefixo}.day`] = "Valor inválido.";
      } else if (dias.has(day)) {
        erros[`${prefixo}.day`] = "Dia repetido.";
      } else {
        dias.add(day);
      }
    }
    const available = obj.available;
    if (tem("available")) {
      const avOk = available === true || available === false || available === null;
      if (!avOk) erros[`${prefixo}.available`] = "Valor inválido.";
    }
    const from = obj.from;
    const to = obj.to;
    const fromOk = typeof from === "string" && HORA_HHMM_RE.test(from);
    const toOk = typeof to === "string" && HORA_HHMM_RE.test(to);
    if (available === true) {
      if (tem("from") && !fromOk) erros[`${prefixo}.from`] = "Horário inválido.";
      if (tem("to") && !toOk) erros[`${prefixo}.to`] = "Horário inválido.";
      if (tem("from") && tem("to") && fromOk && toOk && (from as string) >= (to as string)) {
        erros[`${prefixo}.to`] = "Deve ser maior que from.";
      }
    } else if (available === false || available === null) {
      if (tem("from") && from !== null) erros[`${prefixo}.from`] = "Deve ser nulo.";
      if (tem("to") && to !== null) erros[`${prefixo}.to`] = "Deve ser nulo.";
    }
  }
  if (semanal.length === 7 && dias.size !== 7 && !erros.semanal) {
    erros.semanal = "Dias devem ser 1..7 uma vez cada.";
  }
  return erros;
}

export interface EntradaRotaP4204 {
  query: Record<string, string>;
  body?: Record<string, unknown>;
  rawBody?: string;
  idem?: string;
}

/**
 * Pipeline da rota BFF: sessão/Origin-CSRF/RBAC (`autenticarConsole` com
 * `permitirQuery`), query estrita, rate BFF (429/503), Idempotency-Key
 * obrigatória em mutação, corpo estrito, chamada à zona e resposta mapeada.
 */
export async function executarRotaP4204(
  req: NextRequest,
  cfg: ConfigRotaP4204,
  chamarZona: (sessao: SessaoSsoValidada, entrada: EntradaRotaP4204) => Promise<P4204Resposta>,
): Promise<NextResponse> {
  const requestId = randomUUID();
  const permitirQuery = cfg.query ?? [];
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: cfg.escopo,
    permitirQuery,
  });
  if (!auth.ok) return respostaErroGuardP4204(auth.response, requestId);

  const query = lerQueryP4204(req, requestId, permitirQuery);
  if (!query.ok) return query.response;

  try {
    await consumirLimiteP4204(auth.sessao, Boolean(cfg.mutacao));
  } catch (erro) {
    return responderErroP4204(erro, requestId);
  }

  // OBS-1 (G5 Segurança): barra cedo corpo declarado acima do teto em mutação
  // com JSON antes de ler o stream (o guard ainda roda antes de tudo).
  if (cfg.mutacao && !cfg.semCorpo) {
    const declarado = Number(req.headers.get("content-length") ?? "");
    if (Number.isFinite(declarado) && declarado > P4204_MAX_CORPO_BYTES) {
      return erroP4204("payload_muito_grande", "Payload Too Large.", 413, requestId);
    }
  }
  const raw = await req.text().catch(() => "");
  if (!cfg.mutacao) {
    if (raw !== "") {
      return erroP4204("invalid_request", "Requisição inválida.", 400, requestId);
    }
    return responderZonaP4204(chamarZona(auth.sessao, { query: query.valor }), requestId);
  }

  if (cfg.semCorpo) {
    if (raw !== "") {
      return erroP4204("invalid_request", "Requisição inválida.", 400, requestId);
    }
    const idemSemCorpo = validarIdempotencyKeyP4204(req, requestId);
    if (!idemSemCorpo.ok) return idemSemCorpo.response;
    return responderZonaP4204(
      chamarZona(auth.sessao, { query: query.valor, body: {}, rawBody: "", idem: idemSemCorpo.key }),
      requestId,
    );
  }
  const idem = validarIdempotencyKeyP4204(req, requestId);
  if (!idem.ok) return idem.response;
  const corpo = lerCorpoP4204(
    raw,
    req.headers.get("content-type") ?? "",
    requestId,
    cfg.chavesCorpo ?? [],
    Boolean(cfg.vazioPermitido),
  );
  if (!corpo.ok) return corpo.response;
  if (cfg.validarCorpo) {
    const errosAninhados = cfg.validarCorpo(corpo.corpo);
    if (Object.keys(errosAninhados).length > 0) {
      return erroP4204("payload_invalido", "Payload inválido.", 422, requestId, {
        erros: errosAninhados,
      });
    }
  }

  return responderZonaP4204(
    chamarZona(auth.sessao, {
      query: query.valor,
      body: corpo.corpo,
      rawBody: corpo.raw,
      idem: idem.key,
    }),
    requestId,
  );
}
