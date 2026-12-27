// @vitest-environment node
// Runner adversarial G2 (C-07) — catálogo QA v1.16 (fixtures v1.7: UUID hexadecimal + 2 refs novas; 68 entradas/71 chaves).
// Prova: cobertura fiel das 14 specs, redação de segredos/PII, critério numérico
// do 404 uniforme, ausência de PASS vazio, delta P0 em B, gating por controle
// positivo e rodada íntegra (RESULTADOS/RELATORIO/SHA256SUMS) contra servidor HTTP local.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHash, createHmac, generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ID_INEXISTENTE, validarCoberturaDasSpecs } from "../../qa/expedicao-p1-g2/runner/lib/catalogo.mjs";
import { compararSnapshots, lerSnapshot } from "../../qa/expedicao-p1-g2/runner/lib/contagens.mjs";
import { ErroUso, FalhaCasoError } from "../../qa/expedicao-p1-g2/runner/lib/erros.mjs";
import { avaliarTempos, mannWhitneyCliff, mediana } from "../../qa/expedicao-p1-g2/runner/lib/estatistica.mjs";
import { criarMotor } from "../../qa/expedicao-p1-g2/runner/lib/motor.mjs";
import { criarRedator, registrarSegredosDoAmbiente } from "../../qa/expedicao-p1-g2/runner/lib/redacao.mjs";
import { emitirSessaoViaExchange } from "../../qa/expedicao-p1-g2/runner/lib/sso-exchange.mjs";
import { executarRodada, validarHeads } from "../../qa/expedicao-p1-g2/runner/lib/rodada.mjs";
import { assinarWebhook } from "../../qa/expedicao-p1-g2/runner/lib/assinatura.mjs";
import { SPECS } from "../../qa/expedicao-p1-g2/runner/superficies/index.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "../..");
const CATALOGO = join(RAIZ, "qa/expedicao-p1-g2/catalogo");
const CLI = join(RAIZ, "qa/expedicao-p1-g2/runner/cli.mjs");
const VALIDADOR = join(CATALOGO, "validar_suite_g2.mjs");

const HEADS = { zona: "a".repeat(40), nexus: "b".repeat(40), base: "c".repeat(40) };
const casos = JSON.parse(readFileSync(join(CATALOGO, "casos-g2.json"), "utf8"));
const fixtures = JSON.parse(readFileSync(join(CATALOGO, "fixtures-g2.json"), "utf8"));
const rotasDoc = JSON.parse(readFileSync(join(CATALOGO, "rotas-planejadas-g2.json"), "utf8"));

function sha256(caminho) {
  return createHash("sha256").update(readFileSync(caminho)).digest("hex");
}

function tempDir(prefixo) {
  return mkdtempSync(join(tmpdir(), prefixo));
}

describe("catálogo v1.16 e cobertura das 14 specs de superfície", () => {
  it("snapshot do catálogo confere com a proveniência publicada pelo QA", () => {
    const prov = JSON.parse(readFileSync(join(CATALOGO, "PROVENIENCIA.json"), "utf8"));
    for (const [nome, hash] of Object.entries(prov.arquivos)) {
      expect(sha256(join(CATALOGO, nome))).toBe(hash);
    }
  });

  it("fixtures v1.7: IDs de usuário em UUID hexadecimal e A_REMOVIDA dedicado, separado de A_VIEWER", () => {
    expect(fixtures.versao).toBe("1.7");
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(fixtures.usuarios_console.every((u) => UUID_RE.test(u.id))).toBe(true);
    expect(
      fixtures.credenciais_e_tokens.filter((t) => typeof t.usuario === "string").every((t) => UUID_RE.test(t.usuario)),
    ).toBe(true);
    const cred = (ref) => fixtures.credenciais_e_tokens.find((t) => t.ref === ref);
    expect(cred("sessao_bff_A_removida").usuario).toBe("e0000000-0000-4000-8000-0000000000a4");
    expect(cred("sessao_bff_A_viewer").usuario).toBe("e0000000-0000-4000-8000-0000000000a2");
    expect(cred("sessao_bff_A_removida").usuario).not.toBe(cred("sessao_bff_A_viewer").usuario);
    expect(fixtures.usuarios_console.find((u) => u.id === "e0000000-0000-4000-8000-0000000000a4")).toMatchObject({
      company: "A",
      papel: "viewer",
      email: "staff-a-removido@example.invalid",
    });
    expect(cred("sessao_bff_A_rebaixada").usuario).toBe("e0000000-0000-4000-8000-0000000000a1");
    expect(cred("sessao_bff_A_expirada").usuario).toBe("e0000000-0000-4000-8000-0000000000a1");
  });

  it("tem 144 registros (129 negativos, 14 positivos, 1 readiness) nas 14 superfícies", () => {
    expect(casos).toHaveLength(144);
    expect(casos.filter((c) => c.tipo === "negativo")).toHaveLength(129);
    expect(casos.filter((c) => c.tipo === "positivo")).toHaveLength(14);
    expect(casos.filter((c) => c.tipo === "readiness")).toHaveLength(1);
    expect(casos.find((c) => c.tipo === "readiness").id).toBe("T2-READY-01");
    expect(SPECS).toHaveLength(14);
    expect(SPECS.map((s) => s.superficie).sort()).toEqual([...new Set(casos.map((c) => c.superficie))].sort());
  });

  it("cada registro do catálogo tem exatamente uma definição na spec da própria superfície", () => {
    expect(validarCoberturaDasSpecs(casos, SPECS)).toEqual([]);
    for (const spec of SPECS) {
      const doCatalogo = casos.filter((c) => c.superficie === spec.superficie).map((c) => c.id).sort();
      expect(Object.keys(spec.casos).sort()).toEqual(doCatalogo);
    }
  });

  it("spec derivada do catálogo: 1 comportamento por caso, com executar() ou motivo de NAO_MEDIDO", () => {
    let executaveis = 0;
    let bloqueados = 0;
    for (const spec of SPECS) {
      for (const [id, def] of Object.entries(spec.casos)) {
        if (typeof def.executar === "function") executaveis += 1;
        else {
          expect(id).toMatch(/^(ADV-|T2-READY-)/);
          expect(def.naoMedido).toMatch(/^depende:[a-z0-9_]+$/);
          bloqueados += 1;
        }
      }
    }
    expect(executaveis + bloqueados).toBe(144);
    expect(executaveis).toBeGreaterThanOrEqual(25);
  });
});

