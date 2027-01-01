/**
 * P4.2-09 — Settings/flags por organização e relatórios sob demanda: serviço
 * servidor-a-servidor do BFF do console para a zona AGPL (`/v1/expedicao/**`,
 * backend `8002fbe8`, contrato `p4209-v1`).
 *
 * Fronteira:
 *  - o BFF fala com a zona SOMENTE pela credencial da organização decifrada no
 *    servidor (`expedicao_conexoes.credencial`, org da sessão de console) —
 *    nunca token pessoal, nunca chave no corpo/query, nunca no browser;
 *  - a allowlist de caminhos é FECHADA nas 9 rotas do contrato (`settings*`,
 *    `flags*`, `relatorios/*`), sem proxy genérico; query string só com chaves
 *    e valores validados (`cliente-zona.validarQueryZona`);
 *  - a resposta da zona é revalidada antes de sair: sucesso só tem `data`
 *    (e `meta` opcional); erro só tem `error`, `codigo` (e `erros` opcional) —
 *    qualquer fuga de envelope, 3xx, 401/403, 5xx ou JSON inválido vira 503
 *    fail-closed sem detalhe interno;
 *  - nada aqui loga corpo, credencial, header ou resposta. O `company_uuid`
 *    vem SEMPRE da sessão (`SessaoSsoValidada`); a zona resolve a company pela
 *    credencial da organização — o BFF nunca envia tenant.
 */
import {
  carregarConexaoOrg,
  criarClienteZona,
  origemDaConexao,
  type RespostaZona,
  type TransporteZona,
} from "./cliente-zona";
import type { SessaoSsoValidada } from "./sessao";

export const P4209_VERSAO_CONTRATO = "p4209-v1";
export const P4209_MAX_CORPO_BYTES = 16 * 1024;
export const P4209_AUDITORIA_LIMITE_MIN = 1;
export const P4209_AUDITORIA_LIMITE_MAX = 200;
export const P4209_AUDITORIA_LIMITE_PADRAO = 50;

export const P4209_CATEGORIA_RE = /^[a-z_]{1,40}$/;
export const P4209_FLAG_RE = /^[a-z0-9_]{1,60}$/;
export const P4209_DATA_RE = /^\d{4}-\d{2}-\d{2}$/;

export const P4209_RELATORIOS = ["resumo", "tentativas-entrega", "widgets-home"] as const;
export type RelatorioP4209 = (typeof P4209_RELATORIOS)[number];

/** Allowlist fechada de caminhos da zona que este serviço pode chamar. */
const CAMINHO_ZONA_RE =
  /^\/v1\/expedicao\/(?:settings(?:\/auditoria|\/[a-z_]{1,40})?|flags(?:\/[a-z0-9_]{1,60})?|relatorios\/(?:resumo|tentativas-entrega|widgets-home))$/;

const STATUS_ERRO_ZONA = new Set([400, 404, 409, 413, 415, 422, 429]);
const CODIGO_ZONA_RE = /^[a-z][a-z0-9_]{1,59}$/;
const CHAVE_ERRO_RE = /^[^\u0000-\u001f]{1,80}$/;
const MAX_ERROS = 64;
const MAX_MENSAGEM_ERRO = 400;

export class P4209IndisponivelError extends Error {
  constructor(message = "Serviço da Expedição indisponível.") {
    super(message);
    this.name = "P4209IndisponivelError";
  }
}

/** Erro 4xx de negócio devolvido pela zona (envelope preservado). */
export class P4209ErroZonaError extends Error {
  readonly status: number;
  readonly corpo: Record<string, unknown>;

  constructor(status: number, corpo: Record<string, unknown>) {
    const mensagem = typeof corpo.error === "string" ? corpo.error : "Requisição inválida.";
    super(mensagem);
    this.name = "P4209ErroZonaError";
    this.status = status;
    this.corpo = corpo;
  }
}

export interface P4209Resposta {
  data: unknown;
  meta?: Record<string, unknown>;
}

export interface OpcoesZonaP4209 {
  transporte?: TransporteZona;
  resolverDns?: (host: string) => Promise<string[]>;
}

function objetoPlano(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor);
}

function validarErroZona(status: number, json: unknown): P4209ErroZonaError | null {
  if (!STATUS_ERRO_ZONA.has(status) || !objetoPlano(json)) return null;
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
      // A zona usa `erros` como map<string, mixed>: `periodo_muito_longo` traz
      // `{ periodo: <int> }` (ex.: 365). Escalares viram texto; objeto/lista/
      // null continuam recusados (envelope inesperado → 503).
      if (typeof valor !== "string" && typeof valor !== "number" && typeof valor !== "boolean") {
        return null;
      }
      const texto = String(valor);
      if (texto.length === 0 || texto.length > MAX_MENSAGEM_ERRO) return null;
      erros[chave] = texto;
    }
    if (entradas.length > 0) corpo.erros = erros;
  }
  return new P4209ErroZonaError(status, corpo);
}

function validarSucessoZona(json: unknown): P4209Resposta {
  if (!objetoPlano(json)) throw new P4209IndisponivelError();
  const chaves = Object.keys(json);
  if (!chaves.includes("data") || !chaves.every((k) => k === "data" || k === "meta")) {
    throw new P4209IndisponivelError();
  }
  if (json.meta !== undefined && !objetoPlano(json.meta)) throw new P4209IndisponivelError();
  return json.meta !== undefined
    ? { data: json.data, meta: json.meta as Record<string, unknown> }
    : { data: json.data };
}

