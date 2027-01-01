/**
 * P4.2-08 — rastreio/portal: fronteira pública servidor-a-servidor do BFF
 * (`spiesdan/nexus`) com a zona AGPL (`spiesdan/nexus-expedicao`, contrato
 * `p4208-v1`).
 *
 * Regras da fronteira (C-01..C-08 do parecer de Segurança, incorporadas pela
 * zona em `d076d01b`):
 *  - as rotas internas `/int/v1/expedicao/rastreio/publico/{consultar,
 *    verificar-pin}` são autenticadas por HMAC-SHA256 fail-closed no header
 *    `X-Expedicao-P4208: t=<unix>,n=<nonce>,v1=<hex64>`, canonical
 *    `POST\n<caminho>\n<sha256(corpo)>\n<t>\n<n>`; segredo
 *    `EXPEDICAO_P4208_BFF_SECRET` (≥32 chars; `_PREVIOUS` aceito na rotação)
 *    lido só no servidor; sem segredo válido a zona responde 503 e o BFF
 *    também (fail-closed). O nonce é aleatório (16 bytes base64url) por
 *    requisição e o anti-replay é da zona (SET NX no cache compartilhado).
 *  - o IP do titular nunca vai cru: `ip_hmac` = HMAC-SHA256(hex) do IP
 *    normalizado com `EXPEDICAO_P4208_IP_HMAC_SECRET` (≥32; `_PREVIOUS` para
 *    rotação), acompanhado de `ip_key_id` (`EXPEDICAO_P4208_IP_KEY_ID`).
 *    X-Forwarded-For/X-Real-IP só são lidos pelo helper de IP do repo
 *    (`ipDoCliente`), nunca repassados.
 *  - a resposta 200 da zona é revalidada contra a allowlist fechada (§4.2):
 *    qualquer chave fora da lista, status desconhecido ou tipo errado vira
 *    503 fail-closed — nunca é repassado cru para a página pública.
 *  - nada aqui loga corpo, token, PIN, comprovante, assinatura, nonce ou
 *    credencial.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";

import { ipDoCliente } from "@/lib/http/ip-do-cliente";

import {
  carregarConexaoOrgParaFlag,
  criarClienteZona,
  origemDaConexao,
  type RespostaZona,
  type TransporteZona,
} from "./cliente-zona";
import { P4208IndisponivelError } from "./p4-2-08-erros";

export const P4208_CAMINHO_CONSULTAR = "/int/v1/expedicao/rastreio/publico/consultar";
export const P4208_CAMINHO_VERIFICAR_PIN = "/int/v1/expedicao/rastreio/publico/verificar-pin";
export const P4208_HEADER_INTERNO = "x-expedicao-p4208";
export const P4208_FLAG_RASTREIO = "p4_2_08_rastreio";

const SEGREDO_MIN = 32;
const TOKEN_MIN = 8;
const TOKEN_MAX = 200;
const NUMERO_RE = /^[A-Za-z0-9._-]{4,80}$/;
const PIN_RE = /^\d{6}$/;
const STATUS_PUBLICOS = new Set(["preparando", "em_rota", "entregue", "cancelado"]);
const MAX_EVENTOS = 50;
const MAX_INSTRUCOES = 20;
const MAX_PROVAS = 20;
const MAX_TEXTO = 400;

const CHAVES_TOPO = new Set([
  "numero",
  "status",
  "status_rotulo",
  "atualizado_em",
  "em_rota",
  "expira_em",
  "janela",
  "instrucoes",
  "eventos",
  "provas",
  "marca",
  "controlador",
  "dpo",
  "politica",
]);

export interface TrackingPublicoP4208 {
  numero: string;
  status: string;
  status_rotulo?: string;
  atualizado_em: string | null;
  em_rota?: boolean;
  expira_em?: string | null;
  janela?: Record<string, string | null> | null;
  instrucoes?: Array<{ codigo: string; texto: string }>;
  eventos: Array<{ descricao: string; criado_em: string | null }>;
  provas?: Array<{ tipo: string; criado_em: string; url_assinada: string; expira_em: string }>;
  marca?: {
    nome: string;
    logo_url: string | null;
    cor_primaria: string | null;
    rodape_legal: string;
  };
  controlador?: string;
  dpo?: string;
  politica?: string;
}

export type ResultadoConsultaZonaPublicaP4208 =
  | { tipo: "ok"; tracking: TrackingPublicoP4208 }
  | { tipo: "nao_encontrado" }
  | { tipo: "muitas_requisicoes"; retryAfterSec: number }
  | { tipo: "indisponivel" }
  | { tipo: "nao_configurada" };

export type ResultadoVerificarPinZonaP4208 =
  | { tipo: "ok"; comprovantePin: string; expiraEm: string }
  | { tipo: "nao_encontrado" }
  | { tipo: "muitas_requisicoes"; retryAfterSec: number }
  | { tipo: "indisponivel" }
  | { tipo: "nao_configurada" };

export interface OpcoesZonaPublicaP4208 {
  transporte?: TransporteZona;
  resolverDns?: (host: string) => Promise<string[]>;
  /** Somente teste: congela `t=` e `n=` do header HMAC. */
  agoraSegundos?: number;
  nonce?: string;
}

