/**
 * P4.2-08 — rastreio/portal: serviço servidor-a-servidor do BFF do console
 * (`spiesdan/nexus`) para a zona AGPL (`/v1/expedicao/rastreio/**`, contrato
 * `p4208-v1`).
 *
 * Fronteira:
 *  - o BFF fala com a zona SOMENTE pela credencial da organização decifrada no
 *    servidor (`expedicao_conexoes.credencial`, org/company da sessão de
 *    console) — nunca token pessoal, nunca chave no corpo/query, nunca no
 *    browser;
 *  - a allowlist de caminhos é FECHADA nas 6 rotas de console do contrato
 *    (`live`, `live/:pedido/posicoes`, `pedidos/:pedido/links`, `links`,
 *    `links/:id`, `auditoria`), sem proxy genérico; query só com chaves e
 *    valores validados (`cliente-zona.validarQueryZona`);
 *  - a resposta da zona é revalidada: sucesso só tem `data` (e `meta`
 *    opcional); erro de negócio só tem `error`, `codigo` (e `erros`
 *    opcional, escalares normalizados para texto); 401/403/3xx/5xx/envelope
 *    inesperado viram 503 fail-closed sem detalhe interno;
 *  - nada aqui loga corpo, credencial, query ou resposta. O `company_uuid`
 *    vem SEMPRE da sessão; a zona resolve a company pela credencial da org —
 *    o BFF nunca envia tenant.
 */
import {
  carregarConexaoOrg,
  criarClienteZona,
  origemDaConexao,
  type RespostaZona,
  type TransporteZona,
} from "./cliente-zona";
import {
  P4208ErroZonaError,
  P4208IndisponivelError,
  P4208MuitasRequisicoesError,
} from "./p4-2-08-erros";
import type { SessaoSsoValidada } from "./sessao";

export const P4208_MAX_CORPO_BYTES = 16 * 1024;
export const P4208_PEDIDO_RE = /^[A-Za-z0-9._-]{1,80}$/;
export const P4208_LINK_ID_RE = /^[0-9a-fA-F-]{1,64}$/;
export const P4208_IDEM_RE = /^[A-Za-z0-9._:-]{8,200}$/;
export const P4208_CURSOR_RE = /^[A-Za-z0-9_-]{1,200}$/;

/** Allowlist fechada de caminhos da zona que este serviço pode chamar. */
const CAMINHO_ZONA_RE =
  /^\/v1\/expedicao\/rastreio\/(?:live(?:\/[A-Za-z0-9._-]{1,80}\/posicoes)?|pedidos\/[A-Za-z0-9._-]{1,80}\/links|links(?:\/[0-9a-fA-F-]{1,64})?|auditoria)$/;

const STATUS_ERRO_ZONA = new Set([400, 404, 409, 413, 415, 422, 429]);
const CODIGO_ZONA_RE = /^[a-z][a-z0-9_]{1,59}$/;
const CHAVE_ERRO_RE = /^[^\u0000-\u001f]{1,80}$/;
const MAX_ERROS = 64;
const MAX_MENSAGEM_ERRO = 400;

interface ErroZonaValidado {
  status: number;
  corpo: Record<string, unknown>;
  retryAfterSec: number | null;
}

export interface P4208Resposta {
  status: 200 | 201 | 204;
  data?: unknown;
  meta?: Record<string, unknown>;
}

export interface OpcoesZonaP4208 {
  transporte?: TransporteZona;
  resolverDns?: (host: string) => Promise<string[]>;
}

function objetoPlano(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor);
}

function validarErroZona(resp: RespostaZona): ErroZonaValidado | null {
  const status = resp.status;
  if (!STATUS_ERRO_ZONA.has(status) || !objetoPlano(resp.json)) return null;
  const json = resp.json;
  const chaves = Object.keys(json);
  if (!chaves.every((k) => k === "error" || k === "codigo" || k === "erros")) return null;
  if (
    typeof json.error !== "string" ||
    json.error.length === 0 ||
    json.error.length > MAX_MENSAGEM_ERRO
  ) {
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
      // A zona usa `erros` como map<string, mixed>; escalares viram texto,
      // objeto/lista/null são envelope inesperado (→ 503).
      if (typeof valor !== "string" && typeof valor !== "number" && typeof valor !== "boolean") {
        return null;
      }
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

function validarSucessoZona(resp: RespostaZona): P4208Resposta {
  if (resp.status === 204) {
    if (resp.bytes.byteLength === 0 || resp.json === null) return { status: 204 };
    throw new P4208IndisponivelError();
  }
  if (resp.status !== 200 && resp.status !== 201) throw new P4208IndisponivelError();
  if (!objetoPlano(resp.json)) throw new P4208IndisponivelError();
  const chaves = Object.keys(resp.json);
  if (!chaves.includes("data") || !chaves.every((k) => k === "data" || k === "meta")) {
    throw new P4208IndisponivelError();
  }
  if (resp.json.meta !== undefined && !objetoPlano(resp.json.meta)) {
    throw new P4208IndisponivelError();
  }
  return {
    status: resp.status,
    data: resp.json.data,
    ...(resp.json.meta !== undefined ? { meta: resp.json.meta as Record<string, unknown> } : {}),
  };
}

interface RequisicaoZonaP4208 {
  method: "GET" | "POST" | "DELETE";
  caminho: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}

/**
 * Executa UMA chamada à zona pela conexão da organização da sessão. Qualquer
 * falha de conexão, credencial, transporte ou envelope → 503 fail-closed.
 */
export async function chamarZonaP4208(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  requisicao: RequisicaoZonaP4208,
  opts: OpcoesZonaP4208 = {},
): Promise<P4208Resposta> {
  if (!CAMINHO_ZONA_RE.test(requisicao.caminho)) throw new P4208IndisponivelError();

  let credencial = "";
  let origem = "";
  try {
    const conexao = await carregarConexaoOrg(sessao.organizationId, sessao.companyUuid);
    credencial = (conexao.credencial ?? "").trim();
    if (!credencial) throw new P4208IndisponivelError();
    origem = origemDaConexao(conexao);
  } catch (erro) {
    if (erro instanceof P4208IndisponivelError) throw erro;
    throw new P4208IndisponivelError();
  }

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
      ...(requisicao.query && Object.keys(requisicao.query).length > 0 ? { query: requisicao.query } : {}),
      headers: { authorization: `Bearer ${credencial}` },
      ...(requisicao.body !== undefined ? { body: requisicao.body } : {}),
      timeoutMs: 8000,
      maxBytes: 2 * 1024 * 1024,
    });
  } catch {
    throw new P4208IndisponivelError();
  }

  const erroZona = validarErroZona(resp);
  if (erroZona) {
    if (erroZona.status === 429) {
      throw new P4208MuitasRequisicoesError(erroZona.retryAfterSec ?? 1);
    }
    throw new P4208ErroZonaError(erroZona.status, erroZona.corpo, erroZona.retryAfterSec);
  }
  return validarSucessoZona(resp);
}

