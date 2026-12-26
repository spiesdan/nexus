/**
 * SSO da Expedição (P1, A-03 / parecer Segurança §2.2): asserção JWT
 * assimétrica curta Nexus → zona Expedição.
 *
 * Regras duras:
 *  - só algoritmos assimétricos da allowlist (`EdDSA` = Ed25519, `ES256` =
 *    ECDSA P-256/SHA-256 com assinatura JWS IEEE P1363); `alg: none`, HMAC e
 *    qualquer algoritmo fora da allowlist são rejeitados ANTES de verificar;
 *  - chave privada só no servidor, fora do banco (`EXPEDICAO_SSO_JWT_KEYS`,
 *    JSON `{ "<kid>": { "alg": "EdDSA"|"ES256", "private_key_pem": "..." } }`);
 *    o `kid` ativo assina e sai de `EXPEDICAO_SSO_JWT_KID` (default `v1`).
 *    Rotação = adicionar o `kid` novo, trocar o ativo e remover o antigo do
 *    mapa (kid removido/desconhecido → 401). Sem chave válida = fail-closed
 *    (`SsoIndisponivelError`), nunca chave padrão;
 *  - claims obrigatórios: `iss` = `nexus`, `aud` = `expedicao`, `sub` (uuid do
 *    usuário Nexus), `company_uuid`, `org_id`, `role` (viewer/agent/manager),
 *    `scope` fechado e coerente com o papel, `jti` (uuid one-time), `iat`,
 *    `nbf`, `exp` com `exp - iat <= 60 s`; tolerância de `nbf`/`iat` futuros
 *    ≤ 30 s; `exp` vencido é rejeitado sem carência;
 *  - nada aqui loga token/asserção nem devolve detalhe do motivo ao
 *    cliente; `AssercaoInvalidaError.motivo` é só para auditoria interna.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  randomUUID,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";

import { z } from "zod";

import { env } from "@/lib/env";

export const SSO_ISS = "nexus";
export const SSO_AUD = "expedicao";
export const SSO_TTL_MAX_SEGUNDOS = 60;
export const SSO_TOLERANCIA_MAX_SEGUNDOS = 30;
export const SSO_SESSAO_TTL_SEGUNDOS = 20 * 60;
export const SSO_SESSAO_TTL_MAX_SEGUNDOS = 30 * 60;

export const SCOPES_SSO = [
  "expedicao:read",
  "expedicao:write",
  "expedicao:dispatch",
  "expedicao:manage",
] as const;
export type ScopeSso = (typeof SCOPES_SSO)[number];
export type PapelSso = "viewer" | "agent" | "manager";
export type AlgoritmoSso = "EdDSA" | "ES256";

export const SCOPES_POR_PAPEL: Record<PapelSso, readonly ScopeSso[]> = {
  viewer: ["expedicao:read"],
  agent: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
  manager: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
};

export class SsoIndisponivelError extends Error {
  constructor(message = "SSO da Expedição indisponível: chaves JWT ausentes ou inválidas.") {
    super(message);
    this.name = "SsoIndisponivelError";
  }
}

export class AssercaoInvalidaError extends Error {
  readonly motivo: string;
  constructor(motivo: string) {
    super("Asserção SSO inválida.");
    this.name = "AssercaoInvalidaError";
    this.motivo = motivo;
  }
}

export class PapelSsoInvalidoError extends Error {
  constructor(papel: string) {
    super(`Papel "${papel}" não recebe asserção SSO de usuário.`);
    this.name = "PapelSsoInvalidoError";
  }
}

interface ChaveSso {
  kid: string;
  alg: AlgoritmoSso;
  privada: KeyObject;
  publica: KeyObject;
}

/**
 * Mapa fechado papel Nexus → (papel Expedição, scope). `admin` de tenant vira
 * `manager` (nunca admin de sistema da zona); `vendedor` tem o mesmo rank de
 * `agent`. `motorista` e `ai_operator` não recebem asserção SSO de usuário
 * (motorista usa o fluxo `ndm_` do BFF; ia não é usuário humano).
 */
