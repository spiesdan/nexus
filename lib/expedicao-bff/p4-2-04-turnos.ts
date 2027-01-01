/**
 * P4.2-04 Turnos/Horas — serviço servidor-a-servidor do BFF do console
 * (`spiesdan/nexus`) para a zona AGPL (`/v1/expedicao/turnos/**`, contrato
 * `p4204-v1`).
 *
 * Fronteira:
 *  - credencial da ORG decifrada no servidor (`expedicao_conexoes`, org/company
 *    da sessão); nunca no browser/body/query; origem da zona só de env;
 *  - HMAC interno `X-Expedicao-P4204` + `X-Expedicao-P4204-Ator usuario:<uuid>`
 *    (uuid minúsculo da sessão de console) em TODA chamada (inclusive GET e
 *    DELETE); canonical `METODO\n<target>\n<sha256(corpo)>\n<t>\n<n>\n<ator>`,
 *    query allowlisted em ordem ASCII com `encodeURIComponent`, corpo assinado
 *    = corpo exato transmitido (`bodyBruto`); segredo >= 32 com domínio
 *    `expedicao:p4204:hmac:v1:`; fallback unsigned SÓ com variável AUSENTE;
 *    variável presente inválida/curta -> 503 sem chamar a zona; `_PREVIOUS`
 *    aceito somente para configurar a verificação na zona (o BFF assina com o
 *    atual);
 *  - `Idempotency-Key` obrigatória em mutação (formato validado no BFF) e
 *    encaminhada à zona (replay resolvido na zona; `Idempotency-Replayed`
 *    repassado);
 *  - rate no BFF (C-13): HMAC-SHA256 de sessão/org com segredo de rate
 *    derivado por domínio (`expedicao:p4204:rate:v1:`); 240/600 leitura,
 *    60/120 escrita; 429 `muitas_requisicoes` + Retry-After >= 1; store
 *    indisponível -> 503 fail-closed;
 *  - resposta da zona revalidada: sucesso `{data, meta?}`/204; erro de negócio
 *    `{error, codigo, erros?}`; 401/403/3xx/5xx/envelope estranho -> 503 fixo
 *    sem detalhe; nunca fallback local; nada aqui loga corpo/query/segredo.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";

import { checkRateLimit, rateLimitBackend } from "@/lib/ai/dispatcher/rate-limit";

import {
  carregarConexaoOrg,
  criarClienteZona,
  origemDaConexao,
  type RespostaZona,
  type TransporteZona,
} from "./cliente-zona";
import {
  P4204ErroZonaError,
  P4204IndisponivelError,
  P4204MuitasRequisicoesError,
} from "./p4-2-04-erros";
import type { SessaoSsoValidada } from "./sessao";

export const P4204_MAX_CORPO_BYTES = 16 * 1024;
export const P4204_IDEM_RE = /^[A-Za-z0-9._:-]{8,200}$/;
export const P4204_UUID_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
export const P4204_QUERY_VALOR_RE = /^[A-Za-z0-9._:+,~-]{1,120}$/;

export const P4204_DOM_HMAC = "expedicao:p4204:hmac:v1:";
export const P4204_DOM_RATE = "expedicao:p4204:rate:v1:";

export const P4204_HEADER = "X-Expedicao-P4204";
export const P4204_HEADER_ATOR = "X-Expedicao-P4204-Ator";

const ATOR_RE =
  /^usuario:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Allowlist FECHADA dos 24 caminhos de zona que este serviço pode chamar. */
const CAMINHO_ZONA_RE =
  /^\/v1\/expedicao\/turnos(?:\/(?:auditoria|horas|intervalos(?:\/[0-9a-fA-F-]{36})?|jornadas(?:\/[0-9a-fA-F-]{36})?|disponibilidade(?:\/[0-9a-fA-F-]{36}(?:\/(?:aprovar|recusar))?)?|ausencias(?:\/[0-9a-fA-F-]{36}(?:\/(?:aprovar|recusar))?)?|[0-9a-fA-F-]{36}(?:\/(?:publicar|cancelar))?))?$/;

