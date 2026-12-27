// @vitest-environment node
// P7 (lado Nexus/BFF) — adapters de pós-condições e exchange SSO do runner G2.
// Cobre: leitura da fonte (arquivo/CMD/URL, hash apenas), asserção sintética
// EdDSA/ES256, exigências de ADV-AUTH-03/07/API-21/P01 e fluxo ponta a ponta
// do ADV-AUTH-P01 contra servidor HTTP local (sem staging, sem segredo real).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHash, generateKeyPairSync, verify as cryptoVerify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { executarRodada } from "../../qa/expedicao-p1-g2/runner/lib/rodada.mjs";
import { SemAmbienteError, FalhaCasoError } from "../../qa/expedicao-p1-g2/runner/lib/erros.mjs";
import {
  conferirPosCondicoesApi21,
  conferirPosCondicoesAuth03,
  conferirPosCondicoesAuth07,
  conferirPosCondicoesP01,
  lerPosCondicoes,
} from "../../qa/expedicao-p1-g2/runner/lib/pos-condicoes.mjs";
import { gerarAssercaoSsoSintetica } from "../../qa/expedicao-p1-g2/runner/lib/sso-exchange.mjs";
import { criarRedator, registrarSegredosDoAmbiente } from "../../qa/expedicao-p1-g2/runner/lib/redacao.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "../..");
const CATALOGO = join(RAIZ, "qa/expedicao-p1-g2/catalogo");
const CHECKLIST = join(RAIZ, "qa/expedicao-p1-g2/checklist-refs-nexus.mjs");
const VERIFICADOR = join(RAIZ, "qa/expedicao-p1-g2/verificar-pos-condicoes-g2.mjs");
const fixtures = JSON.parse(readFileSync(join(CATALOGO, "fixtures-g2.json"), "utf8"));
const HEADS = { zona: "a".repeat(40), nexus: "b".repeat(40), base: "c".repeat(40) };
const AGENT_A = "e0000000-0000-4000-8000-0000000000a3";

function tempDir(prefixo) {
  return mkdtempSync(join(tmpdir(), prefixo));
}

function sha256Hex(texto) {
  return createHash("sha256").update(texto, "utf8").digest("hex");
}

function docPosBase() {
  const sessao = (ref, extra = {}) => ({
    ref,
    presente: true,
    existe: true,
    organization_ok: true,
    user_id_fixture_nao_uuid: false,
    user_id_ok: true,
    papel: "manager",
    scope_count: 4,
    company_uuid_ok: true,
    expirada: false,
    revogada: false,
    motivo_revogacao_presente: false,
    auditoria_sessao: {},
    tokens_fleetbase: null,
    ...extra,
  });
  return {
    schema: "g2-pos-condicoes-v1",
    sessoes: {
      G2_EXPEDICAO_BFF_SESSION_A_MANAGER: sessao("sessao_bff_A_manager", {
        tokens_fleetbase: { total: 1, revogados: 0, cifrados: 1, ttl_ok: true, vigente: true, kid_presente: true },
      }),
      G2_EXPEDICAO_BFF_SESSION_A_AGENT: sessao("sessao_bff_A_agent", {
        papel: "agent",
        revogada: true,
        motivo_revogacao_presente: true,
      }),
      G2_EXPEDICAO_BFF_SESSION_A_LOGOUT: sessao("sessao_bff_A_logout", {
        revogada: true,
        motivo_revogacao_presente: true,
        auditoria_sessao: { "expedicao.bff_logout": 1 },
      }),
      G2_EXPEDICAO_BFF_SESSION_A_REBAIXADA: sessao("sessao_bff_A_rebaixada", {
        revogada: true,
        motivo_revogacao_presente: true,
      }),
      G2_EXPEDICAO_BFF_SESSION_A_REMOVIDA: sessao("sessao_bff_A_removida", {
        revogada: true,
        motivo_revogacao_presente: true,
      }),
      G2_EXPEDICAO_BFF_SESSION_A_EXPIRADA: sessao("sessao_bff_A_expirada", { expirada: true }),
    },
    auditoria_acoes: {
      "expedicao.bff_membro_papel_alterado": 1,
      "expedicao.bff_logout": 1,
      "expedicao.sso_token_emitido": 1,
    },
    membros: {
      [AGENT_A]: { existe: true, organization_ok: true, papel: "viewer", revogado: false, user_id_provido: true },
    },
    auditoria_sem_segredo: true,
    logs_sentry: { escaneado: true, vazamentos: 0, sem_segredo: true },
    sessao_emitida_exchange: null,
  };
}

