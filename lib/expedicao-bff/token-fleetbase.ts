/**
 * A-03b — troca pelo token curto de usuário Fleetbase (TTL 15–30 min) SÓ no
 * servidor do BFF.
 *
 * Fluxo:
 *  1. reutiliza o token ainda válido (com margem de 30 s) guardado CIFRADO em
 *     `expedicao_bff_tokens_fleetbase` para a MESMA sessão `exs_`/organização;
 *  2. senão emite uma asserção SSO Nova (`emitirAssercaoSso`, exp <= 60 s) e
 *     chama o endpoint interno de troca da zona pela origem validada (IP
 *     fixado, TLS, sem redirect), validando que o token recebido expira em
 *     900..1800 s;
 *  3. grava o token cifrado com AAD `organization_id:session_id` (AES-256-GCM)
 *     e devolve o token apenas à chamada servidor-a-servidor que o usa contra
 *     a zona — nunca em resposta ao browser, log, auditoria ou Sentry.
 *
 * Logout/rebaixamento revogam a sessão (validarSessaoSso) e a linha do token
 * (`revogarTokenFleetbaseSessao`), então a sessão antiga para de funcionar no
 * consumidor BFF imediatamente.
 */
import { z } from "zod";

import { createAdminClient } from "@/lib/supabase/admin";

import {
  carregarConexaoOrg,
  ClienteZonaIndisponivelError,
  ClienteZonaRespostaInvalidaError,
  criarClienteZona,
  origemDaConexao,
  type RespostaZona,
  type TransporteZona,
} from "./cliente-zona";
import {
  cifrarSegredo,
  decifrarSegredo,
  deBytea,
  paraBytea,
  CifraInvalidaError,
  CriptoIndisponivelError,
} from "./cripto";
import type { SessaoSsoValidada } from "./sessao";
import {
  emitirAssercaoSso,
  PapelSsoInvalidoError,
  SsoIndisponivelError,
} from "./sso";

export const FLEETBASE_TOKEN_TTL_MIN = 15 * 60;
export const FLEETBASE_TOKEN_TTL_MAX = 30 * 60;
const MARGEM_RENOVACAO_SEGUNDOS = 30;

export class TokenFleetbaseIndisponivelError extends Error {
  constructor(message = "Token curto da Expedição indisponível.") {
    super(message);
    this.name = "TokenFleetbaseIndisponivelError";
  }
}

export class TokenFleetbaseNaoAutorizadoError extends Error {
  constructor() {
    super("Credencial da Expedição não autorizada.");
    this.name = "TokenFleetbaseNaoAutorizadoError";
  }
}

interface TokenRow {
  token_cifrado: unknown;
  token_iv: unknown;
  token_tag: unknown;
  token_kid: string;
  expira_em: string;
  revogado_em: string | null;
}

const respostaTrocaSchema = z
  .object({
    token: z
      .string()
      .min(20)
      .max(4096)
      .refine((v) => !/\s/.test(v), "token com espaço"),
    expires_in: z.number().int().min(FLEETBASE_TOKEN_TTL_MIN).max(FLEETBASE_TOKEN_TTL_MAX),
  })
  .strict();

function aadToken(organizationId: string, sessionId: string): string {
  return `${organizationId}:${sessionId}`;
}

export interface TokenFleetbaseResultado {
  token: string;
  expiraEm: string;
}

export interface OpcoesObterToken {
  agoraMs?: number;
  transporte?: TransporteZona;
  resolverDns?: (host: string) => Promise<string[]>;
}

async function decifrarTokenRow(
  row: TokenRow,
  sessao: SessaoSsoValidada,
): Promise<string | null> {
  try {
    const token = decifrarSegredo(
      deBytea({
        cifrado: row.token_cifrado,
        iv: row.token_iv,
        tag: row.token_tag,
        kid: row.token_kid,
      }),
      aadToken(sessao.organizationId, sessao.id),
    );
    return token;
  } catch (erro) {
    if (erro instanceof CriptoIndisponivelError || erro instanceof CifraInvalidaError) return null;
    return null;
  }
}

