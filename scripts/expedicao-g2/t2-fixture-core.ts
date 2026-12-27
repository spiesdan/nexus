/**
 * Fixture T2 (T2-READY-01, D-31) — regras e planejamento do seed sintético.
 *
 * Este módulo não lê ambiente nem abre banco no topo: o CLI (t2-fixture.ts)
 * valida a confirmação explícita de alvo sintético antes de carregar
 * `lib/expedicao-bff/cripto.ts` (que importa `lib/env`) e conectar no Postgres.
 *
 * Semeia, de forma idempotente:
 *  - `expedicao_conexoes` de A e B com credencial sintética cifrada
 *    (AES-256-GCM, AAD = organization_id, kid ativo preenchido);
 *  - `expedicao_bff_tokens_fleetbase` cifrado (AAD = organization_id:session_id)
 *    para a sessão manager ativa de B; em A mantém o token válido existente e
 *    só semeia se não houver nenhum (D-30/D-31).
 *
 * Nunca imprime chave, plaintext, ciphertext ou token. O resumo só tem
 * presença/booleanos.
 */
export type OrgRef = "A" | "B";
export const ORGS: readonly OrgRef[] = ["A", "B"] as const;

export const SCHEMA = "g2-t2-fixture-v1";
export const CONFIRMACAO_STAGING = "synthetic-staging";

export const ORG_IDS_PADRAO: Record<OrgRef, string> = {
  A: "0a000000-0000-4000-8000-000000000001",
  B: "0b000000-0000-4000-8000-000000000002",
};

export const SLUGS_SINTETICOS: Record<OrgRef, string> = {
  A: "org-sintetica-a",
  B: "org-sintetica-b",
};

/** Valores 100% sintéticos (prefixo SYNTH), nunca credenciais reais. */
export const CREDENCIAL_SINTETICA: Record<OrgRef, string> = {
  A: "SYNTH-G2-CRED-A-0001",
  B: "SYNTH-G2-CRED-B-0002",
};

export const TOKEN_FLEETBASE_SINTETICO: Record<OrgRef, string> = {
  A: "SYNTH-G2-FLB-TOKEN-A-MANAGER-0001",
  B: "SYNTH-G2-FLB-TOKEN-B-MANAGER-0002",
};

export const TOKEN_TTL_SEGUNDOS = 20 * 60;
export const MARGEM_RENOVACAO_SEGUNDOS = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ErroFailClosed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErroFailClosed";
  }
}

export interface Segredo {
  cifra: Buffer;
  iv: Buffer;
  tag: Buffer;
  kid: string;
}

export interface Cripto {
  cifrarSegredo(plaintext: string, aad: string): Segredo;
  decifrarSegredo(segredo: Segredo, aad: string): string;
  deBytea(linha: { cifrado: unknown; iv: unknown; tag: unknown; kid: string }): Segredo;
  ultimos4(plaintext: string): string;
  kidAtivo(): string;
}

export interface CompanySintetica {
  companyUuid: string;
  slug: string;
}

export type CompaniesT2 = Record<OrgRef, CompanySintetica>;

export interface ConexaoExistente {
  organizationId: string;
  companyUuid: string;
  ativa: boolean;
  credencialCifrada: unknown;
  credencialIv: unknown;
  credencialTag: unknown;
  credencialKid: string | null;
  credencialUltimos4: string | null;
}

export interface TokenExistente {
  organizationId: string;
  sessionId: string;
  tokenCifrado: unknown;
  tokenIv: unknown;
  tokenTag: unknown;
  tokenKid: string;
  expiraEm: string | Date;
  revogadoEm: string | Date | null;
}

export interface DadosConexaoGravacao {
  organizationId: string;
  companyUuid: string;
  ativa: boolean;
  cifrado: Buffer;
  iv: Buffer;
  tag: Buffer;
  kid: string;
  ultimos4: string;
}

export interface DadosTokenGravacao {
  organizationId: string;
  sessionId: string;
  cifrado: Buffer;
  iv: Buffer;
  tag: Buffer;
  kid: string;
  expiraEmSegundos: number;
}

