import {
  generateKeyPairSync,
  sign as cryptoSign,
  type KeyObject,
} from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SSO da Expedição (P1, A-03): asserção JWT assimétrica curta.
 *
 * Cobre: EdDSA (Ed25519) e ES256 (P-256) ida e volta; alg none/HMAC/divergente
 * rejeitados; kid ausente/desconhecido/antigo (rotação) rejeitados; payload
 * adulterado (claim trocado/role/org) rejeitado pela assinatura; iss/aud/exp
 * longo/expirada/nbf futuro/scope incompatível rejeitados mesmo assinados pela
 * chave legítima; papel admin→manager e motorista sem asserção; fail-closed sem
 * chave/chave errada.
 */
const ORG_A = "0e0399cc-0000-4000-8000-0000000000a1";
const ORG_B = "0e0399cc-0000-4000-8000-0000000000b1";
const USER_A = "0e0399cc-1111-4000-8000-0000000000a1";
const COMPANY_A = "0e0399cc-2222-4000-8000-0000000000a1";
const COMPANY_B = "0e0399cc-2222-4000-8000-0000000000b1";
const AGORA = 1_800_000_000;

function parEd25519() {
  const { privateKey } = generateKeyPairSync("ed25519");
  return { pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), privada: privateKey };
}
function parP256() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), privada: privateKey };
}

const ED_V1 = parEd25519();
const ED_V2 = parEd25519();
const ES_V1 = parP256();

async function modulo() {
  return import("@/lib/expedicao-bff/sso");
}

function configurar(
  chaves: Record<string, { alg: "EdDSA" | "ES256"; private_key_pem: string }>,
  kidAtivo = "v1",
) {
  vi.stubEnv("EXPEDICAO_SSO_JWT_KEYS", JSON.stringify(chaves));
  vi.stubEnv("EXPEDICAO_SSO_JWT_KID", kidAtivo);
}

function b64url(data: Buffer | string): string {
  return Buffer.from(data).toString("base64url");
}

function assinarClaims(
  privada: KeyObject,
  alg: "EdDSA" | "ES256",
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
): string {
  const entrada = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const dados = Buffer.from(entrada, "utf8");
  const assinatura =
    alg === "EdDSA"
      ? cryptoSign(null, dados, privada)
      : cryptoSign("sha256", dados, { key: privada, dsaEncoding: "ieee-p1363" });
  return `${entrada}.${b64url(assinatura)}`;
}

function claimsValidos(mod: Awaited<ReturnType<typeof modulo>>) {
  const emitida = mod.emitirAssercaoSso({
    organizationId: ORG_A,
    userId: USER_A,
    papelNexus: "agent",
    companyUuid: COMPANY_A,
    agora: AGORA,
  });
  return emitida.claims;
}

function motivoDe(fn: () => unknown): string {
  try {
    fn();
    return "";
  } catch (e) {
    return (e as { name?: string; motivo?: string }).motivo ?? (e as Error).name;
  }
}