export async function obterTokenFleetbase(
  sessao: SessaoSsoValidada,
  opts: OpcoesObterToken = {},
): Promise<TokenFleetbaseResultado> {
  const admin = createAdminClient();
  const agoraMs = opts.agoraMs ?? Date.now();

  if (!sessao.efemera) {
    const { data: existente, error: erroExistente } = await admin
      .from("expedicao_bff_tokens_fleetbase")
      .select("token_cifrado, token_iv, token_tag, token_kid, expira_em, revogado_em")
      .eq("organization_id", sessao.organizationId)
      .eq("session_id", sessao.id)
      .maybeSingle();
    if (erroExistente) throw new TokenFleetbaseIndisponivelError();
    const row = existente as TokenRow | null;
    if (row && row.revogado_em === null) {
      const expiraMs = new Date(row.expira_em).getTime();
      if (Number.isFinite(expiraMs) && expiraMs > agoraMs + MARGEM_RENOVACAO_SEGUNDOS * 1000) {
        const token = await decifrarTokenRow(row, sessao);
        if (token) return { token, expiraEm: row.expira_em };
      }
    }
  }

  // Mint novo token: emissor Nexus lê chave só no servidor; exchange da zona
  // recebe asserção curta e devolve token de usuário preso a company/papel.
  let assercao: string;
  try {
    assercao = emitirAssercaoSso({
      organizationId: sessao.organizationId,
      userId: sessao.userId,
      papelNexus: sessao.papel,
      companyUuid: sessao.companyUuid,
      agora: Math.floor(agoraMs / 1000),
    }).token;
  } catch (erro) {
    if (erro instanceof SsoIndisponivelError || erro instanceof PapelSsoInvalidoError) {
      throw new TokenFleetbaseIndisponivelError();
    }
    throw new TokenFleetbaseIndisponivelError();
  }

  let conexao: Awaited<ReturnType<typeof carregarConexaoOrg>>;
  try {
    conexao = await carregarConexaoOrg(sessao.organizationId, sessao.companyUuid);
  } catch {
    throw new TokenFleetbaseIndisponivelError();
  }
  let origem: string;
  try {
    origem = origemDaConexao(conexao);
  } catch {
    throw new TokenFleetbaseIndisponivelError();
  }

  let resposta: RespostaZona;
  try {
    const cliente = await criarClienteZona({
      origem,
      transporte: opts.transporte,
      resolverDns: opts.resolverDns,
    });
    resposta = await cliente.requisitar({
      method: "POST",
      caminho: "/int/v1/expedicao/sso/exchange",
      body: { assertion: assercao },
    });
  } catch (erro) {
    if (erro instanceof ClienteZonaIndisponivelError || erro instanceof ClienteZonaRespostaInvalidaError) {
      throw new TokenFleetbaseIndisponivelError();
    }
    throw new TokenFleetbaseIndisponivelError();
  }

  if (resposta.status === 401 || resposta.status === 403) {
    throw new TokenFleetbaseNaoAutorizadoError();
  }
  if (resposta.status !== 200) throw new TokenFleetbaseIndisponivelError();
  const parsed = respostaTrocaSchema.safeParse(resposta.json);
  if (!parsed.success) throw new TokenFleetbaseIndisponivelError();

  const expiraEm = new Date(agoraMs + parsed.data.expires_in * 1000).toISOString();
  // Sessão efêmera do console não tem linha em expedicao_sso_sessoes (FK de
  // session_id): o token vale só para esta requisição e nunca é persistido.
  if (sessao.efemera) return { token: parsed.data.token, expiraEm };
  let cifrado: ReturnType<typeof paraBytea>;
  try {
    cifrado = paraBytea(
      cifrarSegredo(parsed.data.token, aadToken(sessao.organizationId, sessao.id)),
    );
  } catch (erro) {
    if (erro instanceof CriptoIndisponivelError) throw new TokenFleetbaseIndisponivelError();
    throw new TokenFleetbaseIndisponivelError();
  }

  const { error: erroUpsert } = await admin
    .from("expedicao_bff_tokens_fleetbase")
    .upsert(
      {
        organization_id: sessao.organizationId,
        session_id: sessao.id,
        token_cifrado: cifrado.cifrado,
        token_iv: cifrado.iv,
        token_tag: cifrado.tag,
        token_kid: cifrado.kid,
        expira_em: expiraEm,
        revogado_em: null,
        revogado_motivo: null,
      },
      { onConflict: "session_id" },
    )
    .select("id")
    .maybeSingle();
  if (erroUpsert) throw new TokenFleetbaseIndisponivelError();

  return { token: parsed.data.token, expiraEm };
}

/** Revoga o token curto da sessão (logout/revogação). Nunca lança. */
export async function revogarTokenFleetbaseSessao(
  sessao: Pick<SessaoSsoValidada, "id" | "organizationId">,
  motivo = "logout",
): Promise<boolean> {
  const texto = motivo.trim().slice(0, 200) || "logout";
  try {
    const admin = createAdminClient();
    const { error } = await admin
      .from("expedicao_bff_tokens_fleetbase")
      .update({
        revogado_em: new Date().toISOString(),
        revogado_motivo: texto,
      })
      .eq("organization_id", sessao.organizationId)
      .eq("session_id", sessao.id)
      .is("revogado_em", null);
    return !error;
  } catch {
    return false;
  }
}