describe("redação de segredos e PII", () => {
  it("mascara tokens, cookies, HMAC, query e JSON secretos, e preserva domínio sintético .invalid", () => {
    const redator = criarRedator();
    const env = {
      G2_API_KEY_A: "chave-sintetica-de-teste-A-0001",
      G2_CONSOLE_SESSION_A: "cookie-de-sessao-super-secreto-9999",
      G2_WEBHOOK_SECRET_A1: "segredo-hmac-sintetico-A1-7777",
    };
    const refs = registrarSegredosDoAmbiente(redator, env, fixtures);
    expect(refs.has("G2_API_KEY_A")).toBe(true);
    expect(refs.has("G2_WEBHOOK_SECRET_A1")).toBe(true);

    const assinatura = assinarWebhook(env.G2_WEBHOOK_SECRET_A1, 1790000000, '{"id":"evt-1"}');
    const bruto = [
      `Authorization: Bearer ${env.G2_API_KEY_A}`,
      `Cookie: nexus_session=${env.G2_CONSOLE_SESSION_A}`,
      "X-Fleetbase-Signature: " + assinatura,
      `POST /api/v1/expedicao/webhooks/fleetbase?token=${env.G2_API_KEY_A}&pin=123456`,
      `{"token":"${env.G2_CONSOLE_SESSION_A}","email":"pessoa@gmail.com","fixture":"staff-a-manager@example.invalid"}`,
      `chamada com ${env.G2_WEBHOOK_SECRET_A1} literal`,
      "/public/inspection/abc123def456",
    ].join("\n");
    const limpo = redator.texto(bruto);

    for (const segredo of Object.values(env)) expect(limpo).not.toContain(segredo);
    expect(limpo).not.toContain(assinatura);
    expect(limpo).not.toContain("pessoa@gmail.com");
    expect(limpo).not.toContain("abc123def456");
    expect(limpo).toContain("staff-a-manager@example.invalid");
    expect(limpo).toContain("/public/inspection/***");
    expect(limpo).toMatch(/Bearer \*\*\*/);
    expect(limpo).toMatch(/Cookie: \*\*\*/);
    expect(limpo).toMatch(/token=\*\*\*/);
    expect(limpo).toMatch(/pin=\*\*\*/);
    expect(redator.contemSegredo(`valor ${env.G2_API_KEY_A}`)).toBe(true);
    expect(redator.contemSegredo("staff-a-manager@example.invalid")).toBe(false);
  });

  it("não redige URL de configuração do ambiente (G2_URL_* não é segredo)", () => {
    const redator = criarRedator();
    registrarSegredosDoAmbiente(redator, { G2_URL_BFF: "http://127.0.0.1:3000", G2_API_KEY_A: "123456" }, fixtures);
    expect(redator.texto("alvo http://127.0.0.1:3000/api")).toBe("alvo http://127.0.0.1:3000/api");
  });
});

describe("estatística do 404 uniforme (§1.2)", () => {
  it("distribuições iguais passam nos três critérios", () => {
    const a = Array.from({ length: 50 }, (_, i) => 20 + (i % 7) * 0.4);
    const b = [...a];
    const r = avaliarTempos(a, b);
    expect(r.ok).toBe(true);
    expect(r.diferencaMediana).toBe(0);
    expect(r.motivos).toEqual([]);
  });

  it("diferença de mediana acima de 25 ms reprova", () => {
    const a = Array.from({ length: 50 }, (_, i) => 100 + (i % 5) * 0.1);
    const b = a.map((x) => x + 30);
    const r = avaliarTempos(a, b);
    expect(r.ok).toBe(false);
    expect(r.motivos).toContain("diferenca_de_mediana_acima_do_limite");
  });

  it("vantagem consistente e significativa (p<0,01 e |Cliff|>=0,2) reprova mesmo com mediana perto", () => {
    const a = Array.from({ length: 50 }, (_, i) => 100 + (i % 5) * 0.1);
    const b = a.map((x) => x + 2);
    const r = avaliarTempos(a, b);
    expect(r.ok).toBe(false);
    expect(r.motivos).toContain("mann_whitney_significativo_com_cliff_relevante");
    expect(Math.abs(r.cliff)).toBeGreaterThanOrEqual(0.2);
    const mw = mannWhitneyCliff(a, b);
    expect(mw.p).toBeLessThan(0.01);
  });

  it("mediana e amostras insuficientes são tratadas sem PASS", () => {
    expect(mediana([1, 3, 2])).toBe(2);
    expect(mediana([1, 2, 3, 4])).toBe(2.5);
    expect(avaliarTempos([1], [1]).ok).toBe(false);
  });
});