const STATUS_ERRO_ZONA = new Set([400, 404, 409, 413, 415, 422, 429]);
const CODIGO_ZONA_RE = /^[a-z][a-z0-9_]{1,59}$/;
const CHAVE_ERRO_RE = /^[^\u0000-\u001f]{1,80}$/;
const MAX_ERROS = 64;
const MAX_MENSAGEM_ERRO = 400;

export interface P4204Resposta {
  status: 200 | 201 | 204;
  data?: unknown;
  meta?: Record<string, unknown>;
  replayed?: boolean;
}

export interface OpcoesZonaP4204 {
  transporte?: TransporteZona;
  resolverDns?: (host: string) => Promise<string[]>;
}

function objetoPlano(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor);
}

function validoSegredo(s: string): boolean {
  return s.length >= 32 && s.length <= 4096 && /^[\x21-\x7e]+$/.test(s);
}

/**
 * Segredo de HMAC do BFF. Retorna null quando AMBAS as variáveis estão
 * ausentes (fallback unsigned permitido); se qualquer uma estiver presente e
 * inválida (curta/formato) ou se só `_PREVIOUS` estiver preenchido -> 503.
 */
export function segredoHmacP4204(): string | null {
  const atual = process.env.EXPEDICAO_P4204_BFF_SECRET ?? "";
  const prev = process.env.EXPEDICAO_P4204_BFF_SECRET_PREVIOUS ?? "";
  if (atual === "" && prev === "") return null;
  if (!validoSegredo(atual)) throw new P4204IndisponivelError();
  if (prev !== "" && !validoSegredo(prev)) throw new P4204IndisponivelError();
  return atual;
}

/** Segredo cru de rate: dedicado >= 32; fallback só se AUSENTE para BFF_SECRET >= 32. */
export function segredoRateCruP4204(): string {
  const rate = process.env.EXPEDICAO_P4204_RATE_SECRET ?? "";
  if (rate !== "") {
    if (!validoSegredo(rate)) throw new P4204IndisponivelError();
    return rate;
  }
  const bff = process.env.EXPEDICAO_P4204_BFF_SECRET ?? "";
  if (bff !== "" && validoSegredo(bff)) return bff;
  throw new P4204IndisponivelError();
}

function derivarChave(dom: string, segredo: string): Buffer {
  return createHmac("sha256", segredo).update(dom, "utf8").digest();
}

export function canonicalP4204(
  metodo: string,
  target: string,
  corpo: string,
  t: number,
  nonce: string,
  atorToken: string,
): string {
  return [
    metodo.toUpperCase(),
    target,
    createHash("sha256").update(corpo, "utf8").digest("hex"),
    String(t),
    nonce,
    atorToken,
  ].join("\n");
}

export function assinarP4204(
  chaveBin: Buffer,
  metodo: string,
  target: string,
  corpo: string,
  t: number,
  nonce: string,
  atorToken: string,
): string {
  return createHmac("sha256", chaveBin)
    .update(canonicalP4204(metodo, target, corpo, t, nonce, atorToken), "utf8")
    .digest("hex");
}

/** Query canônica: chaves allowlisted em ordem ASCII + `encodeURIComponent`. */
export function queryCanonicaP4204(query: Record<string, string> | undefined): {
  queryOrdenada: Record<string, string>;
  qs: string;
} {
  if (!query) return { queryOrdenada: {}, qs: "" };
  const chaves = Object.keys(query).sort();
  const queryOrdenada: Record<string, string> = {};
  const pares: string[] = [];
  for (const k of chaves) {
    const v = query[k]!;
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(k) || !P4204_QUERY_VALOR_RE.test(v)) {
      throw new P4204IndisponivelError();
    }
    queryOrdenada[k] = v;
    pares.push(`${k}=${encodeURIComponent(v)}`);
  }
  return { queryOrdenada, qs: pares.length > 0 ? `?${pares.join("&")}` : "" };
}