function objetoPlano(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor);
}

function textoCurto(valor: unknown, max: number, minimo = 1): valor is string {
  return typeof valor === "string" && valor.length >= minimo && valor.length <= max;
}

function segredosBff(): string[] {
  return [process.env.EXPEDICAO_P4208_BFF_SECRET, process.env.EXPEDICAO_P4208_BFF_SECRET_PREVIOUS]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length >= SEGREDO_MIN);
}

function segredosIp(): string[] {
  return [
    process.env.EXPEDICAO_P4208_IP_HMAC_SECRET,
    process.env.EXPEDICAO_P4208_IP_HMAC_SECRET_PREVIOUS,
  ]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length >= SEGREDO_MIN);
}

/** `true` quando há segredo HMAC válido (≥32 chars) configurado no BFF. */
export function bffP4208Configurado(): boolean {
  return segredosBff().length > 0;
}

/** Canonical §2 do contrato: `POST\n<path>\n<sha256(body)>\n<t>\n<n>`. */
export function canonicalInternoP4208(
  method: string,
  caminho: string,
  corpo: string,
  timestamp: number,
  nonce: string,
): string {
  return `${method.toUpperCase()}\n${caminho}\n${createHash("sha256").update(corpo, "utf8").digest("hex")}\n${timestamp}\n${nonce}`;
}

/** Assina e monta o header `X-Expedicao-P4208` (exatamente 3 campos). */
export function gerarHeaderInternoP4208(
  segredo: string,
  method: string,
  caminho: string,
  corpo: string,
  timestamp: number = Math.floor(Date.now() / 1000),
  nonce: string = randomBytes(16).toString("base64url"),
): string {
  const assinatura = createHmac("sha256", segredo)
    .update(canonicalInternoP4208(method, caminho, corpo, timestamp, nonce), "utf8")
    .digest("hex");
  return `t=${timestamp},n=${nonce},v1=${assinatura}`;
}

/**
 * Normaliza o IP do titular antes do HMAC: tira colchetes/porta de zona,
 * rejeita lixo pelo `net.isIP` do Node e reduz IPv4 mapeado em IPv6.
 * `null` = sem IP aproveitável (o campo `ip_hmac` fica de fora do corpo).
 */
export function normalizarIpP4208(bruto: string | null | undefined): string | null {
  if (typeof bruto !== "string") return null;
  let ip = bruto.trim();
  if (ip.length === 0 || ip.length > 80) return null;
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  const zona = ip.indexOf("%");
  if (zona >= 0) ip = ip.slice(0, zona);
  if (isIP(ip) === 0) return null;
  const minusculo = ip.toLowerCase();
  if (minusculo.startsWith("::ffff:") && isIP(ip.slice(7)) === 4) return ip.slice(7);
  return minusculo;
}

export type ResultadoIpP4208 =
  | { tipo: "ok"; ip_hmac: string; ip_key_id?: string }
  | { tipo: "sem_ip" }
  | { tipo: "sem_segredo" };

/**
 * `ip_hmac`/`ip_key_id` do corpo interno (nunca o IP cru). IP presente sem
 * segredo dedicado válido → `sem_segredo` (o chamador responde 503
 * fail-closed, C-04); sem IP aproveitável → `sem_ip` (campo omitido; a zona
 * mantém token/número/global e a 1ª camada do BFF cobre o IP).
 */
