import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  aplicarFixtureT2,
  CREDENCIAL_SINTETICA,
  definirFalhaA,
  ErroFailClosed,
  lerCompaniesFixture,
  ORG_IDS_PADRAO,
  SCHEMA,
  TOKEN_FLEETBASE_SINTETICO,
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

const CHAVE_V1_B64 = Buffer.alloc(32, 7).toString("base64");

class FakeRepo implements RepositorioT2 {
  orgs = new Map<string, string>([
    [ORG_IDS_PADRAO.A, "org-sintetica-a"],
    [ORG_IDS_PADRAO.B, "org-sintetica-b"],
  ]);
  conexoes = new Map<string, ConexaoExistente>();
  tokens: TokenExistente[] = [];
  sessoes = new Map<string, string>([
    [ORG_IDS_PADRAO.A, "11111111-1111-4111-8111-111111111111"],
    [ORG_IDS_PADRAO.B, "22222222-2222-4222-8222-222222222222"],
  ]);
  conexoesAtualizadas: string[] = [];
  escritas = 0;
  agora = new Date("2026-12-27T18:00:00Z");

  async executarTransacao<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }

  async verificarOrgsSinteticas(
    ids: Record<OrgRef, string>,
    slugs: Record<OrgRef, string>,
  ): Promise<boolean> {
    return ids.A !== ids.B && this.orgs.get(ids.A) === slugs.A && this.orgs.get(ids.B) === slugs.B;
  }

  async buscarConexoes(ids: string[]): Promise<ConexaoExistente[]> {
    return ids
      .map((id) => this.conexoes.get(id))
      .filter((c): c is ConexaoExistente => c !== undefined);
  }

  async buscarTokens(ids: string[]): Promise<TokenExistente[]> {
    return this.tokens.filter((t) => ids.includes(t.organizationId));
  }

  async buscarSessaoAtivaManager(orgId: string): Promise<string | null> {
    return this.sessoes.get(orgId) ?? null;
  }

  async gravarConexao(dados: DadosConexaoGravacao): Promise<void> {
    this.escritas += 1;
    this.conexoes.set(dados.organizationId, {
      organizationId: dados.organizationId,
      companyUuid: dados.companyUuid,
      ativa: dados.ativa,
      credencialCifrada: Buffer.from(dados.cifrado),
      credencialIv: Buffer.from(dados.iv),
      credencialTag: Buffer.from(dados.tag),
      credencialKid: dados.kid,
      credencialUltimos4: dados.ultimos4,
    });
  }

  async gravarToken(dados: DadosTokenGravacao): Promise<void> {
    this.escritas += 1;
    const linha: TokenExistente = {
      organizationId: dados.organizationId,
      sessionId: dados.sessionId,
      tokenCifrado: Buffer.from(dados.cifrado),
      tokenIv: Buffer.from(dados.iv),
      tokenTag: Buffer.from(dados.tag),
      tokenKid: dados.kid,
      expiraEm: new Date(this.agora.getTime() + dados.expiraEmSegundos * 1000),
      revogadoEm: null,
    };
    const indice = this.tokens.findIndex((t) => t.sessionId === dados.sessionId);
    if (indice >= 0) this.tokens[indice] = linha;
    else this.tokens.push(linha);
  }

  async definirConexaoAtiva(organizationId: string, ativa: boolean): Promise<number> {
    this.conexoesAtualizadas.push(organizationId);
    const atual = this.conexoes.get(organizationId);
    if (!atual) return 0;
    this.conexoes.set(organizationId, { ...atual, ativa });
    return 1;
  }

  async buscarAtiva(organizationId: string): Promise<boolean | null> {
    return this.conexoes.get(organizationId)?.ativa ?? null;
  }
}

let cripto: Cripto;

beforeEach(async () => {
  vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE_V1_B64 }));
  vi.stubEnv("EXPEDICAO_CRED_AES_KID", "v1");
  vi.resetModules();
  cripto = await import("@/lib/expedicao-bff/cripto");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