function atorTokenP4204(sessao: Pick<SessaoSsoValidada, "userId">): string {
  const token = `usuario:${String(sessao.userId).toLowerCase()}`;
  if (!ATOR_RE.test(token)) throw new P4204IndisponivelError();
  return token;
}

/** Gera headers HMAC+ator para um request-target exato (exportado p/ teste). */
export function gerarHeadersP4204(
  sessao: Pick<SessaoSsoValidada, "userId">,
  metodo: string,
  target: string,
  corpo: string,
  opts: { segredo?: string | null; agora?: number; nonce?: string } = {},
): Record<string, string> {
  const segredo = opts.segredo === undefined ? segredoHmacP4204() : opts.segredo;
  if (segredo === null || segredo === "") return {};
  const chave = derivarChave(P4204_DOM_HMAC, segredo);
  const ator = atorTokenP4204(sessao);
  const t = opts.agora ?? Math.floor(Date.now() / 1000);
  const nonce = opts.nonce ?? randomBytes(16).toString("base64url");
  const v1 = assinarP4204(chave, metodo, target, corpo, t, nonce, ator);
  return {
    [P4204_HEADER.toLowerCase()]: `t=${t},n=${nonce},v1=${v1}`,
    [P4204_HEADER_ATOR.toLowerCase()]: ator,
  };
}

function segundosAteVirarJanela(janelaSec: number): number {
  return Math.max(1, janelaSec - (Math.floor(Date.now() / 1000) % janelaSec));
}

/**
 * Rate no BFF (C-13): buckets HMAC de sessão e organização, namespaces
 * `exp:bff:p4204:{r|w}`; limites 240/600 leitura e 60/120 escrita; 429 com
 * Retry-After >= 1; store indisponível -> 503 fail-closed.
 */
export async function consumirLimiteP4204(
  sessao: Pick<SessaoSsoValidada, "userId" | "companyUuid">,
  escrita: boolean,
): Promise<void> {
  let hSessao = "";
  let hOrg = "";
  try {
    const chave = derivarChave(P4204_DOM_RATE, segredoRateCruP4204());
    hSessao = createHmac("sha256", chave)
      .update(`sessao:${String(sessao.userId).toLowerCase()}`, "utf8")
      .digest("hex")
      .slice(0, 32);
    hOrg = createHmac("sha256", chave)
      .update(`org:${String(sessao.companyUuid).toLowerCase()}`, "utf8")
      .digest("hex")
      .slice(0, 32);
  } catch {
    throw new P4204IndisponivelError();
  }
  const prefixo = escrita ? "exp:bff:p4204:w" : "exp:bff:p4204:r";
  const baldes: Array<[string, number]> = escrita
    ? [
        [`${prefixo}:${hSessao}`, 60],
        [`${prefixo}:org:${hOrg}`, 120],
      ]
    : [
        [`${prefixo}:${hSessao}`, 240],
        [`${prefixo}:org:${hOrg}`, 600],
      ];
  try {
    for (const [bucket, limite] of baldes) {
      const r = await checkRateLimit(bucket, limite, 60);
      if (!r.allowed) throw new P4204MuitasRequisicoesError(segundosAteVirarJanela(60));
    }
    if (process.env.NODE_ENV === "production" && rateLimitBackend().backend === "memoria") {
      throw new P4204IndisponivelError();
    }
  } catch (e) {
    if (e instanceof P4204MuitasRequisicoesError || e instanceof P4204IndisponivelError) throw e;
    throw new P4204IndisponivelError();
  }
}