export function ipHmacP4208(headers: Headers | undefined): ResultadoIpP4208 {
  if (!headers) return { tipo: "sem_ip" };
  const ip = normalizarIpP4208(ipDoCliente(headers));
  if (!ip) return { tipo: "sem_ip" };
  const segredos = segredosIp();
  if (segredos.length === 0) return { tipo: "sem_segredo" };
  const ip_hmac = createHmac("sha256", segredos[0]!).update(ip, "utf8").digest("hex");
  const keyId = (process.env.EXPEDICAO_P4208_IP_KEY_ID ?? "").trim();
  return {
    tipo: "ok",
    ip_hmac,
    ...(/^[A-Za-z0-9._-]{1,32}$/.test(keyId) ? { ip_key_id: keyId } : {}),
  };
}

function validarEnvelopeErroZona(json: unknown, codigoEsperado: string): boolean {
  if (!objetoPlano(json)) return false;
  const chaves = Object.keys(json);
  if (!chaves.every((k) => k === "error" || k === "codigo")) return false;
  return (
    textoCurto(json.error, MAX_TEXTO) &&
    json.codigo === codigoEsperado
  );
}

function retryAfterDaZona(resp: RespostaZona): number {
  const bruto = resp.headers["retry-after"];
  if (typeof bruto !== "string" || !/^\d{1,6}$/.test(bruto.trim())) return 1;
  const seg = Number(bruto.trim());
  return Number.isFinite(seg) && seg >= 1 ? seg : 1;
}

interface RespostaInterna {
  resp: RespostaZona;
}

/**
 * Assina e envia UMA chamada interna à zona. Devolve `null` quando o BFF não
 * tem segredo HMAC configurado (sinal para o chamador seguir pelo caminho
 * legado com a trava de flag); qualquer falha de origem/rede/transporte lança
 * `P4208IndisponivelError` (503 fail-closed).
 */
async function chamarInternoP4208(
  caminho: string,
  corpo: Record<string, unknown>,
  opts: OpcoesZonaPublicaP4208,
): Promise<RespostaInterna | null> {
  const segredos = segredosBff();
  if (segredos.length === 0) return null;
  const corpoJson = JSON.stringify(corpo);
  const ts = opts.agoraSegundos ?? Math.floor(Date.now() / 1000);
  const header = gerarHeaderInternoP4208(segredos[0]!, "POST", caminho, corpoJson, ts, opts.nonce);
  const origem = (process.env.EXPEDICAO_ZONA_ORIGEM_PADRAO ?? "").trim();
  try {
    const cliente = await criarClienteZona({
      origem,
      transporte: opts.transporte,
      resolverDns: opts.resolverDns,
    });
    const resp = await cliente.requisitar({
      method: "POST",
      caminho,
      headers: { [P4208_HEADER_INTERNO]: header },
      bodyBruto: corpoJson,
      timeoutMs: 8000,
      maxBytes: 512 * 1024,
    });
    return { resp };
  } catch {
    throw new P4208IndisponivelError();
  }
}

function validarEventos(valor: unknown): Array<{ descricao: string; criado_em: string | null }> | null {
  if (!Array.isArray(valor) || valor.length > MAX_EVENTOS) return null;
  const saida: Array<{ descricao: string; criado_em: string | null }> = [];
  for (const item of valor) {
    if (!objetoPlano(item)) return null;
    if (!Object.keys(item).every((k) => k === "descricao" || k === "criado_em")) return null;
    if (!textoCurto(item.descricao, 240)) return null;
    if (item.criado_em !== null && !textoCurto(item.criado_em, 40)) return null;
    saida.push({ descricao: item.descricao, criado_em: (item.criado_em as string | null) ?? null });
  }
  return saida;
}

/**
 * Revalida a allowlist pública §4.2 (lista fechada). Devolve `null` para
 * qualquer chave/tipo/valor fora do contrato (o chamador responde 503
 * fail-closed, nunca repassa o corpo cru).
 */
