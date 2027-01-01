/**
 * Cliente HTTP servidor-a-servidor do BFF para a zona AGPL (P1, R-1/T2).
 *
 * Regras:
 *  - a origem vem de `expedicao_conexoes.origem_url` ou do env padrão, e é
 *    revalidada por `validarOrigemUrl` A CADA requisição (https, sem userinfo,
 *    host/DNS sem loopback/RFC1918/link-local/CGNAT/metadata/IPv6 privado);
 *  - o IP resolvido é FIXADO no socket (`lookup` devolve o endereço validado,
 *    com SNI/Host originais) — sem janela de DNS rebinding entre validação e
 *    conexão; `redirect` não é seguido (3xx = erro);
 *  - TLS verificado (`rejectUnauthorized: true`), timeout e teto de resposta;
 *  - credencial por org é decifrada só no servidor (AES-256-GCM, AAD=org_id)
 *    e nunca entra em log/resposta; token/headers sensíveis nunca são logados.
 */
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

import { decifrarSegredo, deBytea, CriptoIndisponivelError, CifraInvalidaError } from "./cripto";
import { OrigemInvalidaError, validarOrigemUrl, type ResolvedorDns } from "./origem";

export class ClienteZonaIndisponivelError extends Error {
  constructor(message = "Zona da Expedição indisponível.") {
    super(message);
    this.name = "ClienteZonaIndisponivelError";
  }
}

export class ClienteZonaRespostaInvalidaError extends Error {
  readonly status: number;
  constructor(status: number, message = "Resposta inválida da zona.") {
    super(message);
    this.name = "ClienteZonaRespostaInvalidaError";
    this.status = status;
  }
}

export interface ConexaoOrg {
  organizationId: string;
  companyUuid: string;
  origemUrl: string | null;
  credencial: string | null;
}

interface ConexaoRow {
  company_uuid: string;
  origem_url: string | null;
  ativa: boolean;
  credencial_cifrada: unknown;
  credencial_iv: unknown;
  credencial_tag: unknown;
  credencial_kid: string | null;
}

/**
 * Carrega a conexão da org da sessão e decifra a credencial SÓ no servidor.
 * Fail-closed: sem conexão ativa, company divergente ou cifra inválida lança.
 */
export async function carregarConexaoOrg(
  organizationId: string,
  companyEsperada?: string,
): Promise<ConexaoOrg> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_conexoes")
    .select(
      "company_uuid, origem_url, ativa, credencial_cifrada, credencial_iv, credencial_tag, credencial_kid",
    )
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new ClienteZonaIndisponivelError();
  const row = data as ConexaoRow | null;
  if (!row || !row.ativa) throw new ClienteZonaIndisponivelError();
  if (companyEsperada && row.company_uuid !== companyEsperada) {
    throw new ClienteZonaIndisponivelError();
  }
  let credencial: string | null = null;
  if (row.credencial_cifrada !== null && row.credencial_kid) {
    try {
      credencial = decifrarSegredo(
        deBytea({
          cifrado: row.credencial_cifrada,
          iv: row.credencial_iv,
          tag: row.credencial_tag,
          kid: row.credencial_kid,
        }),
        organizationId,
      );
    } catch (erro) {
      if (erro instanceof CriptoIndisponivelError || erro instanceof CifraInvalidaError) {
        throw new ClienteZonaIndisponivelError();
      }
      throw new ClienteZonaIndisponivelError();
    }
  }
  return {
    organizationId,
    companyUuid: row.company_uuid,
    origemUrl: row.origem_url,
    credencial,
  };
}

export type LeituraConexaoParaFlag =
  | { readonly tipo: "conexao"; readonly conexao: ConexaoOrg }
  | { readonly tipo: "sem_conexao" }
  | { readonly tipo: "indisponivel" };

/**
 * Leitura da conexão da org para a trava de flag do fallback legado P4.2-08
 * (B-02/RQA): distingue AUSENTE/INATIVA (`sem_conexao` → org desligada, o
 * legado G2 pode responder) de erro de banco/decifra (`indisponivel` → 503
 * fail-closed, nunca cai no legado). `carregarConexaoOrg` continua com o
 * throw único usado pelos guards de console (`tenant_suspended`) — este
 * helper não altera aquele contrato.
 */