function validarErroZona(resp: RespostaZona): {
  status: number;
  corpo: Record<string, unknown>;
  retryAfterSec: number | null;
} | null {
  const status = resp.status;
  if (!STATUS_ERRO_ZONA.has(status) || !objetoPlano(resp.json)) return null;
  const json = resp.json;
  const chaves = Object.keys(json);
  if (!chaves.every((k) => k === "error" || k === "codigo" || k === "erros")) return null;
  if (typeof json.error !== "string" || json.error.length === 0 || json.error.length > MAX_MENSAGEM_ERRO) {
    return null;
  }
  if (typeof json.codigo !== "string" || !CODIGO_ZONA_RE.test(json.codigo)) return null;
  const corpo: Record<string, unknown> = { error: json.error, codigo: json.codigo };
  if (json.erros !== undefined) {
    if (!objetoPlano(json.erros)) return null;
    const entradas = Object.entries(json.erros);
    if (entradas.length > MAX_ERROS) return null;
    const erros: Record<string, string> = {};
    for (const [chave, valor] of entradas) {
      if (!CHAVE_ERRO_RE.test(chave)) return null;
      if (typeof valor !== "string" && typeof valor !== "number" && typeof valor !== "boolean") return null;
      const texto = String(valor);
      if (texto.length === 0 || texto.length > MAX_MENSAGEM_ERRO) return null;
      erros[chave] = texto;
    }
    if (entradas.length > 0) corpo.erros = erros;
  }
  let retryAfterSec: number | null = null;
  if (status === 429) {
    const bruto = resp.headers["retry-after"];
    const n = typeof bruto === "string" && /^\d{1,6}$/.test(bruto.trim()) ? Number(bruto.trim()) : 1;
    retryAfterSec = Number.isFinite(n) && n >= 1 ? n : 1;
  }
  return { status, corpo, retryAfterSec };
}

function validarSucessoZona(resp: RespostaZona): P4204Resposta {
  const replayed = resp.headers["idempotency-replayed"] === "true";
  if (resp.status === 204) {
    if (resp.bytes.byteLength === 0 || resp.json === null) return { status: 204, ...(replayed ? { replayed } : {}) };
    throw new P4204IndisponivelError();
  }
  if (resp.status !== 200 && resp.status !== 201) throw new P4204IndisponivelError();
  if (!objetoPlano(resp.json)) throw new P4204IndisponivelError();
  const chaves = Object.keys(resp.json);
  if (!chaves.includes("data") || !chaves.every((k) => k === "data" || k === "meta")) {
    throw new P4204IndisponivelError();
  }
  if (resp.json.meta !== undefined && !objetoPlano(resp.json.meta)) throw new P4204IndisponivelError();
  return {
    status: resp.status,
    data: resp.json.data,
    ...(resp.json.meta !== undefined ? { meta: resp.json.meta as Record<string, unknown> } : {}),
    ...(replayed ? { replayed } : {}),
  };
}

interface RequisicaoZonaP4204 {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  caminho: string;
  query?: Record<string, string>;
  bodyBruto?: string;
  idem?: string;
}

/**
 * Executa UMA chamada à zona pela conexão da org da sessão. Qualquer falha de
 * conexão/credencial/transporte/envelope -> 503 fail-closed.
 */