export function validarPayloadPublicoP4208(
  bruto: unknown,
  numeroEsperado: string,
): TrackingPublicoP4208 | null {
  if (!objetoPlano(bruto)) return null;
  for (const chave of Object.keys(bruto)) {
    if (!CHAVES_TOPO.has(chave)) return null;
  }
  if (typeof bruto.numero !== "string" || bruto.numero !== numeroEsperado) return null;
  if (typeof bruto.status !== "string" || !STATUS_PUBLICOS.has(bruto.status)) return null;
  if (bruto.atualizado_em !== null && !textoCurto(bruto.atualizado_em, 40)) return null;
  const eventos = validarEventos(bruto.eventos);
  if (!eventos) return null;

  const saida: TrackingPublicoP4208 = {
    numero: bruto.numero,
    status: bruto.status,
    atualizado_em: (bruto.atualizado_em as string | null) ?? null,
    eventos,
  };

  if (bruto.status_rotulo !== undefined) {
    if (!textoCurto(bruto.status_rotulo, 80)) return null;
    saida.status_rotulo = bruto.status_rotulo;
  }
  if (bruto.em_rota !== undefined) {
    if (typeof bruto.em_rota !== "boolean") return null;
    saida.em_rota = bruto.em_rota;
  }
  if (bruto.expira_em !== undefined) {
    if (bruto.expira_em !== null && !textoCurto(bruto.expira_em, 40)) return null;
    saida.expira_em = bruto.expira_em as string | null;
  }
  if (bruto.janela !== undefined) {
    if (bruto.janela === null) {
      saida.janela = null;
    } else {
      if (!objetoPlano(bruto.janela)) return null;
      const entradas = Object.entries(bruto.janela);
      if (entradas.length > 8) return null;
      const janela: Record<string, string | null> = {};
      for (const [k, v] of entradas) {
        if (!/^[a-z_]{1,24}$/.test(k)) return null;
        if (v !== null && !textoCurto(v, 40)) return null;
        janela[k] = v as string | null;
      }
      saida.janela = janela;
    }
  }
  if (bruto.instrucoes !== undefined) {
    if (!Array.isArray(bruto.instrucoes) || bruto.instrucoes.length > MAX_INSTRUCOES) return null;
    const instrucoes: Array<{ codigo: string; texto: string }> = [];
    for (const item of bruto.instrucoes) {
      if (!objetoPlano(item)) return null;
      if (!Object.keys(item).every((k) => k === "codigo" || k === "texto")) return null;
      if (!textoCurto(item.codigo, 60) || !textoCurto(item.texto, 300)) return null;
      instrucoes.push({ codigo: item.codigo, texto: item.texto });
    }
    saida.instrucoes = instrucoes;
  }
  if (bruto.provas !== undefined) {
    if (!Array.isArray(bruto.provas) || bruto.provas.length > MAX_PROVAS) return null;
    const provas: Array<{ tipo: string; criado_em: string; url_assinada: string; expira_em: string }> =
      [];
    for (const item of bruto.provas) {
      if (!objetoPlano(item)) return null;
      if (
        !Object.keys(item).every(
          (k) => k === "tipo" || k === "criado_em" || k === "url_assinada" || k === "expira_em",
        )
      ) {
        return null;
      }
      if (
        !textoCurto(item.tipo, 40) ||
        !textoCurto(item.criado_em, 40) ||
        !textoCurto(item.url_assinada, 2000) ||
        !textoCurto(item.expira_em, 40)
      ) {
        return null;
      }
      provas.push({
        tipo: item.tipo,
        criado_em: item.criado_em,
        url_assinada: item.url_assinada,
        expira_em: item.expira_em,
      });
    }
    saida.provas = provas;
  }
  if (bruto.marca !== undefined) {
    if (!objetoPlano(bruto.marca)) return null;
    if (!Object.keys(bruto.marca).every((k) => ["nome", "logo_url", "cor_primaria", "rodape_legal"].includes(k))) {
      return null;
    }
    const m = bruto.marca;
    if (!textoCurto(m.nome, 80)) return null;
    if (m.logo_url !== null && !textoCurto(m.logo_url, 2000)) return null;
    if (m.cor_primaria !== null && !textoCurto(m.cor_primaria, 16)) return null;
    if (!textoCurto(m.rodape_legal, 300, 0)) return null;
    saida.marca = {
      nome: m.nome,
      logo_url: (m.logo_url as string | null) ?? null,
      cor_primaria: (m.cor_primaria as string | null) ?? null,
      rodape_legal: m.rodape_legal,
    };
  }
  for (const chave of ["controlador", "dpo", "politica"] as const) {
    if (bruto[chave] !== undefined) {
      if (!textoCurto(bruto[chave], 300)) return null;
      saida[chave] = bruto[chave] as string;
    }
  }
  return saida;
}