export interface RepositorioT2 {
  executarTransacao<T>(fn: () => Promise<T>): Promise<T>;
  verificarOrgsSinteticas(
    ids: Record<OrgRef, string>,
    slugs: Record<OrgRef, string>,
  ): Promise<boolean>;
  buscarConexoes(organizationIds: string[]): Promise<ConexaoExistente[]>;
  buscarTokens(organizationIds: string[]): Promise<TokenExistente[]>;
  buscarSessaoAtivaManager(organizationId: string): Promise<string | null>;
  gravarConexao(dados: DadosConexaoGravacao): Promise<void>;
  gravarToken(dados: DadosTokenGravacao): Promise<void>;
  definirConexaoAtiva(organizationId: string, ativa: boolean): Promise<number>;
  buscarAtiva(organizationId: string): Promise<boolean | null>;
}

export interface OpcoesFixture {
  orgs: Record<OrgRef, string>;
  companies: CompaniesT2;
  cripto: Cripto;
  agora?: () => Date;
}

export interface ResumoAplicar {
  schema: typeof SCHEMA;
  modo: "aplicar";
  ok: true;
  orgs: Record<OrgRef, { credencial_cifrada: true; kid_preenchido: boolean; atualizada: boolean }>;
  tokens_fleetbase: Record<OrgRef, { presente: boolean; atualizado: boolean }>;
  b_ativa: boolean;
}

export interface ResumoVerificar {
  schema: typeof SCHEMA;
  modo: "verificar";
  ok: boolean;
  orgs: Record<
    OrgRef,
    {
      credencial_cifrada: boolean;
      credencial_decifra_aad_org: boolean;
      aad_cruzado_nao_decifra: boolean;
      kid_preenchido: boolean;
    }
  >;
  tokens_fleetbase: Record<OrgRef, { presente_valido: boolean }>;
  b_ativa: boolean;
}

export interface ResumoFalhaA {
  schema: typeof SCHEMA;
  modo: "falha-a";
  ok: true;
  acao: "desligar" | "restaurar";
  org: "A";
  ativa: boolean;
  b_ativa: boolean;
}

/**
 * Valida a confirmação explícita de alvo sintético e devolve a URL do banco.
 * Mensagens de erro nunca incluem a URL (que pode conter senha).
 */
export function validarAlvoSintetico(env: Record<string, string | undefined>): {
  url: string;
  orgs: Record<OrgRef, string>;
} {
  if (env.G2_T2_CONFIRM !== CONFIRMACAO_STAGING) {
    throw new ErroFailClosed(
      `confirmacao explicita ausente: defina G2_T2_CONFIRM=${CONFIRMACAO_STAGING} para alvo sintetico`,
    );
  }
  const url = (env.G2_T2_DB_URL || env.SUPABASE_DB_URL || "").trim();
  if (!url) {
    throw new ErroFailClosed("G2_T2_DB_URL (ou SUPABASE_DB_URL) ausente");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ErroFailClosed("URL do banco invalida");
  }
  if (!/^postgres(?:ql)?:$/.test(parsed.protocol) || !parsed.hostname) {
    throw new ErroFailClosed("URL do banco invalida");
  }

  const a = (env.G2_ORGANIZACAO_A || ORG_IDS_PADRAO.A).trim();
  const b = (env.G2_ORGANIZACAO_B || ORG_IDS_PADRAO.B).trim();
  if (!UUID_RE.test(a) || !UUID_RE.test(b)) {
    throw new ErroFailClosed("G2_ORGANIZACAO_A/B invalido (esperado UUID)");
  }
  if (a === b) {
    throw new ErroFailClosed("organizacoes A e B nao podem ser a mesma");
  }

  return { url, orgs: { A: a, B: b } };
}

/** Lê companies A/B das fixtures versionadas (fixtures-g2.json). */
export function lerCompaniesFixture(bruto: unknown): CompaniesT2 {
  const companies = (bruto as { companies?: unknown } | null)?.companies;
  if (!Array.isArray(companies)) {
    throw new ErroFailClosed("fixtures sem lista companies");
  }
  const pick = (ref: OrgRef): CompanySintetica => {
    const item = companies.find(
      (c) => c !== null && typeof c === "object" && (c as { ref?: unknown }).ref === ref,
    ) as { company_uuid?: unknown; slug?: unknown } | undefined;
    const companyUuid = typeof item?.company_uuid === "string" ? item.company_uuid : "";
    const slug = typeof item?.slug === "string" ? item.slug : "";
    if (!UUID_RE.test(companyUuid) || !slug) {
      throw new ErroFailClosed(`fixture da company ${ref} invalida`);
    }
    if (!/sintetic/i.test(slug)) {
      throw new ErroFailClosed(`fixture da company ${ref} nao parece sintetica`);
    }
    return { companyUuid, slug };
  };
  return { A: pick("A"), B: pick("B") };
}