export async function chamarZonaP4204(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid" | "userId">,
  requisicao: RequisicaoZonaP4204,
  opts: OpcoesZonaP4204 = {},
): Promise<P4204Resposta> {
  if (!CAMINHO_ZONA_RE.test(requisicao.caminho)) throw new P4204IndisponivelError();
  const { queryOrdenada, qs } = queryCanonicaP4204(requisicao.query);
  const corpo = requisicao.bodyBruto ?? "";
  const target = requisicao.caminho + qs;
  // Segredo inválido/curto presente -> 503 sem chamar a zona (C-04).
  const corpoHmac = gerarHeadersP4204(sessao, requisicao.method, target, corpo);

  let credencial = "";
  let origem = "";
  try {
    const conexao = await carregarConexaoOrg(sessao.organizationId, sessao.companyUuid);
    credencial = (conexao.credencial ?? "").trim();
    if (!credencial) throw new P4204IndisponivelError();
    origem = origemDaConexao(conexao);
  } catch (erro) {
    if (erro instanceof P4204IndisponivelError) throw erro;
    throw new P4204IndisponivelError();
  }

  const headers: Record<string, string> = {
    authorization: `Bearer ${credencial}`,
    ...corpoHmac,
  };
  if (requisicao.idem !== undefined) headers["idempotency-key"] = requisicao.idem;

  let resp: RespostaZona;
  try {
    const cliente = await criarClienteZona({
      origem,
      transporte: opts.transporte,
      resolverDns: opts.resolverDns,
    });
    resp = await cliente.requisitar({
      method: requisicao.method,
      caminho: requisicao.caminho,
      ...(Object.keys(queryOrdenada).length > 0 ? { query: queryOrdenada } : {}),
      headers,
      ...(requisicao.bodyBruto !== undefined ? { bodyBruto: requisicao.bodyBruto } : {}),
      timeoutMs: 8000,
      maxBytes: 2 * 1024 * 1024,
    });
  } catch {
    throw new P4204IndisponivelError();
  }

  const erroZona = validarErroZona(resp);
  if (erroZona) {
    if (erroZona.status === 429) throw new P4204MuitasRequisicoesError(erroZona.retryAfterSec ?? 1);
    throw new P4204ErroZonaError(erroZona.status, erroZona.corpo, erroZona.retryAfterSec);
  }
  return validarSucessoZona(resp);
}

function idValido(id: string): string {
  if (typeof id !== "string" || !P4204_UUID_RE.test(id)) {
    // L/ C-11: id malformado no path -> 404 uniforme sem chamar a zona/banco.
    throw new P4204ErroZonaError(404, { error: "Não encontrado.", codigo: "nao_encontrado" }, null);
  }
  return id;
}

function exigirIdem(idem: string | undefined): string {
  if (typeof idem !== "string" || !P4204_IDEM_RE.test(idem)) throw new P4204IndisponivelError();
  return idem;
}

function corpoBruto(body: Record<string, unknown> | undefined): string | undefined {
  if (body === undefined) return undefined;
  return JSON.stringify(body);
}

type S = Pick<SessaoSsoValidada, "organizationId" | "companyUuid" | "userId">;

// ---- leituras ----
export async function listarTurnosP4204(s: S, query: Record<string, string>, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "GET", caminho: "/v1/expedicao/turnos", query }, opts);
}
export async function obterTurnoP4204(s: S, id: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "GET", caminho: `/v1/expedicao/turnos/${idValido(id)}` }, opts);
}
export async function auditoriaP4204(s: S, query: Record<string, string>, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "GET", caminho: "/v1/expedicao/turnos/auditoria", query }, opts);
}
export async function horasP4204(s: S, query: Record<string, string>, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "GET", caminho: "/v1/expedicao/turnos/horas", query }, opts);
}
export async function listarIntervalosP4204(s: S, query: Record<string, string>, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "GET", caminho: "/v1/expedicao/turnos/intervalos", query }, opts);
}
export async function listarJornadasP4204(s: S, query: Record<string, string>, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "GET", caminho: "/v1/expedicao/turnos/jornadas", query }, opts);
}
export async function listarDisponibilidadeP4204(s: S, query: Record<string, string>, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "GET", caminho: "/v1/expedicao/turnos/disponibilidade", query }, opts);
}
export async function listarAusenciasP4204(s: S, query: Record<string, string>, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "GET", caminho: "/v1/expedicao/turnos/ausencias", query }, opts);
}