describe("asserção SSO assimétrica curta", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("EdDSA (Ed25519): emite e valida claims completos com exp <= 60 s", async () => {
    configurar({ v1: { alg: "EdDSA", private_key_pem: ED_V1.pem } });
    const mod = await modulo();
    const emitida = mod.emitirAssercaoSso({
      organizationId: ORG_A,
      userId: USER_A,
      papelNexus: "agent",
      companyUuid: COMPANY_A,
      agora: AGORA,
    });
    expect(emitida.kid).toBe("v1");
    expect(emitida.claims).toMatchObject({
      iss: "nexus",
      aud: "expedicao",
      sub: USER_A,
      org_id: ORG_A,
      company_uuid: COMPANY_A,
      role: "agent",
      scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
      iat: AGORA,
      nbf: AGORA,
      exp: AGORA + 60,
    });
    expect(emitida.claims.exp - emitida.claims.iat).toBeLessThanOrEqual(60);
    expect(emitida.claims.jti).toMatch(/^[0-9a-f-]{36}$/);

    const validada = mod.validarAssercaoSso(emitida.token, { agora: AGORA + 30 });
    expect(validada.kid).toBe("v1");
    expect(validada.alg).toBe("EdDSA");
    expect(validada.claims).toEqual(emitida.claims);
    expect(mod.ssoDisponivel()).toBe(true);
  });

  it("ES256 (EC P-256): emite e valida", async () => {
    configurar({ v1: { alg: "ES256", private_key_pem: ES_V1.pem } });
    const mod = await modulo();
    const emitida = mod.emitirAssercaoSso({
      organizationId: ORG_B,
      userId: USER_A,
      papelNexus: "viewer",
      companyUuid: COMPANY_B,
      agora: AGORA,
    });
    const validada = mod.validarAssercaoSso(emitida.token, { agora: AGORA + 1 });
    expect(validada.alg).toBe("ES256");
    expect(validada.claims.role).toBe("viewer");
    expect(validada.claims.org_id).toBe(ORG_B);
  });

  it("alg none e alg HMAC/desconhecido são rejeitados antes da assinatura", async () => {
    configurar({ v1: { alg: "EdDSA", private_key_pem: ED_V1.pem } });
    const mod = await modulo();
    const claims = claimsValidos(mod);
    const payload = b64url(JSON.stringify(claims));
    const tokenNone = `${b64url(JSON.stringify({ alg: "none", kid: "v1", typ: "JWT" }))}.${payload}.AAAA`;
    expect(motivoDe(() => mod.validarAssercaoSso(tokenNone, { agora: AGORA }))).toBe(
      "alg_nao_permitido",
    );
    const tokenHs = `${b64url(JSON.stringify({ alg: "HS256", kid: "v1", typ: "JWT" }))}.${payload}.AAAA`;
    expect(motivoDe(() => mod.validarAssercaoSso(tokenHs, { agora: AGORA }))).toBe(
      "alg_nao_permitido",
    );
    // Header diz ES256 mas a chave configurada para o kid é EdDSA → divergência.
    const [h, p, s] = `${b64url(JSON.stringify({ alg: "EdDSA", kid: "v1", typ: "JWT" }))}.${payload}.AAAA`.split(".") as [string, string, string];
    expect(h.length).toBeGreaterThan(0);
    expect(s.length).toBeGreaterThan(0);
    const tokenAlgTrocado = `${b64url(JSON.stringify({ alg: "ES256", kid: "v1", typ: "JWT" }))}.${p}.${s}`;
    expect(motivoDe(() => mod.validarAssercaoSso(tokenAlgTrocado, { agora: AGORA }))).toBe(
      "alg_divergente",
    );
  });

  it("sem kid, kid desconhecido e kid antigo após rotação são rejeitados; kid novo vale", async () => {
    configurar({ v1: { alg: "EdDSA", private_key_pem: ED_V1.pem } });
    const mod = await modulo();
    const antigo = mod.emitirAssercaoSso({
      organizationId: ORG_A,
      userId: USER_A,
      papelNexus: "viewer",
      companyUuid: COMPANY_A,
      agora: AGORA,
    });
    const [h, p, s] = antigo.token.split(".") as [string, string, string];
    const payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
    const semKid = `${b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT" }))}.${p}.${s}`;
    expect(motivoDe(() => mod.validarAssercaoSso(semKid, { agora: AGORA }))).toBe("header_invalido");
    const desconhecido = `${b64url(JSON.stringify({ alg: "EdDSA", kid: "k9", typ: "JWT" }))}.${p}.${s}`;
    expect(motivoDe(() => mod.validarAssercaoSso(desconhecido, { agora: AGORA }))).toBe(
      "kid_desconhecido",
    );

    // Rotação: v1 sai do mapa, v2 vira o ativo. Asserção antiga = 401; nova vale.
    vi.resetModules();
    configurar({ v2: { alg: "EdDSA", private_key_pem: ED_V2.pem } }, "v2");
    const modNovo = await modulo();
    expect(motivoDe(() => modNovo.validarAssercaoSso(antigo.token, { agora: AGORA }))).toBe(
      "kid_desconhecido",
    );
    const nova = modNovo.emitirAssercaoSso({
      organizationId: ORG_A,
      userId: USER_A,
      papelNexus: "viewer",
      companyUuid: COMPANY_A,
      agora: AGORA,
    });
    expect(nova.kid).toBe("v2");
    expect(modNovo.validarAssercaoSso(nova.token, { agora: AGORA }).kid).toBe("v2");
    // kid antigo v1 com alg válido continua incoerente com o payload? header antigo cita v1.
    expect(JSON.parse(Buffer.from(h, "base64url").toString("utf8")).kid).toBe("v1");
    expect(payload.role).toBe("viewer");
  });

  it("claim trocado/adulterado sem reassinar é rejeitado pela assinatura", async () => {
    configurar({ v1: { alg: "EdDSA", private_key_pem: ED_V1.pem } });
    const mod = await modulo();
    const emitida = mod.emitirAssercaoSso({
      organizationId: ORG_A,
      userId: USER_A,
      papelNexus: "viewer",
      companyUuid: COMPANY_A,
      agora: AGORA,
    });
    const [h, p, s] = emitida.token.split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));

    for (const alterado of [
      { ...claims, org_id: ORG_B, company_uuid: COMPANY_B },
      { ...claims, role: "manager", scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"] },
      { ...claims, company_uuid: COMPANY_B },
      { ...claims, sub: "0e0399cc-1111-4000-8000-0000000000b1" },
    ]) {
      const pTrocado = b64url(JSON.stringify(alterado));
      expect(motivoDe(() => mod.validarAssercaoSso(`${h}.${pTrocado}.${s}`, { agora: AGORA }))).toBe(
        "assinatura_invalida",
      );
    }
  });

  it("assinada pela chave legítima, mas com iss/aud/exp/scope/tempo inválidos → rejeitada", async () => {
    configurar({ v1: { alg: "EdDSA", private_key_pem: ED_V1.pem } });
    const mod = await modulo();
    const base = claimsValidos(mod);
    const assinar = (extra: Record<string, unknown>) =>
      assinarClaims(ED_V1.privada, "EdDSA", { alg: "EdDSA", kid: "v1", typ: "JWT" }, { ...base, ...extra });
    const validar = (token: string) => motivoDe(() => mod.validarAssercaoSso(token, { agora: AGORA }));

    expect(validar(assinar({ iss: "outro" }))).toBe("claims_invalidos");
    expect(validar(assinar({ aud: "outra-zona" }))).toBe("claims_invalidos");
    expect(validar(assinar({ scope: ["expedicao:manage"] }))).toBe("escopo_incompativel_com_papel");
    expect(validar(assinar({ role: "viewer" }))).toBe("escopo_incompativel_com_papel");
    expect(validar(assinar({ scopes: ["expedicao:read"] }))).toBe("claims_invalidos");
    expect(validar(assinar({ exp: base.iat + 61 }))).toBe("exp_longo");
    expect(validar(assinar({ exp: base.iat - 1 }))).toBe("exp_antes_de_iat");
    expect(
      motivoDe(() =>
        mod.validarAssercaoSso(assinar({ iat: AGORA - 100, nbf: AGORA - 100, exp: AGORA - 40 }), { agora: AGORA }),
      ),
    ).toBe("expirada");
    expect(validar(assinar({ nbf: AGORA + 31 }))).toBe("nbf_futuro");
    expect(validar(assinar({ iat: AGORA + 31 }))).toBe("iat_futuro");
    expect(validar(assinar({ iat: AGORA - 59, nbf: AGORA - 25, exp: AGORA + 1 }))).toBe(
      "nbf_depois_de_iat",
    );
  });

  it("papéis: admin→manager (nunca admin de sistema), vendedor→agent; motorista/ia sem asserção", async () => {
    configurar({ v1: { alg: "EdDSA", private_key_pem: ED_V1.pem } });
    const mod = await modulo();
    const admin = mod.emitirAssercaoSso({
      organizationId: ORG_A,
      userId: USER_A,
      papelNexus: "admin",
      companyUuid: COMPANY_A,
      agora: AGORA,
    });
    expect(admin.claims.role).toBe("manager");
    expect(admin.claims.scope).toContain("expedicao:manage");
    const vendedor = mod.emitirAssercaoSso({
      organizationId: ORG_A,
      userId: USER_A,
      papelNexus: "vendedor",
      companyUuid: COMPANY_A,
      agora: AGORA,
    });
    expect(vendedor.claims.role).toBe("agent");
    for (const papel of ["motorista", "ai_operator", "inventado"]) {
      expect(() =>
        mod.emitirAssercaoSso({
          organizationId: ORG_A,
          userId: USER_A,
          papelNexus: papel,
          companyUuid: COMPANY_A,
          agora: AGORA,
        }),
      ).toThrow(expect.objectContaining({ name: "PapelSsoInvalidoError" }));
    }
  });

  it("fail-closed: sem chave/JSON inválido/chave de tipo errado/kid ativo ausente", async () => {
    vi.stubEnv("EXPEDICAO_SSO_JWT_KEYS", "");
    vi.resetModules();
    let mod = await modulo();
    expect(mod.ssoDisponivel()).toBe(false);
    expect(() =>
      mod.emitirAssercaoSso({
        organizationId: ORG_A,
        userId: USER_A,
        papelNexus: "viewer",
        companyUuid: COMPANY_A,
      }),
    ).toThrow(expect.objectContaining({ name: "SsoIndisponivelError" }));

    for (const bruto of [
      "nao-e-json",
      JSON.stringify({ v1: { alg: "HS256", private_key_pem: ED_V1.pem } }),
      JSON.stringify({ v1: { alg: "ES256", private_key_pem: ED_V1.pem } }),
      JSON.stringify({ v1: { alg: "EdDSA", private_key_pem: ES_V1.pem } }),
      JSON.stringify({ v1: { alg: "EdDSA", private_key_pem: "nao-e-pem" } }),
    ]) {
      vi.stubEnv("EXPEDICAO_SSO_JWT_KEYS", bruto);
      vi.resetModules();
      mod = await modulo();
      expect(mod.ssoDisponivel()).toBe(false);
    }

    // Mapa válido, kid ativo inexistente → indisponível.
    configurar({ v1: { alg: "EdDSA", private_key_pem: ED_V1.pem } }, "v9");
    vi.resetModules();
    mod = await modulo();
    expect(mod.ssoDisponivel()).toBe(false);
  });

  it("token de sessão opaco é aleatório e o hash é SHA-256 hex64", async () => {
    const mod = await modulo();
    const a = mod.gerarTokenSessao();
    const b = mod.gerarTokenSessao();
    expect(a).toMatch(/^exs_[A-Za-z0-9_-]{40,}$/);
    expect(a).not.toBe(b);
    const hash = mod.hashTokenSessao(a);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(mod.hashTokenSessao(a)).toBe(hash);
  });
});