function tentarDecifrar(
  cripto: Cripto,
  material: { cifrado: unknown; iv: unknown; tag: unknown; kid: string },
  aad: string,
): string | null {
  try {
    return cripto.decifrarSegredo(cripto.deBytea(material), aad);
  } catch {
    return null;
  }
}

function credencialValida(
  cripto: Cripto,
  row: ConexaoExistente,
  orgId: string,
  esperado: string,
): boolean {
  if (!row.credencialKid || !row.credencialUltimos4) return false;
  if (row.credencialKid !== cripto.kidAtivo()) return false;
  if (cripto.ultimos4(esperado) !== row.credencialUltimos4) return false;
  const plain = tentarDecifrar(
    cripto,
    {
      cifrado: row.credencialCifrada,
      iv: row.credencialIv,
      tag: row.credencialTag,
      kid: row.credencialKid,
    },
    orgId,
  );
  return plain === esperado;
}

function paraMs(valor: string | Date): number {
  return valor instanceof Date ? valor.getTime() : Date.parse(valor);
}

function tokenValido(
  cripto: Cripto,
  row: TokenExistente,
  orgId: string,
  sessionId: string,
  esperado: string | null,
  agoraMs: number,
): boolean {
  if (row.revogadoEm !== null) return false;
  if (row.tokenKid !== cripto.kidAtivo()) return false;
  const expiraMs = paraMs(row.expiraEm);
  if (!Number.isFinite(expiraMs) || expiraMs <= agoraMs + MARGEM_RENOVACAO_SEGUNDOS * 1000) {
    return false;
  }
  const plain = tentarDecifrar(
    cripto,
    {
      cifrado: row.tokenCifrado,
      iv: row.tokenIv,
      tag: row.tokenTag,
      kid: row.tokenKid,
    },
    `${orgId}:${sessionId}`,
  );
  if (plain === null || plain.length === 0) return false;
  return esperado === null ? true : plain === esperado;
}

/**
 * Aplica o fixture T2 de forma idempotente e transacional. Fail-closed: se as
 * organizações A/B não tiverem os slugs sintéticos das fixtures, ou se faltar
 * sessão manager ativa para semear token, nada é gravado.
 */