function corpoConsultaP4208(input: {
  numero: string;
  token: string;
  pin?: string | null;
  comprovantePin?: string | null;
  headers?: Headers;
}): Record<string, unknown> | null {
  const corpo: Record<string, unknown> = { numero: input.numero, token: input.token };
  // C-03: PIN/comprovante malformados não são 422 — o não-string fica de
  // fora e a zona trata como ausente (404 uniforme em link com PIN).
  if (typeof input.pin === "string" && input.pin.length > 0 && input.pin.length <= 64) {
    corpo.pin = input.pin;
  }
  if (
    typeof input.comprovantePin === "string" &&
    input.comprovantePin.length >= TOKEN_MIN &&
    input.comprovantePin.length <= 512
  ) {
    corpo.comprovante_pin = input.comprovantePin;
  }
  const ip = ipHmacP4208(input.headers);
  if (ip.tipo === "sem_segredo") return null;
  if (ip.tipo === "ok") {
    corpo.ip_hmac = ip.ip_hmac;
    if (ip.ip_key_id !== undefined) corpo.ip_key_id = ip.ip_key_id;
  }
  return corpo;
}

/** `POST /int/v1/expedicao/rastreio/publico/consultar` com HMAC + allowlist. */
export async function consultarZonaPublicoP4208(
  input: {
    numero: string;
    token: string;
    pin?: string | null;
    comprovantePin?: string | null;
    headers?: Headers;
  },
  opts: OpcoesZonaPublicaP4208 = {},
): Promise<ResultadoConsultaZonaPublicaP4208> {
  if (segredosBff().length === 0) return { tipo: "nao_configurada" };
  const corpo = corpoConsultaP4208(input);
  if (!corpo) return { tipo: "indisponivel" };
  let chamada: RespostaInterna | null;
  try {
    chamada = await chamarInternoP4208(P4208_CAMINHO_CONSULTAR, corpo, opts);
  } catch {
    return { tipo: "indisponivel" };
  }
  if (chamada === null) return { tipo: "nao_configurada" };
  const { resp } = chamada;
  if (resp.status === 200) {
    if (!objetoPlano(resp.json)) return { tipo: "indisponivel" };
    const chaves = Object.keys(resp.json);
    if (!chaves.every((k) => k === "data") || !("data" in resp.json)) return { tipo: "indisponivel" };
    const tracking = validarPayloadPublicoP4208(resp.json.data, input.numero);
    if (!tracking) return { tipo: "indisponivel" };
    return { tipo: "ok", tracking };
  }
  if (resp.status === 404) {
    return validarEnvelopeErroZona(resp.json, "nao_encontrado")
      ? { tipo: "nao_encontrado" }
      : { tipo: "indisponivel" };
  }
  if (resp.status === 429) {
    return validarEnvelopeErroZona(resp.json, "muitas_requisicoes")
      ? { tipo: "muitas_requisicoes", retryAfterSec: retryAfterDaZona(resp) }
      : { tipo: "indisponivel" };
  }
  return { tipo: "indisponivel" };
}

/** `POST /int/v1/expedicao/rastreio/publico/verificar-pin` com HMAC. */
export async function verificarPinZonaPublicoP4208(
  input: {
    numero: string;
    token: string;
    pin?: string | null;
    headers?: Headers;
  },
  opts: OpcoesZonaPublicaP4208 = {},
): Promise<ResultadoVerificarPinZonaP4208> {
  if (segredosBff().length === 0) return { tipo: "nao_configurada" };
  const corpo: Record<string, unknown> = { numero: input.numero, token: input.token };
  if (typeof input.pin === "string" && input.pin.length > 0 && input.pin.length <= 64) {
    corpo.pin = input.pin;
  }
  const ip = ipHmacP4208(input.headers);
  if (ip.tipo === "sem_segredo") return { tipo: "indisponivel" };
  if (ip.tipo === "ok") {
    corpo.ip_hmac = ip.ip_hmac;
    if (ip.ip_key_id !== undefined) corpo.ip_key_id = ip.ip_key_id;
  }
  let chamada: RespostaInterna | null;
  try {
    chamada = await chamarInternoP4208(P4208_CAMINHO_VERIFICAR_PIN, corpo, opts);
  } catch {
    return { tipo: "indisponivel" };
  }
  if (chamada === null) return { tipo: "nao_configurada" };
  const { resp } = chamada;
  if (resp.status === 200) {
    if (!objetoPlano(resp.json)) return { tipo: "indisponivel" };
    const chaves = Object.keys(resp.json);
    if (!chaves.every((k) => k === "data") || !objetoPlano(resp.json.data)) {
      return { tipo: "indisponivel" };
    }
    const data = resp.json.data;
    if (!Object.keys(data).every((k) => k === "comprovante_pin" || k === "expira_em")) {
      return { tipo: "indisponivel" };
    }
    if (
      !textoCurto(data.comprovante_pin, 200) ||
      !/^[A-Za-z0-9._~-]{8,200}$/.test(data.comprovante_pin) ||
      !textoCurto(data.expira_em, 40)
    ) {
      return { tipo: "indisponivel" };
    }
    return { tipo: "ok", comprovantePin: data.comprovante_pin, expiraEm: data.expira_em };
  }
  if (resp.status === 404) {
    return validarEnvelopeErroZona(resp.json, "nao_encontrado")
      ? { tipo: "nao_encontrado" }
      : { tipo: "indisponivel" };
  }
  if (resp.status === 429) {
    return validarEnvelopeErroZona(resp.json, "muitas_requisicoes")
      ? { tipo: "muitas_requisicoes", retryAfterSec: retryAfterDaZona(resp) }
      : { tipo: "indisponivel" };
  }
  return { tipo: "indisponivel" };
}