describe("P7: leitura da fonte de pós-condições", () => {
  it("sem fonte vira NAO_MEDIDO depende:sem_fonte_de_pos_condicoes", async () => {
    const r = await lerPosCondicoes({});
    expect(r.disponivel).toBe(false);
    expect(r.motivo).toBe("depende:sem_fonte_de_pos_condicoes");
  });

  it("arquivo com schema errado ou JSON inválido não vira fonte", async () => {
    const dir = tempDir("g2-pos-");
    try {
      const p1 = join(dir, "a.json");
      writeFileSync(p1, JSON.stringify({ schema: "outro", sessoes: {}, auditoria_acoes: {} }));
      expect(await lerPosCondicoes({ G2_POS_CONDICOES_ARQUIVO: p1 })).toMatchObject({
        disponivel: false,
        motivo: "depende:pos_condicoes_schema_invalido",
      });
      const p2 = join(dir, "b.json");
      writeFileSync(p2, "{invalido");
      expect((await lerPosCondicoes({ G2_POS_CONDICOES_ARQUIVO: p2 })).disponivel).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("CMD recebe G2_SESSAO_TOKEN_HASH e URL recebe header X-G2-Session-Token-Hash (nunca em query)", async () => {
    const dir = tempDir("g2-pos-cmd-");
    const hash = sha256Hex("exs_sintetico_nao_importa");
    const cmdScript = join(dir, "cmd.mjs");
    writeFileSync(
      cmdScript,
      `process.stdout.write(JSON.stringify({ schema: "g2-pos-condicoes-v1", sessoes: {}, auditoria_acoes: {}, hash_recebido: process.env.G2_SESSAO_TOKEN_HASH || null }));`,
    );
    let queryVista = null;
    let headerVisto = null;
    let urlVista = null;
    const srv = http.createServer((req, res) => {
      urlVista = req.url;
      queryVista = new URL(req.url, "http://127.0.0.1").searchParams.get("token_hash");
      headerVisto = req.headers["x-g2-session-token-hash"] ?? null;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ schema: "g2-pos-condicoes-v1", sessoes: {}, auditoria_acoes: {} }));
    });
    try {
      const viaCmd = await lerPosCondicoes(
        { G2_POS_CONDICOES_CMD: `${process.execPath} ${cmdScript}` },
        { sessaoTokenHash: hash },
      );
      expect(viaCmd.disponivel).toBe(true);
      expect(viaCmd.doc.hash_recebido).toBe(hash);
      await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
      const porta = srv.address().port;
      const viaUrl = await lerPosCondicoes(
        { G2_POS_CONDICOES_URL: `http://127.0.0.1:${porta}/pos` },
        { sessaoTokenHash: hash },
      );
      expect(viaUrl.disponivel).toBe(true);
      expect(queryVista).toBeNull();
      expect(urlVista).toBe("/pos");
      expect(headerVisto).toBe(hash);
    } finally {
      await new Promise((ok) => srv.close(ok));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("P7: asserção SSO sintética e troca interna", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const dir = tempDir("g2-jwt-");
  const mapaPath = join(dir, "mapa.json");
  const sub = "e0000000-0000-4000-8000-0000000000a1";
  const orgA = "0e0401aa-0000-4000-8000-0000000000a1";
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  // Chave legada (fixture v1.5 não-UUID) para provar que o mapa continua sendo override.
  writeFileSync(mapaPath, JSON.stringify({ "u-legado-0001": sub }));

  function envBase(extra = {}) {
    return {
      G2_SSO_JWT_KEYS: JSON.stringify({ v1: { alg: "EdDSA", private_key_pem: privatePem } }),
      G2_SSO_JWT_KID: "v1",
      G2_ORGANIZACAO_A: orgA,
      G2_EXPEDICAO_SSO_SERVICE_SECRET: "segredo-sintetico-de-exchange-0001",
      G2_URL_BFF: "http://127.0.0.1:9",
      G2_MAPA_USUARIOS: mapaPath,
      ...extra,
    };
  }

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("gera JWT EdDSA válido com claims fechados, exp<=60s e jti one-time", () => {
    const a = gerarAssercaoSsoSintetica({
      env: envBase(),
      fx: fixtures,
      companyRef: "A",
      usuarioFixture: "e0000000-0000-4000-8000-0000000000a1",
      papel: "manager",
      agoraSeg: 1790000000,
      jti: "11111111-2222-4333-8444-555555555555",
    });
    const [h, c, s] = a.assertion.split(".");
    const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(c, "base64url").toString("utf8"));
    const sig = Buffer.from(s, "base64url");
    expect(header).toEqual({ alg: "EdDSA", kid: "v1", typ: "JWT" });
    expect(claims).toMatchObject({
      iss: "nexus",
      aud: "expedicao",
      sub,
      org_id: orgA,
      company_uuid: fixtures.companies.find((x) => x.ref === "A").company_uuid,
      role: "manager",
      jti: "11111111-2222-4333-8444-555555555555",
      iat: 1790000000,
      nbf: 1790000000,
      exp: 1790000000 + 45,
    });
    expect(claims.scope).toEqual(["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"]);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(60);
    expect(cryptoVerify(null, Buffer.from(`${h}.${c}`, "utf8"), publicKey, sig)).toBe(true);
    expect(a.jti).toBe("11111111-2222-4333-8444-555555555555");
  });

  it("fixture v1.6 com UUID dispensa G2_MAPA_USUARIOS e usa o próprio id como sub", () => {
    const usuarioUuid = "e0000000-0000-4000-8000-0000000000a1";
    const a = gerarAssercaoSsoSintetica({
      env: envBase({ G2_MAPA_USUARIOS: "" }),
      fx: fixtures,
      companyRef: "A",
      usuarioFixture: usuarioUuid,
      papel: "manager",
    });
    expect(a.claims.sub).toBe(usuarioUuid);
    // Com mapa presente, o mapa continua sendo override.
    const b = gerarAssercaoSsoSintetica({
      env: envBase(),
      fx: fixtures,
      companyRef: "A",
      usuarioFixture: "u-legado-0001",
      papel: "manager",
    });
    expect(b.claims.sub).toBe(sub);
  });

  it("falha fechado (depende:exchange_config_ausente) sem chave/org/mapa", () => {
    expect(() =>
      gerarAssercaoSsoSintetica({
        env: envBase({ G2_MAPA_USUARIOS: "" }),
        fx: fixtures,
        companyRef: "A",
        usuarioFixture: "u-legado-0001",
        papel: "manager",
      }),
    ).toThrow(SemAmbienteError);
    try {
      gerarAssercaoSsoSintetica({
        env: envBase({ G2_ORGANIZACAO_A: "" }),
        fx: fixtures,
        companyRef: "A",
        usuarioFixture: "e0000000-0000-4000-8000-0000000000a1",
        papel: "manager",
      });
      throw new Error("deveria falhar");
    } catch (e) {
      expect(e).toBeInstanceOf(SemAmbienteError);
      expect(e.codigo).toMatch(/^depende:exchange_config_ausente:G2_ORGANIZACAO_A$/);
    }
  });
});

describe("P7: exigências de pós-condição por caso", () => {
  it("ADV-AUTH-03 exige logout revogado+motivo+auditoria, divergentes revogadas e expirada expirada", () => {
    const doc = docPosBase();
    expect(conferirPosCondicoesAuth03(doc).auditoria_logout).toBe(1);
    const semLogout = docPosBase();
    semLogout.sessoes.G2_EXPEDICAO_BFF_SESSION_A_LOGOUT.revogada = false;
    expect(() => conferirPosCondicoesAuth03(semLogout)).toThrow(FalhaCasoError);
    const semAudit = docPosBase();
    semAudit.sessoes.G2_EXPEDICAO_BFF_SESSION_A_LOGOUT.auditoria_sessao = {};
    expect(() => conferirPosCondicoesAuth03(semAudit)).toThrow(/auditoria_sessao_sem_contagem/);
    const semMotivo = docPosBase();
    semMotivo.sessoes.G2_EXPEDICAO_BFF_SESSION_A_REBAIXADA.motivo_revogacao_presente = false;
    expect(() => conferirPosCondicoesAuth03(semMotivo)).toThrow(/motivo_revogacao_ausente/);
    const semMapa = docPosBase();
    semMapa.sessoes.G2_EXPEDICAO_BFF_SESSION_A_LOGOUT.user_id_ok = null;
    semMapa.sessoes.G2_EXPEDICAO_BFF_SESSION_A_LOGOUT.user_id_fixture_nao_uuid = true;
    expect(() => conferirPosCondicoesAuth03(semMapa)).toThrow(SemAmbienteError);
    const vazou = docPosBase();
    vazou.auditoria_sem_segredo = false;
    expect(() => conferirPosCondicoesAuth03(vazou)).toThrow(/auditoria_vazou_segredo/);
  });

  it("ADV-AUTH-07 exige sessão do agent revogada, auditoria e membership rebaixada para viewer", () => {
    const doc = docPosBase();
    expect(conferirPosCondicoesAuth07(doc, { usuarioAlvo: AGENT_A })).toMatchObject({
      auditoria_membros: 1,
      membro_papel: "viewer",
    });
    const naoRevogada = docPosBase();
    naoRevogada.sessoes.G2_EXPEDICAO_BFF_SESSION_A_AGENT.revogada = false;
    expect(() => conferirPosCondicoesAuth07(naoRevogada, { usuarioAlvo: AGENT_A })).toThrow(/sessao_nao_revogada/);
    const semAudit = docPosBase();
    semAudit.auditoria_acoes["expedicao.bff_membro_papel_alterado"] = 0;
    expect(() => conferirPosCondicoesAuth07(semAudit, { usuarioAlvo: AGENT_A })).toThrow(/auditoria_ausente/);
    const papelVelho = docPosBase();
    papelVelho.membros[AGENT_A].papel = "agent";
    expect(() => conferirPosCondicoesAuth07(papelVelho, { usuarioAlvo: AGENT_A })).toThrow(/membro_papel_divergente/);
    const revogado = docPosBase();
    revogado.membros[AGENT_A].revogado = true;
    expect(() => conferirPosCondicoesAuth07(revogado, { usuarioAlvo: AGENT_A })).toThrow(/membro_revogado/);
    const semMembros = docPosBase();
    delete semMembros.membros;
    expect(() => conferirPosCondicoesAuth07(semMembros, { usuarioAlvo: AGENT_A })).toThrow(SemAmbienteError);
    expect(() => conferirPosCondicoesAuth07(docPosBase())).toThrow(/membro_alvo_ausente/);
  });

  it("ADV-API-21 (A-03b) exige token Fleetbase cifrado/vigente/TTL e sessões divergentes revogadas", () => {
    const doc = docPosBase();
    expect(conferirPosCondicoesApi21(doc)).toMatchObject({ token_total: 1, token_cifrados: 1, token_ttl_ok: true });
    const emClaro = docPosBase();
    emClaro.sessoes.G2_EXPEDICAO_BFF_SESSION_A_MANAGER.tokens_fleetbase.cifrados = 0;
    expect(() => conferirPosCondicoesApi21(emClaro)).toThrow(/em_claro/);
    const ttl = docPosBase();
    ttl.sessoes.G2_EXPEDICAO_BFF_SESSION_A_MANAGER.tokens_fleetbase.ttl_ok = false;
    expect(() => conferirPosCondicoesApi21(ttl)).toThrow(/ttl_invalido/);
    const semToken = docPosBase();
    semToken.sessoes.G2_EXPEDICAO_BFF_SESSION_A_MANAGER.tokens_fleetbase.total = 0;
    expect(() => conferirPosCondicoesApi21(semToken)).toThrow(/token_fleetbase_ausente/);
    const revogada = docPosBase();
    revogada.sessoes.G2_EXPEDICAO_BFF_SESSION_A_MANAGER.revogada = true;
    expect(() => conferirPosCondicoesApi21(revogada)).toThrow(/revogada_indevidamente/);
  });

  it("ADV-AUTH-P01 exige deltas de auditoria e sessão emitida revogada em modo hash-only", () => {
    const antes = docPosBase();
    antes.auditoria_acoes["expedicao.sso_token_emitido"] = 2;
    antes.auditoria_acoes["expedicao.bff_logout"] = 3;
    const depois = docPosBase();
    depois.auditoria_acoes["expedicao.sso_token_emitido"] = 3;
    depois.auditoria_acoes["expedicao.bff_logout"] = 4;
    depois.sessao_emitida_exchange = {
      ref: "sessao_emitida_exchange",
      somente_hash: true,
      existe: true,
      organization_ok: true,
      revogada: true,
      motivo_revogacao_presente: true,
      auditoria_sessao: { "expedicao.sso_token_emitido": 1, "expedicao.bff_logout": 1 },
    };
    expect(
      conferirPosCondicoesP01(depois, { posAntes: antes, sessaoTokenHash: "f".repeat(64) }),
    ).toMatchObject({ delta_token_emitido: 1, delta_logout: 1, sessao_exchange_verificada: true });
    const semDelta = docPosBase();
    semDelta.auditoria_acoes["expedicao.sso_token_emitido"] = 2;
    semDelta.auditoria_acoes["expedicao.bff_logout"] = 3;
    expect(() => conferirPosCondicoesP01(semDelta, { posAntes: antes })).toThrow(/sem_auditoria_token_emitido/);
    const semDinamica = docPosBase();
    expect(() => conferirPosCondicoesP01(semDinamica, { sessaoTokenHash: "f".repeat(64) })).toThrow(
      /sessao_emitida_exchange_ausente/,
    );
    const naoRevogada = { ...depois, sessao_emitida_exchange: { ...depois.sessao_emitida_exchange, revogada: false } };
    expect(() => conferirPosCondicoesP01(naoRevogada, { posAntes: antes })).toThrow(/nao_revogada/);
    const semOrgDinamica = {
      ...depois,
      sessao_emitida_exchange: { ...depois.sessao_emitida_exchange, organization_ok: undefined },
    };
    expect(() => conferirPosCondicoesP01(semOrgDinamica, { posAntes: antes })).toThrow(/exchange_org_nao_provada/);
  });

  it("F-2: campo ausente falha fechado (nunca PASS por omissão)", () => {
    const semOrg = docPosBase();
    delete semOrg.sessoes.G2_EXPEDICAO_BFF_SESSION_A_LOGOUT.organization_ok;
    expect(() => conferirPosCondicoesAuth03(semOrg)).toThrow(/organization_nao_provado/);
    const semCompany = docPosBase();
    delete semCompany.sessoes.G2_EXPEDICAO_BFF_SESSION_A_LOGOUT.company_uuid_ok;
    expect(() => conferirPosCondicoesAuth03(semCompany)).toThrow(/company_nao_provado/);
    const semProvaAuditoria = docPosBase();
    delete semProvaAuditoria.auditoria_sem_segredo;
    expect(() => conferirPosCondicoesAuth03(semProvaAuditoria)).toThrow(/auditoria_sem_prova/);
    expect(() => conferirPosCondicoesAuth07(semProvaAuditoria, { usuarioAlvo: AGENT_A })).toThrow(/auditoria_sem_prova/);
    expect(() => conferirPosCondicoesApi21(semProvaAuditoria)).toThrow(/auditoria_sem_prova/);
    const semVigente = docPosBase();
    delete semVigente.sessoes.G2_EXPEDICAO_BFF_SESSION_A_MANAGER.tokens_fleetbase.vigente;
    expect(() => conferirPosCondicoesApi21(semVigente)).toThrow(/vigencia_nao_provada/);
    const semKid = docPosBase();
    delete semKid.sessoes.G2_EXPEDICAO_BFF_SESSION_A_MANAGER.tokens_fleetbase.kid_presente;
    expect(() => conferirPosCondicoesApi21(semKid)).toThrow(/kid_nao_provado/);
  });

  it("ADV-API-21: log/Sentry sem varredura fica NAO_MEDIDO; vazamento falha fechado", () => {
    const semLog = docPosBase();
    delete semLog.logs_sentry;
    expect(() => conferirPosCondicoesApi21(semLog)).toThrow(SemAmbienteError);
    expect(() => conferirPosCondicoesApi21(semLog)).toThrow(/varredura_log_sentry_ausente/);
    const naoEscaneado = docPosBase();
    naoEscaneado.logs_sentry = { escaneado: false, vazamentos: null, sem_segredo: null };
    expect(() => conferirPosCondicoesApi21(naoEscaneado)).toThrow(/varredura_log_sentry_nao_escaneada/);
    const vazou = docPosBase();
    vazou.logs_sentry = { escaneado: true, vazamentos: 1, sem_segredo: false };
    expect(() => conferirPosCondicoesApi21(vazou)).toThrow(FalhaCasoError);
    expect(() => conferirPosCondicoesApi21(vazou)).toThrow(/log_sentry_vazou_segredo/);
    const semProva = docPosBase();
    semProva.logs_sentry = { escaneado: true, vazamentos: 0 };
    expect(() => conferirPosCondicoesApi21(semProva)).toThrow(/log_sentry_sem_prova/);
  });
});

describe("P7: ADV-AUTH-P01 ponta a ponta (exchange -> BFF -> logout -> reuso 401)", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const subManager = "e0000000-0000-4000-8000-0000000000a1";
  const orgA = "0e0401aa-0000-4000-8000-0000000000a1";
  const segredo = "segredo-sintetico-de-exchange-0001";
  const tokenSemente = "exs_semente_manager_A_sintetica_0000000000000000000000000001";
  const empresaA = fixtures.companies.find((c) => c.ref === "A").company_uuid;
  let dir;
  let srv;
  let base;
  let posFile;
  let posCmd;
  const estado = { emitidos: 0, logouts: 0, tokenEmitido: null, hashEmitido: null, revogado: false, erros: [] };

  function escreverPos() {
    const doc = docPosBase();
    doc.auditoria_acoes["expedicao.sso_token_emitido"] = estado.emitidos;
    doc.auditoria_acoes["expedicao.bff_logout"] = estado.logouts;
    doc.sessao_emitida_exchange = estado.hashEmitido
      ? {
          ref: "sessao_emitida_exchange",
          somente_hash: true,
          existe: true,
          organization_ok: true,
          papel: "manager",
          scope_count: 4,
          expirada: false,
          revogada: estado.revogado,
          motivo_revogacao_presente: estado.revogado,
          auditoria_sessao: {
            "expedicao.sso_token_emitido": estado.emitidos > 0 && estado.hashEmitido ? 1 : 0,
            "expedicao.bff_logout": estado.revogado ? 1 : 0,
          },
          tokens_fleetbase: null,
        }
      : null;
    writeFileSync(posFile, JSON.stringify(doc));
  }

  beforeAll(async () => {
    dir = tempDir("g2-p01-");
    posFile = join(dir, "pos.json");
    posCmd = join(dir, "pos-cmd.mjs");
    writeFileSync(
      posCmd,
      `import { readFileSync } from "node:fs"; const base = JSON.parse(readFileSync(${JSON.stringify(posFile)}, "utf8")); const h = process.env.G2_SESSAO_TOKEN_HASH || null; if (h && base.sessao_emitida_exchange) base.sessao_emitida_exchange.hash_corresponde = h.length === 64; process.stdout.write(JSON.stringify(base));`,
    );
    escreverPos();
    const snapPath = join(dir, "snapshot.json");
    writeFileSync(
      snapPath,
      JSON.stringify({
        companies: { A: { orders: 1 }, B: { orders: 1 }, SUSPENSA: { orders: 1 } },
      }),
    );
    const mapaPath = join(dir, "mapa.json");
    // Chave = id do manager A na fixture vigente (u000… em v1.5, e000… em v1.6).
    const managerAFixture = fixtures.usuarios_console.find((u) => u.company === "A" && u.papel === "manager").id;
    writeFileSync(mapaPath, JSON.stringify({ [managerAFixture]: subManager }));

    srv = http.createServer((req, res) => {
      let corpo = "";
      req.on("data", (c) => {
        corpo += c;
      });
      req.on("end", () => {
        const p = new URL(req.url, "http://127.0.0.1").pathname;
        const auth = req.headers.authorization ?? "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
        const send = (status, obj, extra = {}) => {
          res.writeHead(status, { "content-type": "application/json", ...extra });
          res.end(JSON.stringify(obj));
        };
        const identidade = (papel) => ({
          data: {
            session_id: "0e0401aa-3333-4000-8000-0000000000a1",
            user_id: subManager,
            organization_id: orgA,
            company_uuid: empresaA,
            papel,
            scope:
              papel === "manager"
                ? ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"]
                : ["expedicao:read"],
            expira_em: "2099-01-01T00:00:00Z",
          },
        });
        if (p === "/api/internal/expedicao/sso/exchange" && req.method === "POST") {
          if (req.headers["x-internal-secret"] !== segredo) return send(401, { error: { code: "unauthenticated" } });
          let assertion;
          try {
            assertion = JSON.parse(corpo).assertion;
          } catch {
            return send(400, { error: { code: "invalid_request" } });
          }
          const [h, c, s] = String(assertion).split(".");
          let claims;
          try {
            claims = JSON.parse(Buffer.from(c, "base64url").toString("utf8"));
            const ok = cryptoVerify(
              null,
              Buffer.from(`${h}.${c}`, "utf8"),
              publicKey,
              Buffer.from(s, "base64url"),
            );
            if (!ok) throw new Error("assinatura");
          } catch {
            return send(401, { error: { code: "unauthenticated" } });
          }
          if (
            claims?.iss !== "nexus" ||
            claims?.aud !== "expedicao" ||
            claims?.sub !== subManager ||
            claims?.org_id !== orgA ||
            claims?.role !== "manager" ||
            claims?.exp - claims?.iat > 60
          ) {
            return send(401, { error: { code: "unauthenticated" } });
          }
          estado.claimVerificado = true;
          estado.emitidos += 1;
          estado.tokenEmitido = `exs_emitido_sintetico_${"z".repeat(40)}_${estado.emitidos}`;
          estado.hashEmitido = sha256Hex(estado.tokenEmitido);
          estado.claims = claims;
          estado.revogado = false;
          escreverPos();
          return send(
            200,
            {
              data: {
                token: estado.tokenEmitido,
                token_type: "expedicao_sessao",
                expires_in: 1200,
                expira_em: "2099-01-01T00:20:00Z",
                user_id: claims.sub,
              },
            },
            { "Cache-Control": "no-store" },
          );
        }
        if (p === "/api/v1/expedicao-bff/session" && req.method === "GET") {
          res.setHeader("Cache-Control", "no-store");
          if (token === tokenSemente) return send(200, identidade("manager"));
          if (estado.tokenEmitido && token === estado.tokenEmitido && !estado.revogado) {
            return send(200, identidade("manager"));
          }
          return send(401, { error: { code: "unauthenticated", message: "Sessão inválida." } });
        }
        if (p === "/api/v1/expedicao-bff/session/logout" && req.method === "POST") {
          res.setHeader("Cache-Control", "no-store");
          if (estado.tokenEmitido && token === estado.tokenEmitido && !estado.revogado) {
            estado.revogado = true;
            estado.logouts += 1;
            escreverPos();
            return send(200, { data: { revoked: true } });
          }
          return send(401, { error: { code: "unauthenticated", message: "Sessão inválida." } });
        }
        estado.erros.push(`${req.method} ${p} não implementado no mock`);
        return send(404, { error: { code: "not_found" } });
      });
    });
    await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${srv.address().port}`;
  });

  afterAll(async () => {
    await new Promise((ok) => srv.close(ok));
    rmSync(dir, { recursive: true, force: true });
  });

  it("emite via exchange, consome no BFF, revoga no logout, rejeita reuso com 401 e não vaza token", async () => {
    const rodada = join(dir, "rodada-p01");
    const umMinuto = new Date().toISOString();
    const env = {
      G2_URL_BFF: base,
      G2_URL_PUBLICO: base,
      G2_CONTAGENS_ARQUIVO: join(dir, "snapshot.json"),
      G2_POS_CONDICOES_CMD: `${process.execPath} ${posCmd}`,
      G2_EXPEDICAO_BFF_SESSION_A_MANAGER: tokenSemente,
      G2_EXPEDICAO_SSO_SERVICE_SECRET: segredo,
      G2_SSO_JWT_KEYS: JSON.stringify({ v1: { alg: "EdDSA", private_key_pem: privatePem } }),
      G2_SSO_JWT_KID: "v1",
      G2_ORGANIZACAO_A: orgA,
      G2_MAPA_USUARIOS: join(dir, "mapa.json"),
      G2_POS_CONDICOES_DESDE: umMinuto,
    };
    const r = await executarRodada({
      catalogoDir: CATALOGO,
      rodadaDir: rodada,
      heads: HEADS,
      operador: "Testes",
      env,
      somente: { caso: "ADV-AUTH-P01" },
    });
    const rec = r.registros.find((x) => x.id === "ADV-AUTH-P01");
    expect(estado.erros).toEqual([]);
    expect(rec.status, rec.resultado).toBe("PASS");
    expect(rec.provas.length).toBe(5);
    expect(estado.claimVerificado).toBe(true);
    expect(rec.provas.some((p) => p.nome.includes("emitida pelo exchange"))).toBe(true);
    expect(rec.provas.some((p) => p.nome.includes("reusando a sessão exs_ emitida"))).toBe(true);
    const arquivos = [
      "RESULTADOS.json",
      "RELATORIO.md",
      ...readdirSync(join(rodada, "logs")).map((n) => join("logs", n)),
    ];
    for (const rel of arquivos) {
      const texto = readFileSync(join(rodada, rel), "utf8");
      expect(texto).not.toContain(estado.tokenEmitido);
      expect(texto).not.toContain(segredo);
    }
    const resultados = readFileSync(join(rodada, "RESULTADOS.json"), "utf8");
    expect(resultados).toMatch(/"authorization":\s*"Bearer \*\*\*"/i);
    expect(resultados).not.toContain("exs_emitido_sintetico");
  });
});

describe("P6: checklist de refs só por nome + verificador fail-closed", () => {
  it("checklist runner: 0/48 ausentes -> rc=1; 48/48 sintéticas -> rc=0; só nomes na saída", () => {
    try {
      const vazio = execFileSync(process.execPath, [CHECKLIST], {
        env: { PATH: process.env.PATH },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      expect(vazio).toBeTruthy();
    } catch (e) {
      expect(e.status).toBe(1);
      const doc = JSON.parse(e.stdout);
      expect(doc.total_obrigatorias).toBe(48);
      expect(doc.presentes).toBe(0);
      expect(doc.ausentes).toHaveLength(48);
      expect(doc.segredos_curtos).toEqual([]);
    }
    const nomes = JSON.parse(execFileSync(process.execPath, [CHECKLIST, "--listar"], { encoding: "utf8" }));
    const env = { PATH: process.env.PATH };
    for (const n of nomes.obrigatorias) {
      if (n === "G2_URL_ZONA" || n === "G2_URL_BFF") env[n] = "http://127.0.0.1:18080";
      else if (n === "G2_ORIGEM_BFF") env[n] = "http://127.0.0.1:18080";
      else if (n.includes("SECRET") || n.startsWith("G2_WEBHOOK_SECRET")) env[n] = `sintetico-${n}-${"x".repeat(32)}`;
      else if (n.startsWith("G2_EXPEDICAO_BFF_SESSION_")) env[n] = `exs_${n}_${"y".repeat(40)}`;
      else env[n] = `sintetico-${n}`;
    }
    const pos = JSON.parse(execFileSync(process.execPath, [CHECKLIST], { env, encoding: "utf8" }));
    expect(pos.presentes).toBe(48);
    expect(pos.ausentes).toEqual([]);
    expect(pos.segredos_curtos).toEqual([]);
    const serializado = JSON.stringify(pos);
    expect(serializado).not.toContain("sintetico-G2_API_KEY_A");
    expect(serializado).not.toContain("exs_G2_EXPEDICAO_BFF_SESSION_A_MANAGER");
  });

  it("verificador de pós-condições fail-closed sem G2_NEXUS_DB_URL (rc=2)", () => {
    try {
      execFileSync(process.execPath, [VERIFICADOR], { env: { PATH: process.env.PATH }, encoding: "utf8" });
      throw new Error("deveria falhar fechado");
    } catch (e) {
      expect(e.status).toBe(2);
      expect(String(e.stderr)).toContain("G2_NEXUS_DB_URL");
    }
  });

  it("F-1: verificador não põe a URL/senha no argv do psql nem na saída de erro", () => {
    const dir = tempDir("g2-psql-f1-");
    try {
      const fakeJs = join(dir, "fake-psql.mjs");
      const fakeSh = join(dir, "fake-psql.sh");
      const fakeOut = join(dir, "fake-out.json");
      writeFileSync(
        fakeJs,
        `import { writeFileSync } from "node:fs";
writeFileSync(process.env.FAKE_OUT, JSON.stringify({
  argv: process.argv.slice(2),
  host: process.env.PGHOST,
  user: process.env.PGUSER,
  database: process.env.PGDATABASE,
  temUrlEnv: Boolean(process.env.G2_NEXUS_DB_URL),
}));
process.stderr.write("erro simulado com " + (process.env.PGPASSWORD || ""));
process.exit(1);`,
      );
      writeFileSync(fakeSh, `#!/bin/sh\nexec "${process.execPath}" "${fakeJs}" "$@"\n`);
      execFileSync("chmod", ["755", fakeSh]);
      const senha = "SENHA_SINTETICA_NAO_VAZAR_9F3A";
      const dbUrl = `postgresql://leitor:${senha}@db.staging.invalid:5432/staging`;
      let erro = null;
      try {
        execFileSync(process.execPath, [VERIFICADOR], {
          env: {
            PATH: process.env.PATH,
            G2_NEXUS_DB_URL: dbUrl,
            G2_PSQL_BIN: fakeSh,
            FAKE_OUT: fakeOut,
          },
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeTruthy();
      expect(erro.status).toBe(2);
      const saida = `${erro.stdout ?? ""}\n${erro.stderr ?? ""}`;
      expect(saida).not.toContain(senha);
      expect(saida).not.toContain("postgresql://");
      expect(saida).not.toContain("leitor:");
      const visto = JSON.parse(readFileSync(fakeOut, "utf8"));
      expect(visto.argv.join(" ")).not.toContain(senha);
      expect(visto.argv.join(" ")).not.toContain("postgresql://");
      expect(visto.argv).not.toContain(dbUrl);
      expect(visto.host).toBe("db.staging.invalid");
      expect(visto.user).toBe("leitor");
      expect(visto.database).toBe("staging");
      expect(visto.temUrlEnv).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("F-4: redator mascara URL postgres(ql)://, G2_NEXUS_DB_URL e G2_SSO_JWT_KEYS", () => {
    const r = criarRedator();
    registrarSegredosDoAmbiente(
      r,
      {
        G2_NEXUS_DB_URL: "postgresql://leitor:SENHA_ENV_NAO_VAZAR@db.staging.invalid/staging",
        G2_SSO_JWT_KEYS: '{"v1":{"private_key_pem":"PEM_SINTETICO_NAO_VAZAR"}}',
      },
      fixtures,
    );
    const url = r.texto("banco postgresql://outro:senha-outra-123@db.exemplo/staging");
    expect(url).toContain("postgresql://***@db.exemplo/staging");
    expect(url).not.toContain("senha-outra-123");
    expect(r.texto("valor postgresql://leitor:SENHA_ENV_NAO_VAZAR@db.staging.invalid/staging")).not.toContain(
      "SENHA_ENV_NAO_VAZAR",
    );
    expect(r.texto('keys {"v1":{"private_key_pem":"PEM_SINTETICO_NAO_VAZAR"}}')).not.toContain(
      "PEM_SINTETICO_NAO_VAZAR",
    );
  });

  it("ADV-API-21: verificador escaneia log/Sentry só por contagem e força sessão read-only", () => {
    const dir = tempDir("g2-logscan-");
    try {
      const fakeJs = join(dir, "fake-psql.mjs");
      const fakeSh = join(dir, "fake-psql.sh");
      const seenOut = join(dir, "psql-seen.json");
      writeFileSync(
        fakeJs,
        `import { writeFileSync } from "node:fs";
const sql = process.argv[process.argv.length - 1] || "";
writeFileSync(process.env.SEEN_OUT, JSON.stringify({
  argv: process.argv.slice(2),
  pgoptions: process.env.PGOPTIONS || "",
  pghost: process.env.PGHOST || "",
}));
let out = "";
if (sql.includes("transaction_read_only")) out = "on\\n";
else if (sql.includes("FROM public.organizations WHERE slug")) out = "a1000000-0000-4000-8000-0000000000a1\\n";
else if (sql.includes("to_regclass")) out = "false\\n";
else if (sql.includes("metadata::text")) out = "0\\n";
process.stdout.write(out);`,
      );
      writeFileSync(fakeSh, `#!/bin/sh\nexec "${process.execPath}" "${fakeJs}" "$@"\n`);
      execFileSync("chmod", ["755", fakeSh]);
      const tokenSintetico = "exs_sintetico_nao_pode_vazar_1234567890";
      const logLimpo = join(dir, "log-limpo.txt");
      const logSujo = join(dir, "log-sujo.txt");
      writeFileSync(logLimpo, "2026-12-27 request GET /orders 200 token=*** authorization: Bearer ***\n");
      writeFileSync(logSujo, `evento sentry authorization: Bearer ${tokenSintetico} fim\n`);
      const rodar = (arquivo) =>
        JSON.parse(
          execFileSync(process.execPath, [VERIFICADOR], {
            env: {
              PATH: process.env.PATH,
              G2_NEXUS_DB_URL: "postgresql://leitor:SENHA_NAO_VAZAR@db.staging.invalid:5432/staging",
              G2_PSQL_BIN: fakeSh,
              SEEN_OUT: seenOut,
              G2_LOG_SCAN_ARQUIVO: arquivo,
            },
            encoding: "utf8",
          }),
        );
      const limpo = rodar(logLimpo);
      expect(limpo.logs_sentry).toMatchObject({ escaneado: true, vazamentos: 0, sem_segredo: true });
      expect(limpo.logs_sentry.por_padrao).toMatchObject({ token_exs: 0, bearer: 0, credencial_campo: 0 });
      const visto = JSON.parse(readFileSync(seenOut, "utf8"));
      expect(visto.pgoptions).toContain("default_transaction_read_only=on");
      expect(visto.argv.join(" ")).not.toContain("SENHA_NAO_VAZAR");
      expect(visto.argv.join(" ")).not.toContain("postgresql://");
      const sujoTexto = execFileSync(process.execPath, [VERIFICADOR], {
        env: {
          PATH: process.env.PATH,
          G2_NEXUS_DB_URL: "postgresql://leitor:SENHA_NAO_VAZAR@db.staging.invalid:5432/staging",
          G2_PSQL_BIN: fakeSh,
          SEEN_OUT: seenOut,
          G2_LOG_SCAN_ARQUIVO: logSujo,
        },
        encoding: "utf8",
      });
      expect(sujoTexto).not.toContain(tokenSintetico);
      const sujo = JSON.parse(sujoTexto);
      expect(sujo.logs_sentry.escaneado).toBe(true);
      expect(sujo.logs_sentry.vazamentos).toBeGreaterThanOrEqual(1);
      expect(sujo.logs_sentry.sem_segredo).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
