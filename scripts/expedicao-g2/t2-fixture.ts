#!/usr/bin/env node
/* eslint-disable no-console -- CLI: imprime apenas resumo JSON sem segredo/chave/ciphertext */
/**
 * Fixture T2 (T2-READY-01, D-31) — CLI versionado no repo MIT do Nexus.
 *
 * Uso:
 *   pnpm exec tsx scripts/expedicao-g2/t2-fixture.ts aplicar
 *   pnpm exec tsx scripts/expedicao-g2/t2-fixture.ts verificar
 *   pnpm exec tsx scripts/expedicao-g2/t2-fixture.ts falha-a-desligar
 *   pnpm exec tsx scripts/expedicao-g2/t2-fixture.ts falha-a-restaurar
 *
 * Env obrigatório:
 *   G2_T2_CONFIRM=synthetic-staging     confirmação explícita de alvo sintético
 *   G2_T2_DB_URL (ou SUPABASE_DB_URL)   Postgres do staging (role com escrita)
 *   EXPEDICAO_CRED_AES_KEYS / _KID      mesmas chaves do app (lidas do ambiente)
 * Opcional: G2_ORGANIZACAO_A/B, G2_FIXTURES/--fixtures (default:
 * qa/expedicao-p1-g2/catalogo/fixtures-g2.json).
 *
 * Fail-closed: sem confirmação, sem chave válida, fora de organização com slug
 * sintético das fixtures ou sem sessão manager ativa (quando precisa semear
 * token), o script sai com código 2 e não grava nada. Nunca imprime chave,
 * plaintext, ciphertext ou token.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import {
  aplicarFixtureT2,
  definirFalhaA,
  ErroFailClosed,
  lerCompaniesFixture,
  validarAlvoSintetico,
  verificarFixtureT2,
  type CompaniesT2,
  type ConexaoExistente,
  type Cripto,
  type DadosConexaoGravacao,
  type DadosTokenGravacao,
  type OpcoesFixture,
  type OrgRef,
  type RepositorioT2,
  type TokenExistente,
} from "./t2-fixture-core";

const COMANDOS = new Set(["aplicar", "verificar", "falha-a-desligar", "falha-a-restaurar"]);
const USO =
  "uso: t2-fixture.ts <aplicar|verificar|falha-a-desligar|falha-a-restaurar> [--fixtures <arquivo>]";

function argValor(args: string[], nome: string): string | null {
  const indice = args.indexOf(nome);
  return indice >= 0 && args[indice + 1] ? args[indice + 1]! : null;
}

function codigoErro(erro: unknown): string {
  const code = (erro as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Za-z0-9_]+$/.test(code) ? code : "desconhecido";
}

function nomeErro(erro: unknown): string {
  return erro instanceof Error && /^[A-Za-z0-9_]+$/.test(erro.name) ? erro.name : "desconhecido";
}

class RepositorioPg implements RepositorioT2 {
  constructor(private readonly client: pg.Client) {}

  async executarTransacao<T>(fn: () => Promise<T>): Promise<T> {
    await this.client.query("BEGIN");
    try {
      const resultado = await fn();
      await this.client.query("COMMIT");
      return resultado;
    } catch (erro) {
      try {
        await this.client.query("ROLLBACK");
      } catch {
        // erro original prevalece
      }
      throw erro;
    }
  }

  async verificarOrgsSinteticas(
    ids: Record<OrgRef, string>,
    slugs: Record<OrgRef, string>,
  ): Promise<boolean> {
    const r = await this.client.query<{ id: string; slug: string }>(
      "select id::text as id, slug from public.organizations where id = any($1::uuid[])",
      [[ids.A, ids.B]],
    );
    if (r.rows.length !== 2) return false;
    const porId = new Map(r.rows.map((row) => [row.id, row.slug]));
    return porId.get(ids.A) === slugs.A && porId.get(ids.B) === slugs.B;
  }

  async buscarConexoes(organizationIds: string[]): Promise<ConexaoExistente[]> {
    const r = await this.client.query<{
      organization_id: string;
      company_uuid: string;
      ativa: boolean;
      credencial_cifrada: unknown;
      credencial_iv: unknown;
      credencial_tag: unknown;
      credencial_kid: string | null;
      credencial_ultimos4: string | null;
    }>(
      `select organization_id::text as organization_id, company_uuid::text as company_uuid, ativa,
              credencial_cifrada, credencial_iv, credencial_tag, credencial_kid, credencial_ultimos4
         from public.expedicao_conexoes
        where organization_id = any($1::uuid[])`,
      [organizationIds],
    );
    return r.rows.map((row) => ({
      organizationId: row.organization_id,
      companyUuid: row.company_uuid,
      ativa: row.ativa,
      credencialCifrada: row.credencial_cifrada,
      credencialIv: row.credencial_iv,
      credencialTag: row.credencial_tag,
      credencialKid: row.credencial_kid,
      credencialUltimos4: row.credencial_ultimos4,
    }));
  }

  async buscarTokens(organizationIds: string[]): Promise<TokenExistente[]> {
    const r = await this.client.query<{
      organization_id: string;
      session_id: string;
      token_cifrado: unknown;
      token_iv: unknown;
      token_tag: unknown;
      token_kid: string;
      expira_em: string | Date;
      revogado_em: string | Date | null;
    }>(
      `select organization_id::text as organization_id, session_id::text as session_id,
              token_cifrado, token_iv, token_tag, token_kid, expira_em, revogado_em
         from public.expedicao_bff_tokens_fleetbase
        where organization_id = any($1::uuid[])`,
      [organizationIds],
    );
    return r.rows.map((row) => ({
      organizationId: row.organization_id,
      sessionId: row.session_id,
      tokenCifrado: row.token_cifrado,
      tokenIv: row.token_iv,
      tokenTag: row.token_tag,
      tokenKid: row.token_kid,
      expiraEm: row.expira_em,
      revogadoEm: row.revogado_em,
    }));
  }

  async buscarSessaoAtivaManager(organizationId: string): Promise<string | null> {
    const r = await this.client.query<{ id: string }>(
      `select id::text as id
         from public.expedicao_sso_sessoes
        where organization_id = $1::uuid
          and papel = 'manager'
          and expira_em > now()
          and revogado_em is null
        order by created_at desc, id desc
        limit 1`,
      [organizationId],
    );
    return r.rows[0]?.id ?? null;
  }

  async gravarConexao(dados: DadosConexaoGravacao): Promise<void> {
    await this.client.query(
      `insert into public.expedicao_conexoes
         (organization_id, company_uuid, ativa, credencial_cifrada, credencial_iv, credencial_tag,
          credencial_kid, credencial_ultimos4, credencial_rotacionada_em)
       values ($1::uuid, $2::uuid, $3, decode($4, 'hex'), decode($5, 'hex'), decode($6, 'hex'),
               $7, $8, now())
       on conflict (organization_id) do update set
         company_uuid = excluded.company_uuid,
         ativa = excluded.ativa,
         credencial_cifrada = excluded.credencial_cifrada,
         credencial_iv = excluded.credencial_iv,
         credencial_tag = excluded.credencial_tag,
         credencial_kid = excluded.credencial_kid,
         credencial_ultimos4 = excluded.credencial_ultimos4,
         credencial_rotacionada_em = excluded.credencial_rotacionada_em,
         updated_at = now()`,
      [
        dados.organizationId,
        dados.companyUuid,
        dados.ativa,
        dados.cifrado.toString("hex"),
        dados.iv.toString("hex"),
        dados.tag.toString("hex"),
        dados.kid,
        dados.ultimos4,
      ],
    );
  }

  async gravarToken(dados: DadosTokenGravacao): Promise<void> {
    await this.client.query(
      `insert into public.expedicao_bff_tokens_fleetbase
         (organization_id, session_id, token_cifrado, token_iv, token_tag, token_kid,
          expira_em, created_at, updated_at)
       values ($1::uuid, $2::uuid, decode($3, 'hex'), decode($4, 'hex'), decode($5, 'hex'),
               $6, now() + ($7::int * interval '1 second'), now(), now())
       on conflict (session_id) do update set
         organization_id = excluded.organization_id,
         token_cifrado = excluded.token_cifrado,
         token_iv = excluded.token_iv,
         token_tag = excluded.token_tag,
         token_kid = excluded.token_kid,
         expira_em = excluded.expira_em,
         created_at = now(),
         updated_at = now(),
         revogado_em = null,
         revogado_motivo = null`,
      [
        dados.organizationId,
        dados.sessionId,
        dados.cifrado.toString("hex"),
        dados.iv.toString("hex"),
        dados.tag.toString("hex"),
        dados.kid,
        dados.expiraEmSegundos,
      ],
    );
  }

  async definirConexaoAtiva(organizationId: string, ativa: boolean): Promise<number> {
    const r = await this.client.query(
      "update public.expedicao_conexoes set ativa = $2, updated_at = now() where organization_id = $1::uuid",
      [organizationId, ativa],
    );
    return r.rowCount ?? 0;
  }

  async buscarAtiva(organizationId: string): Promise<boolean | null> {
    const r = await this.client.query<{ ativa: boolean }>(
      "select ativa from public.expedicao_conexoes where organization_id = $1::uuid",
      [organizationId],
    );
    return r.rows[0]?.ativa ?? null;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const comando = args[0] ?? "";
  if (!COMANDOS.has(comando)) {
    console.error(USO);
    process.exit(2);
  }

  let alvo: { url: string; orgs: Record<OrgRef, string> };
  try {
    alvo = validarAlvoSintetico(process.env);
  } catch (erro) {
    console.error(
      `fail-closed: ${erro instanceof ErroFailClosed ? erro.message : "ambiente recusado"}`,
    );
    process.exit(2);
  }

  let companies: CompaniesT2;
  try {
    const caminhoInformado = argValor(args, "--fixtures") || process.env.G2_FIXTURES;
    let caminho = caminhoInformado;
    if (!caminho) {
      const aqui = dirname(fileURLToPath(import.meta.url));
      caminho = resolve(aqui, "../../qa/expedicao-p1-g2/catalogo/fixtures-g2.json");
    }
    companies = lerCompaniesFixture(JSON.parse(readFileSync(resolve(caminho), "utf8")) as unknown);
  } catch (erro) {
    console.error(
      `fail-closed: ${
        erro instanceof ErroFailClosed
          ? erro.message
          : `fixtures indisponiveis (tipo=${nomeErro(erro)})`
      }`,
    );
    process.exit(2);
  }

  let cripto: Cripto;
  try {
    const mod = await import("@/lib/expedicao-bff/cripto");
    if (!mod.cifraDisponivel()) {
      throw new ErroFailClosed("EXPEDICAO_CRED_AES_KEYS/KID ausentes ou invalidos");
    }
    cripto = mod;
  } catch (erro) {
    console.error(
      `fail-closed: ${
        erro instanceof ErroFailClosed
          ? erro.message
          : `cripto/ambiente indisponivel para carregar as chaves (tipo=${nomeErro(erro)})`
      }`,
    );
    process.exit(2);
  }

  const client = new pg.Client({
    connectionString: alvo.url,
    connectionTimeoutMillis: 15_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
  } catch (erro) {
    console.error(`fail-closed: falha ao conectar no banco (codigo=${codigoErro(erro)})`);
    process.exit(2);
  }

  try {
    const repo = new RepositorioPg(client);
    const opts: OpcoesFixture = { orgs: alvo.orgs, companies, cripto };
    let resumo: unknown;
    if (comando === "aplicar") resumo = await aplicarFixtureT2(repo, opts);
    else if (comando === "verificar") resumo = await verificarFixtureT2(repo, opts);
    else resumo = await definirFalhaA(repo, opts, comando === "falha-a-restaurar");
    console.log(JSON.stringify(resumo));
  } catch (erro) {
    console.error(
      `fail-closed: ${
        erro instanceof ErroFailClosed
          ? erro.message
          : `erro em ${comando} (codigo=${codigoErro(erro)})`
      }`,
    );
    process.exitCode = 2;
  } finally {
    await client.end().catch(() => undefined);
  }
}

void main();