// ---- turnos (mutações) ----
export async function criarTurnoP4204(s: S, body: Record<string, unknown>, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: "/v1/expedicao/turnos", bodyBruto: corpoBruto(body)!, idem: exigirIdem(idem) }, opts);
}
export async function editarTurnoP4204(s: S, id: string, body: Record<string, unknown>, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "PATCH", caminho: `/v1/expedicao/turnos/${idValido(id)}`, bodyBruto: corpoBruto(body)!, idem: exigirIdem(idem) }, opts);
}
export async function publicarTurnoP4204(s: S, id: string, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: `/v1/expedicao/turnos/${idValido(id)}/publicar`, bodyBruto: "{}", idem: exigirIdem(idem) }, opts);
}
export async function cancelarTurnoP4204(s: S, id: string, body: Record<string, unknown> | undefined, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: `/v1/expedicao/turnos/${idValido(id)}/cancelar`, bodyBruto: body !== undefined ? corpoBruto(body)! : "{}", idem: exigirIdem(idem) }, opts);
}

// ---- intervalos / jornadas ----
export async function criarIntervaloP4204(s: S, body: Record<string, unknown>, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: "/v1/expedicao/turnos/intervalos", bodyBruto: corpoBruto(body)!, idem: exigirIdem(idem) }, opts);
}
export async function editarIntervaloP4204(s: S, id: string, body: Record<string, unknown>, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "PATCH", caminho: `/v1/expedicao/turnos/intervalos/${idValido(id)}`, bodyBruto: corpoBruto(body)!, idem: exigirIdem(idem) }, opts);
}
export async function cancelarIntervaloP4204(s: S, id: string, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "DELETE", caminho: `/v1/expedicao/turnos/intervalos/${idValido(id)}`, idem: exigirIdem(idem) }, opts);
}
export async function criarJornadaP4204(s: S, body: Record<string, unknown>, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: "/v1/expedicao/turnos/jornadas", bodyBruto: corpoBruto(body)!, idem: exigirIdem(idem) }, opts);
}
export async function editarJornadaP4204(s: S, id: string, body: Record<string, unknown>, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "PATCH", caminho: `/v1/expedicao/turnos/jornadas/${idValido(id)}`, bodyBruto: corpoBruto(body)!, idem: exigirIdem(idem) }, opts);
}

// ---- disponibilidade ----
export async function putDisponibilidadeP4204(s: S, motorista: string, body: Record<string, unknown>, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "PUT", caminho: `/v1/expedicao/turnos/disponibilidade/${idValido(motorista)}`, bodyBruto: corpoBruto(body)!, idem: exigirIdem(idem) }, opts);
}
export async function aprovarDisponibilidadeP4204(s: S, motorista: string, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: `/v1/expedicao/turnos/disponibilidade/${idValido(motorista)}/aprovar`, bodyBruto: "{}", idem: exigirIdem(idem) }, opts);
}
export async function recusarDisponibilidadeP4204(s: S, motorista: string, body: Record<string, unknown> | undefined, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: `/v1/expedicao/turnos/disponibilidade/${idValido(motorista)}/recusar`, bodyBruto: body !== undefined ? corpoBruto(body)! : "{}", idem: exigirIdem(idem) }, opts);
}

// ---- ausências ----
export async function criarAusenciaP4204(s: S, body: Record<string, unknown>, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: "/v1/expedicao/turnos/ausencias", bodyBruto: corpoBruto(body)!, idem: exigirIdem(idem) }, opts);
}
export async function aprovarAusenciaP4204(s: S, id: string, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: `/v1/expedicao/turnos/ausencias/${idValido(id)}/aprovar`, bodyBruto: "{}", idem: exigirIdem(idem) }, opts);
}
export async function recusarAusenciaP4204(s: S, id: string, body: Record<string, unknown> | undefined, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "POST", caminho: `/v1/expedicao/turnos/ausencias/${idValido(id)}/recusar`, bodyBruto: body !== undefined ? corpoBruto(body)! : "{}", idem: exigirIdem(idem) }, opts);
}
export async function cancelarAusenciaP4204(s: S, id: string, idem: string, opts: OpcoesZonaP4204 = {}): Promise<P4204Resposta> {
  return chamarZonaP4204(s, { method: "DELETE", caminho: `/v1/expedicao/turnos/ausencias/${idValido(id)}`, idem: exigirIdem(idem) }, opts);
}