export async function aplicarFixtureT2(
  repo: RepositorioT2,
  opts: OpcoesFixture,
): Promise<ResumoAplicar> {
  const agora = opts.agora ?? (() => new Date());

  return repo.executarTransacao(async () => {
    const orgsOk = await repo.verificarOrgsSinteticas(opts.orgs, {
      A: opts.companies.A.slug,
      B: opts.companies.B.slug,
    });
    if (!orgsOk) {
      throw new ErroFailClosed(
        "alvo nao parece staging sintetico: organizacoes A/B com slugs sinteticos ausentes",
      );
    }

    const orgIds = [opts.orgs.A, opts.orgs.B];
    const conexoes = await repo.buscarConexoes(orgIds);
    const tokens = await repo.buscarTokens(orgIds);
    const agoraMs = agora().getTime();

    const plano = ORGS.map((ref) => {
      const orgId = opts.orgs[ref];
      const company = opts.companies[ref];
      const credencialPlain = CREDENCIAL_SINTETICA[ref];
      const existente = conexoes.find((c) => c.organizationId === orgId);
      const credencialOk =
        existente !== undefined &&
        existente.ativa === true &&
        existente.companyUuid === company.companyUuid &&
        credencialValida(opts.cripto, existente, orgId, credencialPlain);

      const tokensOrg = tokens.filter((t) => t.organizationId === orgId);
      // A mantém o token válido existente (qualquer plaintext cifrado que
      // decifre com AAD org:session); B precisa do token sintético do fixture.
      const tokenOk =
        ref === "A"
          ? tokensOrg.some((t) => tokenValido(opts.cripto, t, orgId, t.sessionId, null, agoraMs))
          : tokensOrg.some((t) =>
              tokenValido(
                opts.cripto,
                t,
                orgId,
                t.sessionId,
                TOKEN_FLEETBASE_SINTETICO[ref],
                agoraMs,
              ),
            );

      return { ref, orgId, company, credencialPlain, credencialOk, tokenOk };
    });

    // Resolve sessões que faltam ANTES de qualquer escrita (fail-closed).
    const sessoes = new Map<OrgRef, string | null>();
    for (const item of plano) {
      if (!item.tokenOk) {
        const sessaoId = await repo.buscarSessaoAtivaManager(item.orgId);
        if (!sessaoId) {
          throw new ErroFailClosed(
            `sessao manager ativa de ${item.ref} ausente; rode o seed de sessoes do staging antes`,
          );
        }
        sessoes.set(item.ref, sessaoId);
      }
    }

    const resumo: ResumoAplicar = {
      schema: SCHEMA,
      modo: "aplicar",
      ok: true,
      orgs: {
        A: { credencial_cifrada: true, kid_preenchido: false, atualizada: false },
        B: { credencial_cifrada: true, kid_preenchido: false, atualizada: false },
      },
      tokens_fleetbase: {
        A: { presente: false, atualizado: false },
        B: { presente: false, atualizado: false },
      },
      b_ativa: false,
    };

    for (const item of plano) {
      let conexaoAtualizada = false;
      if (!item.credencialOk) {
        const segredo = opts.cripto.cifrarSegredo(item.credencialPlain, item.orgId);
        await repo.gravarConexao({
          organizationId: item.orgId,
          companyUuid: item.company.companyUuid,
          ativa: true,
          cifrado: segredo.cifra,
          iv: segredo.iv,
          tag: segredo.tag,
          kid: segredo.kid,
          ultimos4: opts.cripto.ultimos4(item.credencialPlain),
        });
        conexaoAtualizada = true;
      }
      resumo.orgs[item.ref] = {
        credencial_cifrada: true,
        kid_preenchido: opts.cripto.kidAtivo().length > 0,
        atualizada: conexaoAtualizada,
      };

      let tokenAtualizado = false;
      if (!item.tokenOk) {
        const sessaoId = sessoes.get(item.ref);
        if (!sessaoId) {
          throw new ErroFailClosed(`sessao manager ativa de ${item.ref} ausente`);
        }
        const plain = TOKEN_FLEETBASE_SINTETICO[item.ref];
        const segredo = opts.cripto.cifrarSegredo(plain, `${item.orgId}:${sessaoId}`);
        await repo.gravarToken({
          organizationId: item.orgId,
          sessionId: sessaoId,
          cifrado: segredo.cifra,
          iv: segredo.iv,
          tag: segredo.tag,
          kid: segredo.kid,
          expiraEmSegundos: TOKEN_TTL_SEGUNDOS,
        });
        tokenAtualizado = true;
      }
      resumo.tokens_fleetbase[item.ref] = { presente: true, atualizado: tokenAtualizado };
    }

    const bAtiva = await repo.buscarAtiva(opts.orgs.B);
    if (bAtiva !== true) {
      throw new ErroFailClosed("conexao de B nao ficou ativa");
    }
    resumo.b_ativa = true;

    return resumo;
  });
}