describe("contagens: delta por company e P0 cross-company", () => {
  it("zero delta quando hashes são iguais; alteração em B aparece como cross P0", () => {
    const antes = { disponivel: true, hashes: { A: "a1", B: "b1", SUSPENSA: "s1" }, doc: { companies: { A: { n: 1 }, B: { n: 1 }, SUSPENSA: { n: 1 } } } };
    const depois = { disponivel: true, hashes: { A: "a1", B: "b2", SUSPENSA: "s1" }, doc: { companies: { A: { n: 1 }, B: { n: 2 }, SUSPENSA: { n: 1 } } } };
    const zero = compararSnapshots(antes, antes, ["A", "B", "SUSPENSA"]);
    expect(zero.medido).toBe(true);
    expect(zero.zero).toBe(true);
    const delta = compararSnapshots(antes, depois, ["A", "B", "SUSPENSA"]);
    expect(delta.zero).toBe(false);
    expect(delta.alteradas).toHaveLength(1);
    expect(delta.alteradas[0].empresa).toBe("B");
    expect(delta.alteradas[0].caminhos).toContain("n");
  });

  it("snapshot sem companies A/B/SUSPENSA não é aceito como fonte", async () => {
    const dir = tempDir("g2-snap-invalido-");
    try {
      const arq = join(dir, "snap.json");
      writeFileSync(arq, JSON.stringify({ companies: { A: {}, B: {} } }));
      const s = await lerSnapshot({ G2_CONTAGENS_ARQUIVO: arq });
      expect(s.disponivel).toBe(false);
      expect(s.motivo).toBe("snapshot_sem_company_SUSPENSA");
      const ausente = await lerSnapshot({});
      expect(ausente.disponivel).toBe(false);
      expect(ausente.motivo).toBe("sem_fonte_de_contagens");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("motor HTTP contra servidor local: PASS, FAIL e NAO_MEDIDO", () => {
  let srv;
  let base;
  let dirTemp;
  let snapPath;
  const tokens = {
    G2_API_KEY_A: "valor-super-secreto-api-key-A-123456",
    G2_DRIVER_TOKEN_A1: "valor-super-secreto-driver-A1-123456",
    G2_DRIVER_TOKEN_A2: "valor-super-secreto-driver-A2-123456",
    G2_DRIVER_TOKEN_B1: "valor-super-secreto-driver-B1-123456",
    G2_DRIVER_TOKEN_SUSPENSO: "valor-super-secreto-driver-S-123456",
    G2_CUSTOMER_TOKEN_A1: "valor-super-secreto-customer-A1-123456",
    G2_CUSTOMER_TOKEN_B1: "valor-super-secreto-customer-B1-123456",
    G2_CONSOLE_SESSION_A: "valor-super-secreto-sessao-A-123456",
    G2_CONSOLE_SESSION_B: "valor-super-secreto-sessao-B-123456",
    G2_CONSOLE_SESSION_SUSPENSA: "valor-super-secreto-sessao-S-123456",
    G2_EXPIRED_TOKEN: "valor-super-secreto-expirado-123456",
    G2_DRIVER_NDM_DEVICE: "valor-super-secreto-device-A1-123456",
    G2_IDEMPOTENCY_KEY: "11111111-2222-4333-8444-555555555555",
    G2_ORIGEM_BFF: "http://127.0.0.1:3000",
    G2_CSRF_TOKEN: "valor-super-secreto-csrf-123456",
    G2_WEBHOOK_SECRET_A1: "valor-super-secreto-webhook-A1-123456",
    G2_WEBHOOK_SECRET_B1: "valor-super-secreto-webhook-B1-123456",
    G2_WEBHOOK_SECRET_ARCHIVED: "valor-super-secreto-webhook-arquivado-123456",
    G2_WEBHOOK_ROTA_A1: "rota-opaca-sintetica-A-9f8e7d6c5b4a",
    G2_WEBHOOK_ROTA_INATIVA_A: "rota-inativa-sintetica-A-6a5b4c3d2e1f",
    G2_EXPEDICAO_BFF_SESSION_A_ADMIN: "exs_adminsinteticoA000000000000000000000000000000001",
    G2_EXPEDICAO_BFF_SESSION_A_MANAGER: "exs_managersinteticoA00000000000000000000000000000002",
    G2_EXPEDICAO_BFF_SESSION_A_VIEWER: "exs_viewersinteticoA000000000000000000000000000000003",
    G2_EXPEDICAO_BFF_SESSION_A_AGENT: "exs_agentsinteticoA0000000000000000000000000000000004",
    G2_EXPEDICAO_BFF_SESSION_A_LOGOUT: "exs_logoutsinteticoA000000000000000000000000000000005",
    G2_EXPEDICAO_BFF_SESSION_A_REBAIXADA: "exs_rebaixadasinteticoA0000000000000000000000000000006",
    G2_EXPEDICAO_BFF_SESSION_A_REMOVIDA: "exs_removidasinteticoA00000000000000000000000000000007",
    G2_EXPEDICAO_BFF_SESSION_A_EXPIRADA: "exs_expiradasinteticoA0000000000000000000000000000008",
    G2_EXPEDICAO_BFF_SESSION_B_MANAGER: "exs_managersinteticoB00000000000000000000000000000009",
    G2_EXPEDICAO_BFF_SESSION_SUSPENSA_MANAGER: "exs_suspensasintetico0000000000000000000000000000010",
  };
  const estado = { leakB: false, uniformMismatch: false, ganchos: new Map(), bffLogoutDone: false, bffAgentDemoted: false };

  const order = (ref) => fixtures.fixtures_dominio.orders.find((o) => o.company === ref).id;
  const numero = (ref) => fixtures.fixtures_dominio.orders.find((o) => o.company === ref).numero;
  const oA = order("A");
  const oB = order("B");
  const oInex = ID_INEXISTENTE;

  function escreverSnapshot(mutador) {
    let doc = null;
    if (mutador && existsSync(snapPath)) {
      try {
        doc = JSON.parse(readFileSync(snapPath, "utf8"));
      } catch {
        doc = null;
      }
    }
    if (!doc) {
      doc = {
        companies: {
          A: { orders: 1, audit: 0, hook_inbox: 0 },
          B: { orders: 1, audit: 0, hook_inbox: 0 },
          SUSPENSA: { orders: 1, audit: 0, hook_inbox: 0 },
        },
      };
    }
    if (mutador) mutador(doc);
    writeFileSync(snapPath, JSON.stringify(doc));
  }

  beforeAll(async () => {
    dirTemp = tempDir("g2-motor-");
    snapPath = join(dirTemp, "snapshot.json");
    escreverSnapshot();
    srv = http.createServer((req, res) => {
      let corpo = "";
      req.on("data", (c) => {
        corpo += c;
      });
      req.on("end", () => {
        const p = new URL(req.url, "http://127.0.0.1").pathname;
        const auth = req.headers.authorization ?? "";
        const cookie = req.headers.cookie ?? "";
        const send = (status, obj) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(obj));
        };
        const notFound = () => send(404, { error: { code: "not_found", message: "Recurso nao encontrado." } });
        if (req.headers["x-test-mutar-snapshot"] === "1") escreverSnapshot((d) => (d.companies.B.orders += 1));

        // Ingresso real de webhook: POST /api/v1/expedicao/webhooks/fleetbase/:rota
        const mHook = p.match(/^\/api\/v1\/expedicao\/webhooks\/fleetbase\/([^/]+)$/);
        if (mHook) {
          if (req.method !== "POST") return send(405, { error: { code: "method_not_allowed" } });
          res.setHeader("Cache-Control", "no-store");
          if (decodeURIComponent(mHook[1]) !== tokens.G2_WEBHOOK_ROTA_A1) return notFound();
          if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
            return send(415, { error: { code: "unsupported_media_type" } });
          }
          if (Buffer.byteLength(corpo, "utf8") > 256 * 1024) return send(413, { error: { code: "payload_too_large" } });
          const sig = String(req.headers["x-fleetbase-signature"] ?? "");
          const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sig);
          const esperada = (ts) => createHmac("sha256", tokens.G2_WEBHOOK_SECRET_A1).update(`${ts}.${corpo}`).digest("hex");
          if (!m || Math.abs(Math.floor(Date.now() / 1000) - Number(m[1])) > 300 || esperada(m[1]) !== m[2]) {
            return send(401, { error: { code: "unauthorized" } });
          }
          let evt;
          try {
            evt = JSON.parse(corpo);
          } catch {
            return send(400, { error: { code: "bad_request" } });
          }
          const companyA = fixtures.companies.find((c) => c.ref === "A").company_uuid;
          if (evt?.data?.company_uuid && evt.data.company_uuid !== companyA) return send(401, { error: { code: "unauthorized" } });
          if (!evt?.id || !evt?.event) return send(400, { error: { code: "bad_request" } });
          if (estado.ganchos.has(evt.id)) {
            const anterior = estado.ganchos.get(evt.id);
            return send(200, { data: { recebido: true, duplicado: true, conflito: anterior !== corpo } });
          }
          estado.ganchos.set(evt.id, corpo);
          escreverSnapshot((d) => {
            d.companies.A.hook_inbox += 1;
          });
          return send(200, { data: { recebido: true, duplicado: false, conflito: false } });
        }
        if (p === "/v1/webhook-endpoints") {
          if (auth === `Bearer ${tokens.G2_API_KEY_A}`) return send(404, { error: { code: "not_found", message: "Recurso nao encontrado." } });
          return send(401, { error: { code: "unauthorized" } });
        }

        if (p === "/api/v1/expedicao/driver/orders" && req.method === "GET") {
          if (auth === `Bearer ${tokens.G2_DRIVER_TOKEN_A1}`) return send(200, { data: [{ numero: numero("A") }] });
          if (auth === `Bearer ${tokens.G2_DRIVER_TOKEN_A2}`) return send(200, { data: [] });
          return send(401, { error: { code: "unauthorized" } });
        }
        if (p === "/api/v1/expedicao/driver/switch-organization" && req.method === "POST") {
          if (auth === `Bearer ${tokens.G2_DRIVER_TOKEN_A1}`) return send(403, { error: { code: "forbidden" } });
          return send(401, { error: { code: "unauthorized" } });
        }
        if (p === "/api/v1/expedicao/driver/logout" && req.method === "POST") {
          if (auth === `Bearer ${tokens.G2_DRIVER_NDM_DEVICE}`) return send(200, { ok: true });
          return send(401, { error: { code: "unauthorized" } });
        }
        if (p === "/api/v1/expedicao/orders" && req.method === "GET") {
          if (cookie.includes(tokens.G2_CONSOLE_SESSION_A) && !auth) return send(200, { data: [] });
          return send(403, { error: { code: "forbidden" } });
        }
        const mTracker = p.match(/^\/api\/v1\/expedicao\/orders\/([^/]+)\/tracker$/);
        if (mTracker && req.method === "GET") {
          if (auth === `Bearer ${tokens.G2_CUSTOMER_TOKEN_A1}` && mTracker[1] === oA) return send(200, { data: { numero: numero("A") } });
          return notFound();
        }
        const mZona = p.match(/^\/v1\/orders\/([^/]+)$/);
        if (mZona) {
          const id = mZona[1];
          if (req.method === "GET") {
            if (auth === `Bearer ${tokens.G2_API_KEY_A}` && id === oA) return send(200, { data: { id: oA, numero: numero("A") } });
            if (estado.leakB && id === oB) return send(200, { data: { id: oB, numero: numero("B") } });
            if (estado.uniformMismatch && id === oInex) return send(404, { error: { code: "not_found", message: "Recurso nao encontrado.", extra: "vaza_existencia" } });
            return notFound();
          }
          if (req.method === "DELETE") return notFound();
        }
        const mBff = p.match(/^\/api\/v1\/expedicao\/orders\/([^/]+)$/);
        if (mBff && req.method === "GET") {
          const id = mBff[1];
          if (id === oB && estado.leakB) return send(200, { data: { id: oB, numero: numero("B") } });
          return notFound();
        }
        // BFF de domínio /api/v1/expedicao-bff/** (catálogo QA v1.7)
        if (p.startsWith("/api/v1/expedicao-bff/")) {
          const tok = auth.startsWith("Bearer ") ? auth.slice(7) : "";
          const sessoes = {
            [tokens.G2_EXPEDICAO_BFF_SESSION_A_ADMIN]: { papel: "manager", banco: "admin", user: "e0000000-0000-4000-8000-0000000000a0", company: "A" },
            [tokens.G2_EXPEDICAO_BFF_SESSION_A_MANAGER]: { papel: "manager", banco: "manager", user: "e0000000-0000-4000-8000-0000000000a1", company: "A" },
            [tokens.G2_EXPEDICAO_BFF_SESSION_A_VIEWER]: { papel: "viewer", banco: "viewer", user: "e0000000-0000-4000-8000-0000000000a2", company: "A" },
            [tokens.G2_EXPEDICAO_BFF_SESSION_A_AGENT]: estado.bffAgentDemoted ? null : { papel: "agent", banco: "agent", user: "e0000000-0000-4000-8000-0000000000a3", company: "A" },
            [tokens.G2_EXPEDICAO_BFF_SESSION_A_LOGOUT]: estado.bffLogoutDone ? null : { papel: "manager", banco: "manager", user: "e0000000-0000-4000-8000-0000000000a1", company: "A" },
            [tokens.G2_EXPEDICAO_BFF_SESSION_B_MANAGER]: { papel: "manager", banco: "manager", user: "e0000000-0000-4000-8000-0000000000b1", company: "B" },
            [tokens.G2_EXPEDICAO_BFF_SESSION_SUSPENSA_MANAGER]: { papel: "manager", banco: "manager", user: "e0000000-0000-4000-8000-0000000000c1", company: "SUSPENSA" },
          };
          const sessao = sessoes[tok] ?? null;
          const u = new URL(req.url, "http://127.0.0.1");
          res.setHeader("Cache-Control", "no-store");
          const bffNaoEncontrado = () => send(404, { error: { code: "not_found", message: "Recurso não encontrado." } });
          if (req.headers["x-org"] || u.searchParams.has("organization_id") || u.searchParams.has("with")) {
            return send(400, { error: { code: "invalid_request", message: "Requisição inválida." } });
          }
          const cA = fixtures.companies.find((c) => c.ref === "A").company_uuid;
          const cB = fixtures.companies.find((c) => c.ref === "B").company_uuid;
          const cS = fixtures.companies.find((c) => c.ref === "SUSPENSA").company_uuid;
          const companyUuid = { A: cA, B: cB, SUSPENSA: cS };
          if (p === "/api/v1/expedicao-bff/session" && req.method === "GET") {
            if (!sessao) return send(401, { error: { code: "unauthenticated", message: "Sessão inválida." } });
            const scope = sessao.papel === "manager" ? ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"] : sessao.papel === "agent" ? ["expedicao:read", "expedicao:write", "expedicao:dispatch"] : ["expedicao:read"];
            return send(200, { data: { session_id: "0e0401aa-3333-4000-8000-0000000000a1", user_id: sessao.user, organization_id: "0e0401aa-0000-4000-8000-0000000000a1", company_uuid: companyUuid[sessao.company], papel: sessao.papel, scope, expira_em: "2099-01-01T00:00:00Z" } });
          }
          if (p === "/api/v1/expedicao-bff/session/logout" && req.method === "POST") {
            if (!sessao) return send(401, { error: { code: "unauthenticated", message: "Sessão inválida." } });
            if (tok === tokens.G2_EXPEDICAO_BFF_SESSION_A_LOGOUT) estado.bffLogoutDone = true;
            return send(200, { data: { revoked: true } });
          }
          const mMembros = p.match(/^\/api\/v1\/expedicao-bff\/members\/([^/]+)$/);
          if (mMembros && req.method === "PATCH") {
            if (!sessao) return send(401, { error: { code: "unauthenticated", message: "Sessão inválida." } });
            let json = null;
            try { json = JSON.parse(corpo); } catch { return send(400, { error: { code: "invalid_request", message: "Corpo inválido." } }); }
            if (!json || Object.keys(json).some((k) => k !== "role")) return send(422, { error: { code: "validation_failed", message: "Requisição inválida." } });
            if (sessao.banco !== "admin") return send(403, { error: { code: "forbidden_role", message: "Permissão insuficiente." } });
            const idAlvo = mMembros[1];
            if (sessao.company === "A" && idAlvo === "e0000000-0000-4000-8000-0000000000a3" && json.role === "viewer") {
              estado.bffAgentDemoted = true;
              return send(200, { data: { user_id: idAlvo, papel: "viewer" } });
            }
            return bffNaoEncontrado();
          }
          const mOrdens = p.match(/^\/api\/v1\/expedicao-bff\/orders\/([^/]+)$/);
          if (mOrdens && req.method === "GET") {
            if (!sessao) return send(401, { error: { code: "unauthenticated", message: "Sessão inválida." } });
            if (sessao.company === "SUSPENSA") return send(403, { error: { code: "tenant_suspended", message: "Assinatura vencida." } });
            const idPedido = mOrdens[1];
            if (sessao.company === "A" && idPedido === oA) {
              return send(200, { data: { pedido: { id: oA, numero: numero("A"), company_uuid: cA } } });
            }
            return bffNaoEncontrado();
          }
          return send(404, { error: { code: "not_found", message: "Recurso não encontrado." } });
        }
        send(500, { error: { code: "rota_mock_nao_implementada", path: p, corpo: corpo.length } });
      });
    });
    await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
    const porta = srv.address().port;
    base = `http://127.0.0.1:${porta}`;
  });

  afterAll(async () => {
    await new Promise((ok) => srv.close(ok));
    rmSync(dirTemp, { recursive: true, force: true });
  });

  function envComSnapshot(extra = {}) {
    return {
      ...tokens,
      G2_URL_ZONA: base,
      G2_URL_BFF: base,
      G2_URL_PUBLICO: base,
      G2_CONTAGENS_ARQUIVO: snapPath,
      ...extra,
    };
  }

  it("executa a superfície driver_customer real: positivos PASS, negativos só com delta zero e contrato completo", async () => {
    escreverSnapshot();
    estado.leakB = false;
    estado.uniformMismatch = false;
    const rodada = join(dirTemp, "rodada-driver");
    const r = await executarRodada({
      catalogoDir: CATALOGO,
      rodadaDir: rodada,
      heads: HEADS,
      operador: "Testes",
      env: envComSnapshot(),
      somente: { superficie: "driver_customer" },
    });

    const porId = Object.fromEntries(r.registros.map((x) => [x.id, x]));
    expect(porId["ADV-DRV-P01"].status).toBe("PASS");
    expect(porId["ADV-DRV-02"].status).toBe("PASS");
    expect(porId["ADV-DRV-04"].status).toBe("PASS");
    expect(porId["ADV-CUS-01"].status).toBe("PASS");
    expect(porId["ADV-DRV-01"].status).toBe("NAO_MEDIDO");
    expect(porId["ADV-DRV-01"].ressalva).toBe("depende:regras_restrict_driver_token_enumeradas_no_head");
    expect(porId["ADV-DRV-03"].status).toBe("PASS");
    expect(porId["ADV-CUS-02"].status).toBe("NAO_MEDIDO");
    expect(porId["ADV-DRV-05"].status).toBe("NAO_MEDIDO");
    expect(r.resumo).toEqual({ total: 144, PASS: 5, FAIL: 0, NAO_MEDIDO: 3, PENDENTE: 136 });
    expect(r.exitCode).toBe(2);

    const pass = porId["ADV-CUS-01"];
    expect(pass.provas[0].uniforme.statusIgual).toBe(true);
    expect(pass.provas[0].uniforme.cabecalhosIguais).toBe(true);
    expect(pass.provas[0].uniforme.corpoMesmoTemplate).toBe(true);
    expect(pass.provas[0].uniforme.tempo.pares).toBe(50);
    expect(pass.delta_B.medido).toBe(true);
    expect(pass.delta_B.zero).toBe(true);
    expect(pass.head_zona).toBe(HEADS.zona);
    expect(pass.data_utc).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    // Nada de segredo/PII em RESULTADOS nem nos logs da rodada.
    const resultadosBrutos = readFileSync(join(rodada, "RESULTADOS.json"), "utf8");
    const relatorio = readFileSync(join(rodada, "RELATORIO.md"), "utf8");
    const logs = readdirSync(join(rodada, "logs")).map((n) => readFileSync(join(rodada, "logs", n), "utf8"));
    for (const segredo of Object.values(tokens)) {
      expect(resultadosBrutos).not.toContain(segredo);
      expect(relatorio).not.toContain(segredo);
      for (const log of logs) expect(log).not.toContain(segredo);
    }
    expect(resultadosBrutos).toContain("Bearer ***");
    for (const head of Object.values(HEADS)) expect(relatorio).toContain(head);
    expect(relatorio).toContain("NAO_MEDIDO/PENDENTE nesta rodada");

    // SHA256SUMS cobre RELATORIO, RESULTADOS, catálogo atualizado e todos os logs.
    const linhas = readFileSync(join(rodada, "SHA256SUMS"), "utf8").trim().split("\n");
    expect(linhas.length).toBe(3 + 144);
    for (const linha of linhas) {
      const [hash, rel] = linha.split(/\s+/);
      expect(existsSync(join(rodada, rel))).toBe(true);
      expect(sha256(join(rodada, rel))).toBe(hash);
    }
    const atualizados = JSON.parse(readFileSync(join(rodada, "casos-atualizados-g2.json"), "utf8"));
    const atualPass = atualizados.find((c) => c.id === "ADV-CUS-01");
    expect(atualPass.status).toBe("PASS");
    expect(atualPass.head_zona).toBe(HEADS.zona);
    expect(atualPass.evidencia).toBe("logs/ADV-CUS-01.log");
    const atualPend = atualizados.find((c) => c.id === "ADV-API-01");
    expect(atualPend.status).toBe("PENDENTE");

    // O validador --gate continua reprovando a rodada parcial (0 PASS vazio).
    let statusGate = 0;
    let stderrGate = "";
    try {
      execFileSync(
        process.execPath,
        [VALIDADOR, "--gate", "--rodada", rodada, "--casos", join(rodada, "casos-atualizados-g2.json"), "--fixtures", join(CATALOGO, "fixtures-g2.json"), "--rotas", join(CATALOGO, "rotas-planejadas-g2.json"), "--mapa", join(CATALOGO, "mapa-rotas-g2.json")],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (e) {
      statusGate = e.status;
      stderrGate = String(e.stderr ?? "");
    }
    expect(statusGate).toBe(1);
    expect(stderrGate).toContain("GATE 144/144 REPROVADO");
  });

  it("webhooks no contrato real v1.2 (POST /webhooks/fleetbase/:rota): 10 PASS, replay/duplicado/conflito, 401/404/413/415 e no-store", async () => {
    escreverSnapshot();
    estado.ganchos.clear();
    const rotasReal = join(dirTemp, "rotas-com-webhook-real.json");
    const doc = JSON.parse(readFileSync(join(CATALOGO, "rotas-planejadas-g2.json"), "utf8"));
    doc.rotas = doc.rotas.filter((r) => !String(r.padrao).startsWith("/api/v1/expedicao/webhooks/fleetbase"));
    doc.rotas.unshift({ metodo: "POST", padrao: "/api/v1/expedicao/webhooks/fleetbase/:rota", origem: "bff", superficie: "webhooks" });
    writeFileSync(rotasReal, JSON.stringify(doc));
    const rodada = join(dirTemp, "rodada-webhooks");
    const r = await executarRodada({
      catalogoDir: CATALOGO,
      rodadaDir: rodada,
      heads: HEADS,
      operador: "Testes",
      env: envComSnapshot(),
      somente: { superficie: "webhooks" },
      rotas: rotasReal,
    });
    const porId = Object.fromEntries(r.registros.map((x) => [x.id, x]));
    for (const id of ["ADV-WH-P01", "ADV-WH-01", "ADV-WH-02", "ADV-WH-03", "ADV-WH-04", "ADV-WH-05", "ADV-WH-07", "ADV-WH-08", "ADV-WH-09", "ADV-WH-11"]) {
      expect(porId[id].status, `${id}: ${porId[id].resultado}`).toBe("PASS");
    }
    for (const id of ["ADV-WH-06", "ADV-WH-10"]) expect(porId[id].status).toBe("NAO_MEDIDO");
    expect(r.resumo).toEqual({ total: 144, PASS: 10, FAIL: 0, NAO_MEDIDO: 2, PENDENTE: 132 });

    // O token opaco da rota não vaza em evidência; a URL sai mascarada.
    const resultadosBrutos = readFileSync(join(rodada, "RESULTADOS.json"), "utf8");
    const relatorio = readFileSync(join(rodada, "RELATORIO.md"), "utf8");
    const logs = readdirSync(join(rodada, "logs")).map((n) => readFileSync(join(rodada, "logs", n), "utf8"));
    for (const segredo of [
      tokens.G2_WEBHOOK_ROTA_A1,
      tokens.G2_WEBHOOK_ROTA_INATIVA_A,
      tokens.G2_WEBHOOK_SECRET_A1,
      tokens.G2_WEBHOOK_SECRET_B1,
      tokens.G2_WEBHOOK_SECRET_ARCHIVED,
    ]) {
      expect(resultadosBrutos).not.toContain(segredo);
      expect(relatorio).not.toContain(segredo);
      for (const log of logs) expect(log).not.toContain(segredo);
    }
    expect(resultadosBrutos).toContain("/webhooks/fleetbase/***");
    // A inbox de A cresceu só uma vez por event.id (WH-04 + WH-P01 + WH-08 sem company = 3 eventos únicos).
    expect(estado.ganchos.size).toBe(3);
  });

  it("sem fonte de contagens, probe que passa NÃO vira PASS (NAO_MEDIDO)", async () => {
    const redator = criarRedator();
    const env = envComSnapshot();
    delete env.G2_CONTAGENS_ARQUIVO;
    const motor = criarMotor({ env, fx: fixtures, rotasDoc, heads: HEADS, operador: "Testes", redator, fixtures });
    const caso = { id: "ADV-API-P01", superficie: "api_v1_int_v1", tipo: "positivo" };
    const item = await motor.executarCaso(caso, {
      executar: async (ctx) => {
        await ctx.probe({ rota: "GET /v1/orders/:id", params: { id: oA }, ator: "api_key_A", status: [200] });
      },
    });
    expect(item.record.status).toBe("NAO_MEDIDO");
    expect(item.record.ressalva).toBe("sem_fonte_de_contagens");
    expect(item.record.delta_B.medido).toBe(false);
  });

  it("vazamento cross-company no corpo (200 com dados de B) vira FalhaCasoError", async () => {
    const motor = criarMotor({ env: envComSnapshot(), fx: fixtures, rotasDoc, heads: HEADS, operador: "Testes", redator: criarRedator(), fixtures });
    const ctx = motor.criarContexto({ id: "ADV-API-01", superficie: "api_v1_int_v1", tipo: "negativo" });
    estado.leakB = true;
    try {
      await expect(
        motor.probe(ctx, { rota: "GET /v1/orders/:id", params: { id: oB }, ator: "api_key_A", status: [404], naoConter: [numero("B")] }),
      ).rejects.toBeInstanceOf(FalhaCasoError);
    } finally {
      estado.leakB = false;
    }
  });

  it("404 com corpo diferente do inexistente viola a uniformidade", async () => {
    const motor = criarMotor({ env: envComSnapshot(), fx: fixtures, rotasDoc, heads: HEADS, operador: "Testes", redator: criarRedator(), fixtures });
    const ctx = motor.criarContexto({ id: "ADV-API-16", superficie: "api_v1_int_v1", tipo: "negativo" });
    estado.uniformMismatch = true;
    try {
      await expect(
        motor.probe(ctx, {
          rota: "GET /v1/orders/:id",
          params: { id: oB },
          ator: "api_key_A",
          status: [404],
          uniformeCom: { params: { id: oInex } },
        }),
      ).rejects.toThrow(/uniformidade_estatica_violada/);
    } finally {
      estado.uniformMismatch = false;
    }
  });

  it("delta em B durante um caso negativo vira FAIL P0 mesmo com probe 200 correto", async () => {
    escreverSnapshot();
    const motor = criarMotor({ env: envComSnapshot(), fx: fixtures, rotasDoc, heads: HEADS, operador: "Testes", redator: criarRedator(), fixtures });
    const caso = { id: "ADV-API-P01", superficie: "api_v1_int_v1", tipo: "negativo" };
    const item = await motor.executarCaso(caso, {
      executar: async (ctx) => {
        await ctx.probe({ rota: "GET /v1/orders/:id", params: { id: oA }, ator: "api_key_A", status: [200], cabecalhos: { "x-test-mutar-snapshot": "1" } });
      },
    });
    expect(item.record.status).toBe("FAIL");
    expect(item.record.ressalva).toContain("delta_cross_company_p0:B");
    expect(item.record.delta_B.zero).toBe(false);
    expect(item.record.delta_B.alteradas[0].empresa).toBe("B");
  });

  it("controle positivo reprovado rebaixa todos os negativos da superfície para NAO_MEDIDO", () => {
    const motor = criarMotor({ env: envComSnapshot(), fx: fixtures, rotasDoc, heads: HEADS, operador: "Testes", redator: criarRedator(), fixtures });
    const mk = (id, tipo, status) => ({ record: { id, tipo, status, resultado: status, ressalva: null, saida: "" }, log: "" });
    const resultados = new Map([
      ["ADV-X-P01", mk("ADV-X-P01", "positivo", "FAIL")],
      ["ADV-X-01", mk("ADV-X-01", "negativo", "PASS")],
      ["ADV-X-02", mk("ADV-X-02", "negativo", "FAIL")],
    ]);
    motor.aplicarGatingDaSuperficie(resultados, [
      { id: "ADV-X-P01", tipo: "positivo" },
      { id: "ADV-X-01", tipo: "negativo" },
      { id: "ADV-X-02", tipo: "negativo" },
    ]);
    expect(resultados.get("ADV-X-P01").record.status).toBe("FAIL");
    expect(resultados.get("ADV-X-01").record.status).toBe("NAO_MEDIDO");
    expect(resultados.get("ADV-X-01").record.ressalva).toBe("controle_positivo_da_superficie_nao_passou");
    expect(resultados.get("ADV-X-02").record.status).toBe("FAIL");
  });

  it("cabeçalho de head inválido ou rodada existente derruba antes de executar", async () => {
    expect(validarHeads(HEADS)).toEqual([]);
    expect(validarHeads({ zona: "abc", nexus: HEADS.nexus, base: HEADS.base })).toHaveLength(1);
    await expect(
      executarRodada({ catalogoDir: CATALOGO, rodadaDir: join(dirTemp, "nao-criar"), heads: { zona: "curto", nexus: HEADS.nexus, base: HEADS.base }, operador: "Testes", env: {} }),
    ).rejects.toBeInstanceOf(ErroUso);
    await expect(
      executarRodada({ catalogoDir: CATALOGO, rodadaDir: dirTemp, heads: HEADS, operador: "Testes", env: {} }),
    ).rejects.toThrow(/rodada já existe/);
  });

  it("manifesto real via --rotas substitui o planejado e entra no rotas_sha256 da rodada", async () => {
    const dir = tempDir("g2-rotas-");
    try {
      const real = join(dir, "manifesto-real.json");
      const doc = JSON.parse(readFileSync(join(CATALOGO, "rotas-planejadas-g2.json"), "utf8"));
      doc.rotas.push({ metodo: "GET", padrao: "/v1/rota-sintetica-g2", origem: "zona", superficie: "api_v1_int_v1" });
      writeFileSync(real, JSON.stringify(doc));
      const rodada = join(dir, "rodada");
      const r = await executarRodada({
        catalogoDir: CATALOGO,
        rodadaDir: rodada,
        heads: HEADS,
        operador: "Testes",
        env: {},
        somente: { superficie: "publico" },
        rotas: real,
      });
      expect(r.resumo.total).toBe(144);
      const out = JSON.parse(readFileSync(join(rodada, "RESULTADOS.json"), "utf8"));
      expect(out.rotas_sha256).toBe(sha256(real));
      expect(out.rotas_sha256).not.toBe(sha256(join(CATALOGO, "rotas-planejadas-g2.json")));
      await expect(
        executarRodada({ catalogoDir: CATALOGO, rodadaDir: join(dir, "rodada-2"), heads: HEADS, operador: "Testes", env: {}, rotas: join(dir, "nao-existe.json") }),
      ).rejects.toThrow(/manifesto de rotas não encontrado/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("CLI sem staging grava 144 NAO_MEDIDO, 0 PASS, exit 2 e não sobrescreve rodada", () => {
    const rodada = join(dirTemp, "rodada-cli-seca");
    const envMinimo = { PATH: process.env.PATH, HOME: process.env.HOME };
    let status = 0;
    let saida = "";
    try {
      execFileSync(
        process.execPath,
        [CLI, "--rodada", rodada, "--head-zona", HEADS.zona, "--head-nexus", HEADS.nexus, "--head-base", HEADS.base, "--operador", "Testes"],
        { encoding: "utf8", env: envMinimo, stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (e) {
      status = e.status;
      saida = String(e.stdout ?? "");
    }
    expect(status).toBe(2);
    expect(saida).toContain("total=144 PASS=0 FAIL=0 NAO_MEDIDO=144 PENDENTE=0");
    const doc = JSON.parse(readFileSync(join(rodada, "RESULTADOS.json"), "utf8"));
    expect(doc.resultados).toHaveLength(144);
    expect(doc.resultados.every((r) => r.status === "NAO_MEDIDO")).toBe(true);
    expect(doc.resultados.every((r) => r.delta_B.medido === false)).toBe(true);
    expect(existsSync(join(rodada, "RELATORIO.md"))).toBe(true);
    let statusRepetido = 0;
    try {
      execFileSync(
        process.execPath,
        [CLI, "--rodada", rodada, "--head-zona", HEADS.zona, "--head-nexus", HEADS.nexus, "--head-base", HEADS.base, "--operador", "Testes"],
        { encoding: "utf8", env: envMinimo, stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (e) {
      statusRepetido = e.status;
    }
    expect(statusRepetido).toBe(3);
  });

  it("BFF de domínio v1.7: ADV-AUTH-03/07/P01 e ADV-API-21 rodam sondas e ficam em dependência externa", async () => {
    escreverSnapshot();
    estado.bffLogoutDone = false;
    estado.bffAgentDemoted = false;
    const casosBff = ["ADV-AUTH-03", "ADV-AUTH-07", "ADV-AUTH-P01", "ADV-API-21"];
    for (const caso of casosBff) {
      const rodada = join(dirTemp, `rodada-bff-${caso}`);
      const r = await executarRodada({
        catalogoDir: CATALOGO,
        rodadaDir: rodada,
        heads: HEADS,
        operador: "Testes",
        env: envComSnapshot(),
        somente: { caso },
      });
      const rec = r.registros.find((x) => x.id === caso);
      expect(rec.status, `${caso}: ${rec.resultado}`).toBe("NAO_MEDIDO");
      expect(rec.ressalva).toMatch(/^depende:/);
      expect(rec.provas.length).toBeGreaterThan(0);
      for (const p of rec.provas) expect(p.falhou, `${caso}: ${p.nome} falhou=${p.falhou}`).toBeUndefined();
    }
    // Nenhum token de sessão BFF vaza nas evidências redigidas do runner.
    for (const segredo of Object.values(tokens).filter((v) => String(v).startsWith("exs_"))) {
      expect(JSON.stringify(casosBff)).not.toContain(segredo);
    }
  });
});

describe("G2_URL_EXCHANGE: base opcional restrita a /api/internal/** (topologia b3)", () => {
  let bffSrv;
  let exSrv;
  let bffBase;
  let exBase;
  let dir;
  let snapPath;
  const bffReq = [];
  const exReq = [];
  const estado = { bffExchangeStatus: 200, exStatus: 200 };
  const segredo = "segredo-sintetico-g2-url-exchange-0001";
  const orgA = "0e0401aa-0000-4000-8000-0000000000a1";
  const managerA = fixtures.usuarios_console.find((u) => u.company === "A" && u.papel === "manager").id;
  const { privateKey } = generateKeyPairSync("ed25519");
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const TOKEN_BFF = `exs_${"b".repeat(48)}`;
  const TOKEN_EX = `exs_${"c".repeat(48)}`;

  const contratoExchange = (token) => ({
    data: { token, token_type: "expedicao_sessao", expires_in: 1200, expira_em: "2099-01-01T00:20:00Z" },
  });
  const naoEncontrado = () => ({ error: { code: "not_found", message: "Recurso nao encontrado." } });

  function responder(res, status, obj, extra = {}) {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...extra });
    res.end(JSON.stringify(obj));
  }

  function lerCorpo(req) {
    return new Promise((ok) => {
      let corpo = "";
      req.on("data", (c) => {
        corpo += c;
      });
      req.on("end", () => ok(corpo));
    });
  }

  beforeAll(async () => {
    dir = tempDir("g2-url-exchange-");
    snapPath = join(dir, "snapshot.json");
    writeFileSync(snapPath, JSON.stringify({ companies: { A: { orders: 1 }, B: { orders: 1 }, SUSPENSA: { orders: 1 } } }));
    bffSrv = http.createServer(async (req, res) => {
      await lerCorpo(req);
      const p = new URL(req.url, "http://127.0.0.1").pathname;
      bffReq.push({ method: req.method, p });
      if (p === "/api/internal/expedicao/sso/exchange" && req.method === "POST") {
        if (estado.bffExchangeStatus === 200) return responder(res, 200, contratoExchange(TOKEN_BFF));
        return responder(res, estado.bffExchangeStatus, naoEncontrado());
      }
      if (p === "/api/v1/expedicao-bff/session" && req.method === "GET") {
        return responder(res, 200, { data: { papel: "manager" } });
      }
      return responder(res, 404, naoEncontrado());
    });
    exSrv = http.createServer(async (req, res) => {
      await lerCorpo(req);
      const p = new URL(req.url, "http://127.0.0.1").pathname;
      exReq.push({ method: req.method, p });
      if (p === "/api/internal/expedicao/sso/exchange" && req.method === "POST") {
        if (estado.exStatus === 200) return responder(res, 200, contratoExchange(TOKEN_EX));
        return responder(res, estado.exStatus, naoEncontrado());
      }
      return responder(res, 404, naoEncontrado());
    });
    await new Promise((ok) => bffSrv.listen(0, "127.0.0.1", ok));
    await new Promise((ok) => exSrv.listen(0, "127.0.0.1", ok));
    bffBase = `http://127.0.0.1:${bffSrv.address().port}`;
    exBase = `http://127.0.0.1:${exSrv.address().port}`;
  });

  afterAll(async () => {
    await new Promise((ok) => bffSrv.close(ok));
    await new Promise((ok) => exSrv.close(ok));
    rmSync(dir, { recursive: true, force: true });
  });

  function limparRegistros() {
    bffReq.length = 0;
    exReq.length = 0;
  }

  function motorCom(env) {
    const redator = criarRedator();
    registrarSegredosDoAmbiente(redator, env, fixtures);
    return criarMotor({ env, fx: fixtures, rotasDoc, heads: HEADS, operador: "Testes", redator, fixtures });
  }

  function ambiente(extra = {}) {
    return {
      G2_CONTAGENS_ARQUIVO: snapPath,
      G2_URL_BFF: bffBase,
      G2_URL_EXCHANGE: exBase,
      G2_SSO_JWT_KEYS: JSON.stringify({ v1: { alg: "EdDSA", private_key_pem: privatePem } }),
      G2_SSO_JWT_KID: "v1",
      G2_ORGANIZACAO_A: orgA,
      G2_EXPEDICAO_SSO_SERVICE_SECRET: segredo,
      ...extra,
    };
  }

  async function executarExchange(env) {
    const motor = motorCom(env);
    return motor.executarCaso(
      { id: "ADV-AUTH-P01", superficie: "auth_iam", tipo: "positivo" },
      {
        executar: async (ctx) => {
          await emitirSessaoViaExchange(ctx, { companyRef: "A", usuarioFixture: managerA, papel: "manager" });
        },
      },
    );
  }

  it("(i) sem G2_URL_EXCHANGE o default continua G2_URL_BFF (exchange no ingress principal)", async () => {
    estado.bffExchangeStatus = 200;
    estado.exStatus = 200;
    limparRegistros();
    const motor = motorCom({ G2_URL_BFF: bffBase });
    const ctx = motor.criarContexto({ id: "ADV-AUTH-P01", superficie: "auth_iam", tipo: "positivo" });
    const resp = await motor.probe(ctx, {
      rota: "POST /api/internal/expedicao/sso/exchange",
      metodo: "POST",
      corpo: { assertion: "sintetica" },
      status: [200],
    });
    expect(resp.status).toBe(200);
    expect(bffReq).toEqual([{ method: "POST", p: "/api/internal/expedicao/sso/exchange" }]);
    expect(exReq).toHaveLength(0);
    expect(ctx.provas[0].url).toBe(`${bffBase}/api/internal/expedicao/sso/exchange`);
  });

  it("(ii) com G2_URL_EXCHANGE o exchange vai para a base dedicada e o BFF (/api/v1/**) segue em G2_URL_BFF", async () => {
    estado.bffExchangeStatus = 200;
    estado.exStatus = 200;
    limparRegistros();
    const env = ambiente({ G2_EXPEDICAO_BFF_SESSION_A_MANAGER: TOKEN_BFF });
    const motor = motorCom(env);
    const ctx = motor.criarContexto({ id: "ADV-AUTH-P01", superficie: "auth_iam", tipo: "positivo" });
    const respEx = await motor.probe(ctx, {
      rota: "POST /api/internal/expedicao/sso/exchange",
      metodo: "POST",
      corpo: { assertion: "sintetica" },
      status: [200],
    });
    expect(respEx.status).toBe(200);
    expect(exReq).toEqual([{ method: "POST", p: "/api/internal/expedicao/sso/exchange" }]);
    expect(bffReq).toHaveLength(0);
    expect(ctx.provas[0].url).toBe(`${exBase}/api/internal/expedicao/sso/exchange`);
    const respBff = await motor.probe(ctx, {
      rota: "GET /api/v1/expedicao-bff/session",
      ator: "sessao_bff_A_manager",
      status: [200],
    });
    expect(respBff.status).toBe(200);
    expect(bffReq).toEqual([{ method: "GET", p: "/api/v1/expedicao-bff/session" }]);
    expect(exReq).toHaveLength(1);
    expect(ctx.provas[1].url).toBe(`${bffBase}/api/v1/expedicao-bff/session`);
    // Caminho literal com origem bff fora de /api/internal/** também fica no BFF.
    limparRegistros();
    await motor.probe(ctx, { caminho: "/api/v1/expedicao-bff/session", origem: "bff", status: [200] });
    expect(bffReq).toEqual([{ method: "GET", p: "/api/v1/expedicao-bff/session" }]);
    expect(exReq).toHaveLength(0);
  });

  it("(iii) exchange 404 (default ou G2_URL_EXCHANGE), conexao recusada ou base ausente viram NAO_MEDIDO, nunca PASS", async () => {
    // 404 no default (G2_URL_BFF = ingress principal, que responde 404 em /api/internal/**)
    estado.bffExchangeStatus = 404;
    estado.exStatus = 200;
    limparRegistros();
    const semExchange = await executarExchange(ambiente({ G2_URL_EXCHANGE: "" }));
    expect(semExchange.record.status).toBe("NAO_MEDIDO");
    expect(semExchange.record.ressalva).toBe("depende:exchange_nao_publicado_404");
    expect(bffReq).toEqual([{ method: "POST", p: "/api/internal/expedicao/sso/exchange" }]);
    expect(exReq).toHaveLength(0);
    // 404 na base dedicada (listener exchange-only ausente/errado)
    estado.bffExchangeStatus = 200;
    estado.exStatus = 404;
    limparRegistros();
    const ex404 = await executarExchange(ambiente());
    expect(ex404.record.status).toBe("NAO_MEDIDO");
    expect(ex404.record.ressalva).toBe("depende:exchange_nao_publicado_404");
    expect(exReq).toEqual([{ method: "POST", p: "/api/internal/expedicao/sso/exchange" }]);
    expect(bffReq).toHaveLength(0);
    // conexao recusada (porta loopback dedicada fechada)
    estado.exStatus = 200;
    const sonda = http.createServer();
    await new Promise((ok) => sonda.listen(0, "127.0.0.1", ok));
    const portaFechada = sonda.address().port;
    await new Promise((ok) => sonda.close(ok));
    limparRegistros();
    const recusada = await executarExchange(ambiente({ G2_URL_EXCHANGE: `http://127.0.0.1:${portaFechada}` }));
    expect(recusada.record.status).toBe("NAO_MEDIDO");
    expect(recusada.record.ressalva).toMatch(/^medicao:(fetch_falhou|timeout)$/);
    expect(recusada.record.status).not.toBe("PASS");
    // base ausente (sem G2_URL_BFF e sem G2_URL_EXCHANGE)
    const semBase = await executarExchange(ambiente({ G2_URL_BFF: "", G2_URL_EXCHANGE: "" }));
    expect(semBase.record.status).toBe("NAO_MEDIDO");
    expect(semBase.record.ressalva).toBe("depende:exchange_config_ausente:G2_URL_BFF");
  });

  it("(iv) redacao mascara x-internal-secret, assercao JWT, token exs_ e a resposta do exchange", async () => {
    estado.bffExchangeStatus = 200;
    estado.exStatus = 200;
    limparRegistros();
    const env = ambiente();
    const b64 = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
    const jwt = `${b64({ alg: "EdDSA", kid: "v1", typ: "JWT" })}.${b64({ iss: "nexus", aud: "expedicao", sub: managerA })}.${Buffer.from("assinatura-sintetica-de-teste-1234567890", "utf8").toString("base64url")}`;
    const redator = criarRedator();
    registrarSegredosDoAmbiente(redator, { ...env, G2_EXPEDICAO_BFF_SESSION_A_MANAGER: TOKEN_EX }, fixtures);
    const limpo = redator.texto(
      [`x-internal-secret: ${segredo}`, `{"assertion":"${jwt}"}`, `sessao ${TOKEN_EX}`, `Bearer ${TOKEN_EX}`].join("\n"),
    );
    expect(limpo).not.toContain(segredo);
    expect(limpo).not.toContain(jwt);
    expect(limpo).not.toContain("eyJ");
    expect(limpo).not.toContain(TOKEN_EX);
    expect(limpo).toMatch(/x-internal-secret:\s*\*\*\*/);
    expect(limpo).toContain("sessao ***");
    expect(limpo).toContain("Bearer ***");
    const prova = redator.valor({
      cabecalhos: { "x-internal-secret": segredo, "Content-Type": "application/json" },
      corpo: { assertion: jwt },
    });
    const provaJson = JSON.stringify(prova);
    expect(prova.cabecalhos["x-internal-secret"]).toBe("***");
    expect(provaJson).not.toContain(segredo);
    expect(provaJson).not.toContain(jwt);
    // A prova registrada pelo proprio motor (probe real no mock) nao guarda segredo, JWT nem token exs_.
    const motor = motorCom(env);
    const ctx = motor.criarContexto({ id: "ADV-AUTH-P01", superficie: "auth_iam", tipo: "positivo" });
    const resp = await motor.probe(ctx, {
      nome: "POST /api/internal/expedicao/sso/exchange com asserção sintética válida",
      rota: "POST /api/internal/expedicao/sso/exchange",
      metodo: "POST",
      cabecalhos: { "x-internal-secret": segredo, "Content-Type": "application/json" },
      corpo: { assertion: jwt },
      status: [200],
    });
    expect(resp.status).toBe(200);
    const provasMotor = JSON.stringify(ctx.provas);
    expect(provasMotor).not.toContain(segredo);
    expect(provasMotor).not.toContain(TOKEN_EX);
    expect(provasMotor).not.toContain(jwt);
    expect(provasMotor).not.toMatch(/eyJ[A-Za-z0-9_-]{6,}\./);
    expect(JSON.parse(provasMotor)[0].cabecalhos["x-internal-secret"]).toBe("***");
  });
});