function companiesFixture(): CompaniesT2 {
  const caminho = resolve(process.cwd(), "qa/expedicao-p1-g2/catalogo/fixtures-g2.json");
  return lerCompaniesFixture(JSON.parse(readFileSync(caminho, "utf8")) as unknown);
}

function opcoes(repo: FakeRepo): OpcoesFixture {
  return {
    orgs: { ...ORG_IDS_PADRAO },
    companies: companiesFixture(),
    cripto,
    agora: () => repo.agora,
  };
}

function materialConexao(row: ConexaoExistente) {
  return cripto.deBytea({
    cifrado: row.credencialCifrada,
    iv: row.credencialIv,
    tag: row.credencialTag,
    kid: row.credencialKid ?? "",
  });
}

function materialToken(row: TokenExistente) {
  return cripto.deBytea({
    cifrado: row.tokenCifrado,
    iv: row.tokenIv,
    tag: row.tokenTag,
    kid: row.tokenKid,
  });
}

describe("fixture T2 (T2-READY-01, D-31)", () => {
  it("recusa ambiente sem confirmação explícita de alvo sintético e não vaza senha da URL", () => {
    expect(() => validarAlvoSintetico({})).toThrow(ErroFailClosed);
    expect(() =>
      validarAlvoSintetico({
        G2_T2_CONFIRM: "producao",
        G2_T2_DB_URL: "postgresql://u:senha-super-secreta@localhost:5432/postgres",
      }),
    ).toThrow(/confirmacao/);
    expect(() => validarAlvoSintetico({ G2_T2_CONFIRM: "synthetic-staging" })).toThrow(
      /G2_T2_DB_URL/,
    );

    let mensagem = "";
    try {
      validarAlvoSintetico({
        G2_T2_CONFIRM: "synthetic-staging",
        G2_T2_DB_URL: "postgresql://u:senha-super-secreta@[invalida",
      });
    } catch (erro) {
      mensagem = erro instanceof Error ? erro.message : String(erro);
    }
    expect(mensagem).toContain("URL do banco invalida");
    expect(mensagem).not.toContain("senha-super-secreta");

    const ok = validarAlvoSintetico({
      G2_T2_CONFIRM: "synthetic-staging",
      G2_T2_DB_URL: "postgresql://u:senha@127.0.0.1:5432/postgres",
    });
    expect(ok.orgs).toEqual(ORG_IDS_PADRAO);
  });

  it("semeia credencial A/B com AAD=org e token Fleetbase A/B com AAD=org:sessão usando a cifra real", async () => {
    const repo = new FakeRepo();
    const resumo = await aplicarFixtureT2(repo, opcoes(repo));

    expect(resumo.schema).toBe(SCHEMA);
    expect(resumo.ok).toBe(true);
    expect(resumo.orgs.A).toEqual({
      credencial_cifrada: true,
      kid_preenchido: true,
      atualizada: true,
    });
    expect(resumo.orgs.B.credencial_cifrada).toBe(true);
    expect(resumo.tokens_fleetbase).toEqual({
      A: { presente: true, atualizado: true },
      B: { presente: true, atualizado: true },
    });
    expect(resumo.b_ativa).toBe(true);

    const conexaoA = repo.conexoes.get(ORG_IDS_PADRAO.A)!;
    const conexaoB = repo.conexoes.get(ORG_IDS_PADRAO.B)!;
    expect(conexaoA.credencialKid).toBe("v1");
    expect(conexaoB.credencialKid).toBe("v1");
    expect(conexaoA.credencialUltimos4).toBe("0001");
    expect(conexaoB.credencialUltimos4).toBe("0002");

    // Round-trip com o helper real: AAD=organization_id.
    expect(cripto.decifrarSegredo(materialConexao(conexaoA), ORG_IDS_PADRAO.A)).toBe(
      CREDENCIAL_SINTETICA.A,
    );
    expect(cripto.decifrarSegredo(materialConexao(conexaoB), ORG_IDS_PADRAO.B)).toBe(
      CREDENCIAL_SINTETICA.B,
    );
    // AAD de outra org NÃO decifra.
    expect(() => cripto.decifrarSegredo(materialConexao(conexaoA), ORG_IDS_PADRAO.B)).toThrow();
    expect(() => cripto.decifrarSegredo(materialConexao(conexaoB), ORG_IDS_PADRAO.A)).toThrow();

    const tokenA = repo.tokens.find((t) => t.organizationId === ORG_IDS_PADRAO.A)!;
    const tokenB = repo.tokens.find((t) => t.organizationId === ORG_IDS_PADRAO.B)!;
    expect(tokenA.tokenKid).toBe("v1");
    expect(tokenB.tokenKid).toBe("v1");
    expect(
      cripto.decifrarSegredo(materialToken(tokenA), `${ORG_IDS_PADRAO.A}:${tokenA.sessionId}`),
    ).toBe(TOKEN_FLEETBASE_SINTETICO.A);
    expect(
      cripto.decifrarSegredo(materialToken(tokenB), `${ORG_IDS_PADRAO.B}:${tokenB.sessionId}`),
    ).toBe(TOKEN_FLEETBASE_SINTETICO.B);
    expect(() =>
      cripto.decifrarSegredo(materialToken(tokenB), `${ORG_IDS_PADRAO.A}:${tokenB.sessionId}`),
    ).toThrow();

    // Resumo não pode conter segredo, chave nem ciphertext.
    const texto = JSON.stringify(resumo);
    for (const proibido of [
      CREDENCIAL_SINTETICA.A,
      CREDENCIAL_SINTETICA.B,
      TOKEN_FLEETBASE_SINTETICO.A,
      TOKEN_FLEETBASE_SINTETICO.B,
      CHAVE_V1_B64,
      (conexaoA.credencialCifrada as Buffer).toString("hex"),
      (tokenB.tokenCifrado as Buffer).toString("hex"),
    ]) {
      expect(texto).not.toContain(proibido);
    }
  });

  it("é idempotente: segunda execução não grava e mantém ciphertext byte a byte", async () => {
    const repo = new FakeRepo();
    const opts = opcoes(repo);
    await aplicarFixtureT2(repo, opts);
    expect(repo.escritas).toBe(4);

    const antesA = repo.conexoes.get(ORG_IDS_PADRAO.A)!;
    const antesB = repo.conexoes.get(ORG_IDS_PADRAO.B)!;
    const tokensAntes = repo.tokens.map((t) => ({
      sessionId: t.sessionId,
      cifra: (t.tokenCifrado as Buffer).toString("hex"),
    }));

    const resumo2 = await aplicarFixtureT2(repo, opts);
    expect(repo.escritas).toBe(4);
    expect(resumo2.orgs.A.atualizada).toBe(false);
    expect(resumo2.orgs.B.atualizada).toBe(false);
    expect(resumo2.tokens_fleetbase).toEqual({
      A: { presente: true, atualizado: false },
      B: { presente: true, atualizado: false },
    });

    const depoisA = repo.conexoes.get(ORG_IDS_PADRAO.A)!;
    const depoisB = repo.conexoes.get(ORG_IDS_PADRAO.B)!;
    expect((depoisA.credencialCifrada as Buffer).equals(antesA.credencialCifrada as Buffer)).toBe(
      true,
    );
    expect((depoisB.credencialCifrada as Buffer).equals(antesB.credencialCifrada as Buffer)).toBe(
      true,
    );
    expect(
      repo.tokens.map((t) => ({
        sessionId: t.sessionId,
        cifra: (t.tokenCifrado as Buffer).toString("hex"),
      })),
    ).toEqual(tokensAntes);
  });

  it("A mantém o token Fleetbase válido que já tem e B recebe o token cifrado", async () => {
    const repo = new FakeRepo();
    const opts = opcoes(repo);
    await aplicarFixtureT2(repo, opts);

    // A ganha um token próprio (plaintext diferente do fixture) e B fica sem token.
    const tokenA = repo.tokens.find((t) => t.organizationId === ORG_IDS_PADRAO.A)!;
    const segredoA = cripto.cifrarSegredo(
      "TOKEN-PROPRIO-DE-A-9999",
      `${ORG_IDS_PADRAO.A}:${tokenA.sessionId}`,
    );
    repo.tokens = repo.tokens
      .filter((t) => t.organizationId !== ORG_IDS_PADRAO.B)
      .map((t) =>
        t.sessionId === tokenA.sessionId
          ? {
              ...t,
              tokenCifrado: segredoA.cifra,
              tokenIv: segredoA.iv,
              tokenTag: segredoA.tag,
              tokenKid: segredoA.kid,
            }
          : t,
      );
    const escritasAntes = repo.escritas;

    const resumo = await aplicarFixtureT2(repo, opts);
    expect(repo.escritas).toBe(escritasAntes + 1);
    expect(resumo.tokens_fleetbase.A.atualizado).toBe(false);
    expect(resumo.tokens_fleetbase.B.atualizado).toBe(true);
    expect(resumo.orgs.A.atualizada).toBe(false);
    expect(resumo.orgs.B.atualizada).toBe(false);

    const tokenADepois = repo.tokens.find((t) => t.organizationId === ORG_IDS_PADRAO.A)!;
    expect(
      cripto.decifrarSegredo(
        materialToken(tokenADepois),
        `${ORG_IDS_PADRAO.A}:${tokenADepois.sessionId}`,
      ),
    ).toBe("TOKEN-PROPRIO-DE-A-9999");
    const tokenBDepois = repo.tokens.find((t) => t.organizationId === ORG_IDS_PADRAO.B)!;
    expect(
      cripto.decifrarSegredo(
        materialToken(tokenBDepois),
        `${ORG_IDS_PADRAO.B}:${tokenBDepois.sessionId}`,
      ),
    ).toBe(TOKEN_FLEETBASE_SINTETICO.B);
  });

  it("falha fechado sem gravar se as organizações não forem as sintéticas ou faltar sessão manager", async () => {
    const repoReal = new FakeRepo();
    repoReal.orgs.set(ORG_IDS_PADRAO.B, "org-real-b");
    await expect(aplicarFixtureT2(repoReal, opcoes(repoReal))).rejects.toThrow(ErroFailClosed);
    expect(repoReal.escritas).toBe(0);
    expect(repoReal.conexoes.size).toBe(0);
    expect(repoReal.tokens).toHaveLength(0);

    const repo = new FakeRepo();
    repo.sessoes.delete(ORG_IDS_PADRAO.B);
    await expect(aplicarFixtureT2(repo, opcoes(repo))).rejects.toThrow(
      /sessao manager ativa de B ausente/,
    );
    expect(repo.escritas).toBe(0);
    expect(repo.conexoes.size).toBe(0);
    expect(repo.tokens).toHaveLength(0);
  });

  it("gatilho de falha em A desliga/restaura só A e B segue ativa", async () => {
    const repo = new FakeRepo();
    const opts = opcoes(repo);
    await aplicarFixtureT2(repo, opts);
    const credA = repo.conexoes.get(ORG_IDS_PADRAO.A)!;
    const credB = repo.conexoes.get(ORG_IDS_PADRAO.B)!;
    repo.conexoesAtualizadas = [];

    const desligado = await definirFalhaA(repo, opts, false);
    expect(desligado).toEqual({
      schema: SCHEMA,
      modo: "falha-a",
      ok: true,
      acao: "desligar",
      org: "A",
      ativa: false,
      b_ativa: true,
    });
    expect(repo.conexoes.get(ORG_IDS_PADRAO.A)?.ativa).toBe(false);
    expect(repo.conexoes.get(ORG_IDS_PADRAO.B)?.ativa).toBe(true);
    expect(repo.conexoesAtualizadas).toEqual([ORG_IDS_PADRAO.A]);
    // credencial de A/B não é alterada pelo gatilho
    expect(
      (repo.conexoes.get(ORG_IDS_PADRAO.A)?.credencialCifrada as Buffer).equals(
        credA.credencialCifrada as Buffer,
      ),
    ).toBe(true);
    expect(
      (repo.conexoes.get(ORG_IDS_PADRAO.B)?.credencialCifrada as Buffer).equals(
        credB.credencialCifrada as Buffer,
      ),
    ).toBe(true);

    const restaurado = await definirFalhaA(repo, opts, true);
    expect(restaurado.acao).toBe("restaurar");
    expect(restaurado.ativa).toBe(true);
    expect(restaurado.b_ativa).toBe(true);
    expect(repo.conexoes.get(ORG_IDS_PADRAO.A)?.ativa).toBe(true);
    expect(repo.conexoesAtualizadas).toEqual([ORG_IDS_PADRAO.A, ORG_IDS_PADRAO.A]);
  });

  it("verificação read-only lê presença/decifra sem escrever e acusa ciphertext adulterado em A sem afetar B", async () => {
    const repo = new FakeRepo();
    const opts = opcoes(repo);
    await aplicarFixtureT2(repo, opts);
    const escritasAntes = repo.escritas;

    const ok = await verificarFixtureT2(repo, opts);
    expect(ok.ok).toBe(true);
    expect(ok.orgs.A).toEqual({
      credencial_cifrada: true,
      credencial_decifra_aad_org: true,
      aad_cruzado_nao_decifra: true,
      kid_preenchido: true,
    });
    expect(ok.orgs.B.credencial_decifra_aad_org).toBe(true);
    expect(ok.tokens_fleetbase).toEqual({
      A: { presente_valido: true },
      B: { presente_valido: true },
    });
    expect(repo.escritas).toBe(escritasAntes);

    const conexaoA = repo.conexoes.get(ORG_IDS_PADRAO.A)!;
    const adulterada = Buffer.from(conexaoA.credencialCifrada as Buffer);
    adulterada[0] = (adulterada[0] ?? 0) ^ 0xff;
    repo.conexoes.set(ORG_IDS_PADRAO.A, { ...conexaoA, credencialCifrada: adulterada });

    const ruim = await verificarFixtureT2(repo, opts);
    expect(ruim.ok).toBe(false);
    expect(ruim.orgs.A.credencial_decifra_aad_org).toBe(false);
    expect(ruim.orgs.A.credencial_cifrada).toBe(false);
    expect(ruim.orgs.B.credencial_decifra_aad_org).toBe(true);
    expect(repo.escritas).toBe(escritasAntes);
  });

  it("CLI recusa rodar sem confirmação explícita e não imprime a senha da URL", () => {
    const tsx = resolve(process.cwd(), "node_modules/.bin/tsx");
    const script = resolve(process.cwd(), "scripts/expedicao-g2/t2-fixture.ts");
    const senha = "senha-cli-nao-vaza";
    let status = 0;
    let erro = "";
    try {
      execFileSync(tsx, [script, "aplicar"], {
        env: {
          ...process.env,
          G2_T2_CONFIRM: "",
          G2_T2_DB_URL: `postgresql://u:${senha}@127.0.0.1:5432/postgres`,
        },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 20_000,
      });
    } catch (falha) {
      const e = falha as { status?: number; stderr?: string | Buffer };
      status = e.status ?? -1;
      erro = String(e.stderr ?? "");
    }
    expect(status).toBe(2);
    expect(erro).toContain("fail-closed");
    expect(erro).not.toContain(senha);
  });
});