export function mapearPapelSso(
  papelNexus: string,
): { papel: PapelSso; scope: ScopeSso[] } | null {
  switch (papelNexus) {
    case "viewer":
      return { papel: "viewer", scope: [...SCOPES_POR_PAPEL.viewer] };
    case "agent":
    case "vendedor":
      return { papel: "agent", scope: [...SCOPES_POR_PAPEL.agent] };
    case "manager":
    case "admin":
      return { papel: "manager", scope: [...SCOPES_POR_PAPEL.manager] };
    default:
      return null;
  }
}

export function mesmoEscopo(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const conjunto = new Set(a);
  if (conjunto.size !== a.length) return false;
  return b.every((s) => conjunto.has(s));
}

function validarChaveAlgoritmo(chave: KeyObject, alg: AlgoritmoSso, kid: string): void {
  if (alg === "EdDSA") {
    if (chave.asymmetricKeyType !== "ed25519") {
      throw new SsoIndisponivelError(`Chave "${kid}" não é Ed25519 para alg EdDSA.`);
    }
    return;
  }
  if (
    chave.asymmetricKeyType !== "ec" ||
    chave.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  ) {
    throw new SsoIndisponivelError(`Chave "${kid}" não é EC P-256 para alg ES256.`);
  }
}

function lerChaves(): Record<string, ChaveSso> {
  const bruto = env.EXPEDICAO_SSO_JWT_KEYS?.trim() ?? "";
  if (!bruto) throw new SsoIndisponivelError();
  let json: unknown;
  try {
    json = JSON.parse(bruto);
  } catch {
    throw new SsoIndisponivelError("EXPEDICAO_SSO_JWT_KEYS não é um JSON válido.");
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    throw new SsoIndisponivelError(
      "EXPEDICAO_SSO_JWT_KEYS deve ser um objeto { kid: { alg, private_key_pem } }.",
    );
  }
  const chaves: Record<string, ChaveSso> = {};
  for (const [kidBruto, valor] of Object.entries(json as Record<string, unknown>)) {
    const kid = kidBruto.trim();
    if (!kid || kid.length > 64) {
      throw new SsoIndisponivelError("kid inválido em EXPEDICAO_SSO_JWT_KEYS.");
    }
    if (!valor || typeof valor !== "object" || Array.isArray(valor)) {
      throw new SsoIndisponivelError(`Chave "${kid}" deve ser { alg, private_key_pem }.`);
    }
    const alg = (valor as { alg?: unknown }).alg;
    if (alg !== "EdDSA" && alg !== "ES256") {
      throw new SsoIndisponivelError(`Chave "${kid}" com alg não permitido (use EdDSA ou ES256).`);
    }
    const pem = (valor as { private_key_pem?: unknown }).private_key_pem;
    if (typeof pem !== "string" || pem.trim().length === 0 || pem.length > 8192) {
      throw new SsoIndisponivelError(`Chave "${kid}" sem private_key_pem válido.`);
    }
    let privada: KeyObject;
    try {
      privada = createPrivateKey(pem);
    } catch {
      throw new SsoIndisponivelError(`Chave "${kid}" não pôde ser lida como PEM privado.`);
    }
    validarChaveAlgoritmo(privada, alg, kid);
    chaves[kid] = { kid, alg, privada, publica: createPublicKey(privada) };
  }
  if (Object.keys(chaves).length === 0) {
    throw new SsoIndisponivelError("EXPEDICAO_SSO_JWT_KEYS não tem nenhuma chave.");
  }
  return chaves;
}

export function kidAtivoSso(): string {
  return env.EXPEDICAO_SSO_JWT_KID?.trim() || "v1";
}

/** true se há chave ativa válida configurada (prontidão/health). */
export function ssoDisponivel(): boolean {
  try {
    const chaves = lerChaves();
    return Boolean(chaves[kidAtivoSso()]);
  } catch {
    return false;
  }
}

function b64url(data: Buffer | string): string {
  return Buffer.from(data).toString("base64url");
}

function b64urlDecodifica(parte: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(parte)) return null;
  try {
    return Buffer.from(parte, "base64url");
  } catch {
    return null;
  }
}