export type EstadoFlagRastreioP4208 = "ligado" | "desligado" | "indisponivel";

function lerFlagDaResposta(resp: RespostaZona): EstadoFlagRastreioP4208 {
  if (resp.status !== 200 || !objetoPlano(resp.json)) return "indisponivel";
  const chaves = Object.keys(resp.json);
  if (!chaves.every((k) => k === "data" || k === "meta")) return "indisponivel";
  if (!Array.isArray(resp.json.data)) return "indisponivel";
  for (const item of resp.json.data) {
    if (!objetoPlano(item) || item.flag !== P4208_FLAG_RASTREIO) continue;
    return item.habilitada === true ? "ligado" : item.habilitada === false ? "desligado" : "indisponivel";
  }
  return "indisponivel";
}

/**
 * Estado da flag `p4_2_08_rastreio` da organização na zona (usado só para
 * decidir o fallback legado: ele só é permitido com a org DESLIGADA).
 *
 * Sem conexão ativa na org (`carregarConexaoOrgParaFlag` → `sem_conexao`) →
 * o módulo não pode estar ligado na zona (`desligado`). Erro de leitura do
 * banco/decifra da credencial → `indisponivel` (503 fail-closed, nunca cai no
 * legado — B-02). Com conexão, consulta `GET /v1/expedicao/flags` com a
 * credencial da org (nunca no browser); erro/credencial ausente/envelope
 * inesperado → `indisponivel`.
 */
export async function estadoFlagRastreioP4208(
  organizationId: string,
  opts: { transporte?: TransporteZona; resolverDns?: (host: string) => Promise<string[]> } = {},
): Promise<EstadoFlagRastreioP4208> {
  let leitura: Awaited<ReturnType<typeof carregarConexaoOrgParaFlag>>;
  try {
    leitura = await carregarConexaoOrgParaFlag(organizationId);
  } catch {
    // Erro inesperado na leitura → fail-closed (nunca libera o legado).
    return "indisponivel";
  }
  if (leitura.tipo === "sem_conexao") return "desligado";
  if (leitura.tipo === "indisponivel") return "indisponivel";
  const conexao = leitura.conexao;
  const credencial = (conexao.credencial ?? "").trim();
  if (!credencial) return "indisponivel";
  try {
    const origem = origemDaConexao(conexao);
    const cliente = await criarClienteZona({
      origem,
      transporte: opts.transporte,
      resolverDns: opts.resolverDns,
    });
    const resp = await cliente.requisitar({
      method: "GET",
      caminho: "/v1/expedicao/flags",
      headers: { authorization: `Bearer ${credencial}` },
      timeoutMs: 8000,
      maxBytes: 512 * 1024,
    });
    return lerFlagDaResposta(resp);
  } catch {
    return "indisponivel";
  }
}

export function numeroPublicoP4208Valido(numero: string): boolean {
  return NUMERO_RE.test(numero);
}

const TOKEN_RE = /^[A-Za-z0-9._~-]{8,200}$/;

/**
 * Token no formato do link P4.2-08 (zona): 8..200 chars do charset aceito
 * pela zona (`[A-Za-z0-9._~-]`). Token legado fora desse formato/charset (ex.:
 * base64 com `+`, `/`, `=` ou >200 chars) NÃO vai à zona: o chamador vai
 * direto ao legado com a trava de flag (preserva o contrato G2).
 */
export function tokenPublicoP4208Valido(token: string): boolean {
  return token.length >= TOKEN_MIN && token.length <= TOKEN_MAX && TOKEN_RE.test(token);
}

export function pinPublicoP4208Valido(pin: string): boolean {
  return PIN_RE.test(pin);
}