/** Leitura de presença (sem escrita, sem segredo/ciphertext no resumo). */
export async function verificarFixtureT2(
  repo: RepositorioT2,
  opts: OpcoesFixture,
): Promise<ResumoVerificar> {
  const agora = opts.agora ?? (() => new Date());
  const orgsOk = await repo.verificarOrgsSinteticas(opts.orgs, {
    A: opts.companies.A.slug,
    B: opts.companies.B.slug,
  });
  if (!orgsOk) {
    throw new ErroFailClosed(
      "alvo nao parece staging sintetico: organizacoes A/B com slugs sinteticos ausentes",
    );
  }

  const orgIds = [opts.orgs.A, opts.orgs.B];
  const conexoes = await repo.buscarConexoes(orgIds);
  const tokens = await repo.buscarTokens(orgIds);
  const agoraMs = agora().getTime();

  const resumo: ResumoVerificar = {
    schema: SCHEMA,
    modo: "verificar",
    ok: false,
    orgs: {
      A: {
        credencial_cifrada: false,
        credencial_decifra_aad_org: false,
        aad_cruzado_nao_decifra: false,
        kid_preenchido: false,
      },
      B: {
        credencial_cifrada: false,
        credencial_decifra_aad_org: false,
        aad_cruzado_nao_decifra: false,
        kid_preenchido: false,
      },
    },
    tokens_fleetbase: { A: { presente_valido: false }, B: { presente_valido: false } },
    b_ativa: (await repo.buscarAtiva(opts.orgs.B)) === true,
  };

  for (const ref of ORGS) {
    const orgId = opts.orgs[ref];
    const outroOrgId = ref === "A" ? opts.orgs.B : opts.orgs.A;
    const conexao = conexoes.find((c) => c.organizationId === orgId);
    const plaintextEsperado = CREDENCIAL_SINTETICA[ref];
    const oferece = conexao
      ? {
          cifrado: conexao.credencialCifrada,
          iv: conexao.credencialIv,
          tag: conexao.credencialTag,
          kid: conexao.credencialKid ?? "",
        }
      : null;
    const decifrado =
      conexao && oferece && conexao.credencialKid && conexao.credencialUltimos4
        ? tentarDecifrar(opts.cripto, oferece, orgId)
        : null;
    const cruzado = conexao && oferece ? tentarDecifrar(opts.cripto, oferece, outroOrgId) : null;

    resumo.orgs[ref] = {
      credencial_cifrada: decifrado !== null,
      credencial_decifra_aad_org: decifrado === plaintextEsperado,
      aad_cruzado_nao_decifra: conexao !== undefined && decifrado !== null && cruzado === null,
      kid_preenchido: Boolean(conexao?.credencialKid && conexao.credencialKid.length > 0),
    };

    const tokenValidoPresente = tokens.some(
      (t) =>
        t.organizationId === orgId &&
        tokenValido(opts.cripto, t, orgId, t.sessionId, null, agoraMs),
    );
    resumo.tokens_fleetbase[ref] = { presente_valido: tokenValidoPresente };
  }

  resumo.ok =
    resumo.b_ativa &&
    ORGS.every(
      (ref) =>
        resumo.orgs[ref].credencial_cifrada &&
        resumo.orgs[ref].credencial_decifra_aad_org &&
        resumo.orgs[ref].aad_cruzado_nao_decifra &&
        resumo.orgs[ref].kid_preenchido &&
        resumo.tokens_fleetbase[ref].presente_valido,
    );

  return resumo;
}

/**
 * Gatilho de injeção de falha em A: liga/desliga SÓ a conexão da org A
 * (`expedicao_conexoes.ativa`) e confere que B continua ativa.
 */
export async function definirFalhaA(
  repo: RepositorioT2,
  opts: Pick<OpcoesFixture, "orgs" | "companies">,
  ativa: boolean,
): Promise<ResumoFalhaA> {
  return repo.executarTransacao(async () => {
    const orgsOk = await repo.verificarOrgsSinteticas(opts.orgs, {
      A: opts.companies.A.slug,
      B: opts.companies.B.slug,
    });
    if (!orgsOk) {
      throw new ErroFailClosed(
        "alvo nao parece staging sintetico: organizacoes A/B com slugs sinteticos ausentes",
      );
    }
    const alteradas = await repo.definirConexaoAtiva(opts.orgs.A, ativa);
    if (alteradas !== 1) {
      throw new ErroFailClosed("conexao sintetica de A ausente");
    }
    const bAtiva = await repo.buscarAtiva(opts.orgs.B);
    if (bAtiva !== true) {
      throw new ErroFailClosed("conexao de B nao esta ativa; falha de A nao deve afetar B");
    }
    return {
      schema: SCHEMA,
      modo: "falha-a",
      ok: true,
      acao: ativa ? "restaurar" : "desligar",
      org: "A",
      ativa,
      b_ativa: bAtiva,
    };
  });
}