const headerSchema = z
  .object({
    alg: z.enum(["EdDSA", "ES256"]),
    kid: z.string().trim().min(1).max(64),
    typ: z.literal("JWT").optional(),
  })
  .strict();

const claimsSchema = z
  .object({
    iss: z.literal(SSO_ISS),
    aud: z.literal(SSO_AUD),
    sub: z.string().uuid(),
    company_uuid: z.string().uuid(),
    org_id: z.string().uuid(),
    role: z.enum(["viewer", "agent", "manager"]),
    scope: z.array(z.enum(SCOPES_SSO)).min(1).max(SCOPES_SSO.length),
    jti: z.string().uuid(),
    iat: z.number().int(),
    nbf: z.number().int(),
    exp: z.number().int(),
  })
  .strict();

export type ClaimsSso = z.infer<typeof claimsSchema>;
export interface AssercaoValidada {
  claims: ClaimsSso;
  kid: string;
  alg: AlgoritmoSso;
}

function assinar(header: Record<string, unknown>, claims: ClaimsSso, chave: ChaveSso): string {
  const entrada = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const dados = Buffer.from(entrada, "utf8");
  const assinatura =
    chave.alg === "EdDSA"
      ? cryptoSign(null, dados, chave.privada)
      : cryptoSign("sha256", dados, { key: chave.privada, dsaEncoding: "ieee-p1363" });
  return `${entrada}.${b64url(assinatura)}`;
}

function assinaturaConfere(
  alg: AlgoritmoSso,
  entrada: string,
  assinatura: Buffer,
  chave: ChaveSso,
): boolean {
  try {
    const dados = Buffer.from(entrada, "utf8");
    if (alg === "EdDSA") return cryptoVerify(null, dados, chave.publica, assinatura);
    return cryptoVerify(
      "sha256",
      dados,
      { key: chave.publica, dsaEncoding: "ieee-p1363" },
      assinatura,
    );
  } catch {
    return false;
  }
}

function validarCoerenciaClaims(claims: ClaimsSso, agora: number): void {
  if (claims.exp <= claims.iat) throw new AssercaoInvalidaError("exp_antes_de_iat");
  if (claims.exp - claims.iat > SSO_TTL_MAX_SEGUNDOS) {
    throw new AssercaoInvalidaError("exp_longo");
  }
  if (claims.exp <= agora) throw new AssercaoInvalidaError("expirada");
  if (claims.nbf > agora + SSO_TOLERANCIA_MAX_SEGUNDOS) {
    throw new AssercaoInvalidaError("nbf_futuro");
  }
  if (claims.iat > agora + SSO_TOLERANCIA_MAX_SEGUNDOS) {
    throw new AssercaoInvalidaError("iat_futuro");
  }
  if (claims.nbf > claims.iat + SSO_TOLERANCIA_MAX_SEGUNDOS) {
    throw new AssercaoInvalidaError("nbf_depois_de_iat");
  }
  const esperado = SCOPES_POR_PAPEL[claims.role];
  if (!mesmoEscopo(esperado, claims.scope) || new Set(claims.scope).size !== claims.scope.length) {
    throw new AssercaoInvalidaError("escopo_incompativel_com_papel");
  }
}

/**
 * Valida asserção JWT assimétrica curta (JWS compacto). Ordem: formato →
 * allowlist de alg → kid → assinatura → claims estritos → tempo/coerência.
 * Lança `AssercaoInvalidaError` (com motivo interno) ou `SsoIndisponivelError`.
 */