export async function carregarConexaoOrgParaFlag(
  organizationId: string,
): Promise<LeituraConexaoParaFlag> {
  let data: unknown;
  let error: unknown;
  try {
    const admin = createAdminClient();
    const res = await admin
      .from("expedicao_conexoes")
      .select(
        "company_uuid, origem_url, ativa, credencial_cifrada, credencial_iv, credencial_tag, credencial_kid",
      )
      .eq("organization_id", organizationId)
      .maybeSingle();
    data = res.data;
    error = res.error;
  } catch {
    return { tipo: "indisponivel" };
  }
  if (error) return { tipo: "indisponivel" };
  const row = data as ConexaoRow | null;
  if (!row || !row.ativa) return { tipo: "sem_conexao" };
  let credencial: string | null = null;
  if (row.credencial_cifrada !== null && row.credencial_kid) {
    try {
      credencial = decifrarSegredo(
        deBytea({
          cifrado: row.credencial_cifrada,
          iv: row.credencial_iv,
          tag: row.credencial_tag,
          kid: row.credencial_kid,
        }),
        organizationId,
      );
    } catch (erro) {
      if (erro instanceof CriptoIndisponivelError || erro instanceof CifraInvalidaError) {
        return { tipo: "indisponivel" };
      }
      return { tipo: "indisponivel" };
    }
  }
  return {
    tipo: "conexao",
    conexao: {
      organizationId,
      companyUuid: row.company_uuid,
      origemUrl: row.origem_url,
      credencial,
    },
  };
}

export interface RequisicaoZona {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Caminho relativo iniciando por `/`, sem query string montada pelo cliente. */
  caminho: string;
  /** Query string validada (chave `[a-z][a-z0-9_]{0,39}`, valor `[A-Za-z0-9._:+,~-]{1,120}`). */
  query?: Readonly<Record<string, string>>;
  headers?: Record<string, string>;
  body?: unknown;
  /**
   * Corpo já serializado (bytes exatos). Usado quando a assinatura HMAC cobre
   * o corpo (P4.2-08 `X-Expedicao-P4208`): o que foi assinado é o que vai no
   * fio. Mutuamente exclusivo com `body`.
   */
  bodyBruto?: string;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface RespostaZona {
  status: number;
  json: unknown;
  bytes: Buffer;
  headers: Record<string, string>;
}

export type TransporteZona = (args: {
  origem: URL;
  ipFixado: string;
  family: 4 | 6;
  method: string;
  caminho: string;
  headers: Record<string, string>;
  body?: Buffer;
  timeoutMs: number;
  maxBytes: number;
}) => Promise<RespostaZona>;

function transportarHttps(args: Parameters<TransporteZona>[0]): Promise<RespostaZona> {
  return new Promise((resolve, reject) => {
    const headers = { ...args.headers };
    if (args.body) headers["content-length"] = String(args.body.byteLength);
    const req = httpsRequest(
      {
        protocol: "https:",
        hostname: args.origem.hostname,
        port: args.origem.port || 443,
        method: args.method,
        path: args.caminho,
        servername: isIP(args.origem.hostname) === 0 ? args.origem.hostname : undefined,
        headers,
        rejectUnauthorized: true,
        timeout: args.timeoutMs,
        lookup: (_hostname, options, cb) => {
          const familia = args.family;
          if (options && typeof options === "object" && "all" in options && options.all) {
            (cb as (e: null, a: Array<{ address: string; family: number }>) => void)(null, [
              { address: args.ipFixado, family: familia },
            ]);
          } else {
            (cb as (e: null, a: string, f: number) => void)(null, args.ipFixado, familia);
          }
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new ClienteZonaRespostaInvalidaError(status, "Redirecionamento recusado."));
          return;
        }
        const partes: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > args.maxBytes) {
            res.destroy();
            reject(new ClienteZonaRespostaInvalidaError(status, "Resposta excede o limite."));
            return;
          }
          partes.push(chunk);
        });
        res.on("end", () => {
          const bytes = Buffer.concat(partes, total);
          let json: unknown = null;
          if (bytes.byteLength > 0) {
            try {
              json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
            } catch {
              json = null;
            }
          }
          const headersSaida: Record<string, string> = {};
          for (const nome of ["content-type", "cache-control", "etag", "retry-after"]) {
            const valor = res.headers[nome];
            if (typeof valor === "string") headersSaida[nome] = valor;
          }
          resolve({ status, json, bytes, headers: headersSaida });
        });
        res.on("error", () => reject(new ClienteZonaIndisponivelError()));
      },
    );
    req.on("timeout", () => {
      req.destroy();
      reject(new ClienteZonaIndisponivelError());
    });
    req.on("error", () => reject(new ClienteZonaIndisponivelError()));
    if (args.body) req.write(args.body);
    req.end();
  });
}