interface RequisicaoZonaP4209 {
  method: "GET" | "PUT";
  caminho: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}

/**
 * Executa UMA chamada à zona pela conexão da organização da sessão. Qualquer
 * falha de conexão, credencial, transporte ou envelope → 503 fail-closed.
 */
export async function chamarZonaP4209(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  requisicao: RequisicaoZonaP4209,
  opts: OpcoesZonaP4209 = {},
): Promise<P4209Resposta> {
  if (!CAMINHO_ZONA_RE.test(requisicao.caminho)) throw new P4209IndisponivelError();

  let credencial = "";
  let origem = "";
  try {
    const conexao = await carregarConexaoOrg(sessao.organizationId, sessao.companyUuid);
    credencial = (conexao.credencial ?? "").trim();
    if (!credencial) throw new P4209IndisponivelError();
    origem = origemDaConexao(conexao);
  } catch (erro) {
    if (erro instanceof P4209IndisponivelError) throw erro;
    throw new P4209IndisponivelError();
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
      ...(requisicao.query ? { query: requisicao.query } : {}),
      headers: { authorization: `Bearer ${credencial}` },
      ...(requisicao.body !== undefined ? { body: requisicao.body } : {}),
      timeoutMs: 8000,
      maxBytes: 2 * 1024 * 1024,
    });
  } catch {
    throw new P4209IndisponivelError();
  }

  if (resp.status === 200) return validarSucessoZona(resp.json);
  const erroZona = validarErroZona(resp.status, resp.json);
  if (erroZona) throw erroZona;
  // 3xx/401/403/5xx/envelope inesperado: nunca repassa detalhe da zona.
  throw new P4209IndisponivelError();
}

function validarCategoria(categoria: string): string {
  if (!P4209_CATEGORIA_RE.test(categoria)) throw new P4209IndisponivelError();
  return categoria;
}

function validarFlag(flag: string): string {
  if (!P4209_FLAG_RE.test(flag)) throw new P4209IndisponivelError();
  return flag;
}

export function listarSettingsP4209(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  opts: OpcoesZonaP4209 = {},
): Promise<P4209Resposta> {
  return chamarZonaP4209(sessao, { method: "GET", caminho: "/v1/expedicao/settings" }, opts);
}

export function obterCategoriaSettingsP4209(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  categoria: string,
  opts: OpcoesZonaP4209 = {},
): Promise<P4209Resposta> {
  return chamarZonaP4209(
    sessao,
    { method: "GET", caminho: `/v1/expedicao/settings/${validarCategoria(categoria)}` },
    opts,
  );
}

export function atualizarCategoriaSettingsP4209(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  categoria: string,
  valores: Record<string, unknown>,
  opts: OpcoesZonaP4209 = {},
): Promise<P4209Resposta> {
  return chamarZonaP4209(
    sessao,
    {
      method: "PUT",
      caminho: `/v1/expedicao/settings/${validarCategoria(categoria)}`,
      body: valores,
    },
    opts,
  );
}

export function listarAuditoriaSettingsP4209(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  limite: number | null,
  opts: OpcoesZonaP4209 = {},
): Promise<P4209Resposta> {
  const l = limite === null ? null : Math.trunc(limite);
  if (l !== null && (!Number.isFinite(l) || l < P4209_AUDITORIA_LIMITE_MIN || l > P4209_AUDITORIA_LIMITE_MAX)) {
    throw new P4209IndisponivelError();
  }
  return chamarZonaP4209(
    sessao,
    {
      method: "GET",
      caminho: "/v1/expedicao/settings/auditoria",
      ...(l !== null ? { query: { limite: String(l) } } : {}),
    },
    opts,
  );
}

export function listarFlagsP4209(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  opts: OpcoesZonaP4209 = {},
): Promise<P4209Resposta> {
  return chamarZonaP4209(sessao, { method: "GET", caminho: "/v1/expedicao/flags" }, opts);
}

export function atualizarFlagP4209(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  flag: string,
  habilitada: boolean,
  opts: OpcoesZonaP4209 = {},
): Promise<P4209Resposta> {
  if (typeof habilitada !== "boolean") throw new P4209IndisponivelError();
  return chamarZonaP4209(
    sessao,
    {
      method: "PUT",
      caminho: `/v1/expedicao/flags/${validarFlag(flag)}`,
      body: { habilitada },
    },
    opts,
  );
}

export function gerarRelatorioP4209(
  sessao: Pick<SessaoSsoValidada, "organizationId" | "companyUuid">,
  tipo: RelatorioP4209,
  periodo: { de?: string; ate?: string } = {},
  opts: OpcoesZonaP4209 = {},
): Promise<P4209Resposta> {
  if (!(P4209_RELATORIOS as readonly string[]).includes(tipo)) throw new P4209IndisponivelError();
  const query: Record<string, string> = {};
  if (periodo.de !== undefined) {
    if (!P4209_DATA_RE.test(periodo.de)) throw new P4209IndisponivelError();
    query.de = periodo.de;
  }
  if (periodo.ate !== undefined) {
    if (!P4209_DATA_RE.test(periodo.ate)) throw new P4209IndisponivelError();
    query.ate = periodo.ate;
  }
  return chamarZonaP4209(
    sessao,
    {
      method: "GET",
      caminho: `/v1/expedicao/relatorios/${tipo}`,
      ...(Object.keys(query).length > 0 ? { query } : {}),
    },
    opts,
  );
}