export function validarAssercaoSso(
  token: string,
  opts: { agora?: number } = {},
): AssercaoValidada {
  if (typeof token !== "string" || token.length < 20 || token.length > 8192) {
    throw new AssercaoInvalidaError("formato");
  }
  const partes = token.split(".");
  if (partes.length !== 3 || partes.some((p) => p.length === 0)) {
    throw new AssercaoInvalidaError("formato");
  }
  const [hB64, pB64, sB64] = partes as [string, string, string];
  const headerBuf = b64urlDecodifica(hB64);
  const payloadBuf = b64urlDecodifica(pB64);
  const assinatura = b64urlDecodifica(sB64);
  if (!headerBuf || !payloadBuf || !assinatura) {
    throw new AssercaoInvalidaError("codificacao");
  }

  let headerBruto: unknown;
  try {
    headerBruto = JSON.parse(headerBuf.toString("utf8"));
  } catch {
    throw new AssercaoInvalidaError("header_json");
  }
  if (!headerBruto || typeof headerBruto !== "object" || Array.isArray(headerBruto)) {
    throw new AssercaoInvalidaError("header_json");
  }
  const algBruto = (headerBruto as { alg?: unknown }).alg;
  if (algBruto === "none" || (algBruto !== "EdDSA" && algBruto !== "ES256")) {
    throw new AssercaoInvalidaError("alg_nao_permitido");
  }
  const header = headerSchema.safeParse(headerBruto);
  if (!header.success) throw new AssercaoInvalidaError("header_invalido");

  const chaves = lerChaves();
  const chave = chaves[header.data.kid];
  if (!chave) throw new AssercaoInvalidaError("kid_desconhecido");
  if (chave.alg !== header.data.alg) throw new AssercaoInvalidaError("alg_divergente");

  if (!assinaturaConfere(header.data.alg, `${hB64}.${pB64}`, assinatura, chave)) {
    throw new AssercaoInvalidaError("assinatura_invalida");
  }

  let payloadBruto: unknown;
  try {
    payloadBruto = JSON.parse(payloadBuf.toString("utf8"));
  } catch {
    throw new AssercaoInvalidaError("claims_json");
  }
  const parsed = claimsSchema.safeParse(payloadBruto);
  if (!parsed.success) throw new AssercaoInvalidaError("claims_invalidos");

  const agora = opts.agora ?? Math.floor(Date.now() / 1000);
  validarCoerenciaClaims(parsed.data, agora);
  return { claims: parsed.data, kid: chave.kid, alg: chave.alg };
}

export interface EmitirAssercaoInput {
  organizationId: string;
  userId: string;
  papelNexus: string;
  companyUuid: string;
  agora?: number;
}

export interface AssercaoEmitida {
  token: string;
  kid: string;
  expiraEm: string;
  claims: ClaimsSso;
}

function uuidOuErro(valor: string, campo: string): string {
  if (!z.string().uuid().safeParse(valor).success) {
    throw new Error(`${campo} deve ser uuid.`);
  }
  return valor;
}

/**
 * Emite asserção JWT curta (TTL = 60 s, teto do contrato) assinada com a
 * chave ativa. Nunca loga o token; o chamador entrega só ao endpoint interno
 * de troca.
 */
export function emitirAssercaoSso(input: EmitirAssercaoInput): AssercaoEmitida {
  const chaves = lerChaves();
  const kid = kidAtivoSso();
  const chave = chaves[kid];
  if (!chave) throw new SsoIndisponivelError(`Chave ativa "${kid}" não está configurada.`);

  const mapeado = mapearPapelSso(input.papelNexus);
  if (!mapeado) throw new PapelSsoInvalidoError(input.papelNexus);

  const orgId = uuidOuErro(input.organizationId, "organizationId");
  const userId = uuidOuErro(input.userId, "userId");
  const companyUuid = uuidOuErro(input.companyUuid, "companyUuid");
  const agora = input.agora ?? Math.floor(Date.now() / 1000);
  const claims: ClaimsSso = {
    iss: SSO_ISS,
    aud: SSO_AUD,
    sub: userId,
    company_uuid: companyUuid,
    org_id: orgId,
    role: mapeado.papel,
    scope: mapeado.scope,
    jti: randomUUID(),
    iat: agora,
    nbf: agora,
    exp: agora + SSO_TTL_MAX_SEGUNDOS,
  };
  const token = assinar({ alg: chave.alg, kid: chave.kid, typ: "JWT" }, claims, chave);
  return { token, kid: chave.kid, expiraEm: new Date(claims.exp * 1000).toISOString(), claims };
}

/** Token opaco curto da sessão do BFF (nunca vai ao browser). */
export function gerarTokenSessao(): string {
  return `exs_${randomBytes(32).toString("base64url")}`;
}

/** Hash SHA-256 do token de sessão — é o que fica no banco. */
export function hashTokenSessao(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