function validarCaminhoZona(caminho: string): string {
  if (typeof caminho !== "string" || !caminho.startsWith("/")) {
    throw new ClienteZonaIndisponivelError();
  }
  if (caminho.includes("..") || caminho.includes("//") || /[\s?#\\]/.test(caminho)) {
    throw new ClienteZonaIndisponivelError();
  }
  const permitidos = ["/v1/", "/int/v1/"];
  if (!permitidos.some((prefixo) => caminho.startsWith(prefixo))) {
    throw new ClienteZonaIndisponivelError();
  }
  return caminho;
}

function validarQueryZona(query: Readonly<Record<string, string>> | undefined): string {
  if (!query) return "";
  const pares: string[] = [];
  for (const [chave, valor] of Object.entries(query)) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(chave)) throw new ClienteZonaIndisponivelError();
    // `+`/`~`/`,`: ISO-8601 com offset (`+00:00`), cursor base64url e csv de
    // status (`dispatched,started`) do P4.2-08; o valor vai sempre por
    // `encodeURIComponent` e a zona revalida cada parâmetro.
    if (typeof valor !== "string" || !/^[A-Za-z0-9._:+,~-]{1,120}$/.test(valor)) {
      throw new ClienteZonaIndisponivelError();
    }
    pares.push(`${chave}=${encodeURIComponent(valor)}`);
  }
  return pares.length > 0 ? `?${pares.join("&")}` : "";
}

export interface OpcoesClienteZona {
  origem: string;
  resolverDns?: ResolvedorDns;
  transporte?: TransporteZona;
}

export interface ClienteZona {
  origem: string;
  requisitar(requisicao: RequisicaoZona): Promise<RespostaZona>;
}

/**
 * Cria o cliente já com origem validada e IP fixado. Revalidar origem em cada
 * nova conexão significa criar um cliente por requisição (o BFF faz isso).
 */
export async function criarClienteZona(opts: OpcoesClienteZona): Promise<ClienteZona> {
  let validada: Awaited<ReturnType<typeof validarOrigemUrl>>;
  try {
    validada = await validarOrigemUrl(opts.origem, { resolverDns: opts.resolverDns });
  } catch (erro) {
    if (erro instanceof OrigemInvalidaError) throw new ClienteZonaIndisponivelError();
    throw new ClienteZonaIndisponivelError();
  }
  const ipFixado = validada.enderecos[0]!;
  const family = (isIP(ipFixado) === 6 ? 6 : 4) as 4 | 6;
  const transporte = opts.transporte ?? transportarHttps;

  return {
    origem: opts.origem,
    async requisitar(requisicao: RequisicaoZona): Promise<RespostaZona> {
      const caminho = validarCaminhoZona(requisicao.caminho) + validarQueryZona(requisicao.query);
      const headers: Record<string, string> = {
        accept: "application/json",
        ...(requisicao.headers ?? {}),
      };
      let body: Buffer | undefined;
      if (requisicao.bodyBruto !== undefined) {
        body = Buffer.from(requisicao.bodyBruto, "utf8");
        headers["content-type"] = headers["content-type"] ?? "application/json";
      } else if (requisicao.body !== undefined) {
        body = Buffer.from(JSON.stringify(requisicao.body), "utf8");
        headers["content-type"] = headers["content-type"] ?? "application/json";
      }
      const timeoutMs = Math.min(Math.max(requisicao.timeoutMs ?? 8000, 500), 15000);
      const maxBytes = Math.min(Math.max(requisicao.maxBytes ?? 2 * 1024 * 1024, 1024), 8 * 1024 * 1024);
      return transporte({
        origem: validada.url,
        ipFixado,
        family,
        method: requisicao.method,
        caminho,
        headers,
        body,
        timeoutMs,
        maxBytes,
      });
    },
  };
}

/** Origem da org (ou padrão do servidor). Vazio = 503 fail-closed. */
export function origemDaConexao(conexao: Pick<ConexaoOrg, "origemUrl">): string {
  const origem = conexao.origemUrl?.trim() || env.EXPEDICAO_ZONA_ORIGEM_PADRAO.trim();
  if (!origem) throw new ClienteZonaIndisponivelError();
  return origem;
}