const QUERY_PERMITIDA: Record<string, ReadonlySet<string>> = {
  live: new Set(["status", "motorista", "desde", "ate", "limite", "cursor"]),
  posicoes: new Set(["desde", "ate", "limite", "cursor"]),
  links: new Set(["pedido", "status", "limite", "cursor"]),
  auditoria: new Set(["limite", "cursor"]),
};

function validarQuery(query: Record<string, string>, permitidas: ReadonlySet<string>): Record<string, string> {
  const saida: Record<string, string> = {};
  for (const [chave, valor] of Object.entries(query)) {
    if (!permitidas.has(chave) || typeof valor !== "string") throw new P4208IndisponivelError();
    saida[chave] = valor;
  }
  return saida;
}

function validarPedido(pedido: string): string {
  if (typeof pedido !== "string" || !P4208_PEDIDO_RE.test(pedido)) throw new P4208IndisponivelError();
  return pedido;
}

function validarLinkId(id: string): string {
  if (typeof id !== "string" || !P4208_LINK_ID_RE.test(id)) throw new P4208IndisponivelError();
  return id;
}

export async function listarLiveP4208(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  query: Record<string, string> = {},
  opts: OpcoesZonaP4208 = {},
): Promise<P4208Resposta> {
  return chamarZonaP4208(
    sessao,
    {
      method: "GET",
      caminho: "/v1/expedicao/rastreio/live",
      query: validarQuery(query, QUERY_PERMITIDA.live!),
    },
    opts,
  );
}

export async function listarPosicoesP4208(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  pedido: string,
  query: Record<string, string> = {},
  opts: OpcoesZonaP4208 = {},
): Promise<P4208Resposta> {
  return chamarZonaP4208(
    sessao,
    {
      method: "GET",
      caminho: `/v1/expedicao/rastreio/live/${validarPedido(pedido)}/posicoes`,
      query: validarQuery(query, QUERY_PERMITIDA.posicoes!),
    },
    opts,
  );
}

export async function criarLinkRastreioP4208(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  pedido: string,
  corpo: Record<string, unknown>,
  opts: OpcoesZonaP4208 = {},
): Promise<P4208Resposta> {
  return chamarZonaP4208(
    sessao,
    {
      method: "POST",
      caminho: `/v1/expedicao/rastreio/pedidos/${validarPedido(pedido)}/links`,
      body: corpo,
    },
    opts,
  );
}

export async function listarLinksRastreioP4208(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  query: Record<string, string> = {},
  opts: OpcoesZonaP4208 = {},
): Promise<P4208Resposta> {
  return chamarZonaP4208(
    sessao,
    {
      method: "GET",
      caminho: "/v1/expedicao/rastreio/links",
      query: validarQuery(query, QUERY_PERMITIDA.links!),
    },
    opts,
  );
}

export async function revogarLinkRastreioP4208(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  id: string,
  opts: OpcoesZonaP4208 = {},
): Promise<P4208Resposta> {
  return chamarZonaP4208(
    sessao,
    { method: "DELETE", caminho: `/v1/expedicao/rastreio/links/${validarLinkId(id)}` },
    opts,
  );
}

export async function listarAuditoriaRastreioP4208(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  query: Record<string, string> = {},
  opts: OpcoesZonaP4208 = {},
): Promise<P4208Resposta> {
  return chamarZonaP4208(
    sessao,
    {
      method: "GET",
      caminho: "/v1/expedicao/rastreio/auditoria",
      query: validarQuery(query, QUERY_PERMITIDA.auditoria!),
    },
    opts,
  );
}
