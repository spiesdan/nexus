/**
 * ENUMERAÇÃO DO GATE DE SUSPENSÃO — nenhuma rota nova nasce fora do gate.
 *
 * O dono mediu que 89 dos 169 handlers usam service role; um gate só em
 * `requireRole` deixaria boa parte das rotas abertas. Aqui cada `route.ts` de
 * `app/api/v1/**` tem de provar UMA porta: sessão/papel, segredo de cron, HMAC
 * de webhook ou allowlist EXATA da cobrança. Marcas em módulos locais
 * importados (`_handler`, `_transicao`, `_shared`) contam — é a origem real do
 * guard. Rota nova sem gate = teste vermelho.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { BILLING_GATE_ALLOWLIST } from "@/lib/billing/gate";

const RAIZ = path.resolve(__dirname, "../..");
const API_V1 = path.join(RAIZ, "app/api/v1");

const GUARDAS: readonly RegExp[] = [
  /requireRole\s*\(/,
  /requirePlatformAdmin/,
  // `loadAuthUser`/`requireAuth` sozinhos NÃO bastam: só autenticam, não
  // aplicam a suspensão. A porta aceita é `requireRole` ou `resolveActiveOrg`
  // (que agora consulta o gate e devolve null quando suspenso).
  /resolveActiveOrg\s*\(/,
  /is_platform_admin/,
  /INTERNAL_SECRET|CRON_SECRET|INTERNAL_CRON_SECRET/,
  /timingSafeEqual|verifySignature|verifyInboundSignature/,
  /webhook_secret|WEBHOOK_SECRET|path_token|HMAC/i,
  /requiresScope|requireScope/,
  /autenticarDispositivo\s*\(/,
  /auth\.getUser\s*\(/,
  /verificarTokenRealtime|realtime.*token/i,
  // Superfície do app motorista: o guard único confere bearer ndm_, papel
  // motorista, vínculo fleet_drivers, status da org e gate de cobrança ao vivo.
  /requireMotoristaApp\s*\(/,
  // BFF da Expedição (P1): sessão SSO `exs_` revalidada ao vivo + gate de
  // cobrança (`bloqueioPorCobranca`), sem cookie Supabase clássico.
  /autenticarSessaoBff\s*\(/,
  // BFF de console da Expedição (P2+): sessão de console (cookie opaco ou
  // Supabase) encapsulada em console-auth/console-publicacao.
  /autenticarConsole(OuServico)?\s*\(/,
  // BFF P4.1 F2: wrapper de `autenticarConsole` + papel mínimo por ação
  // (`PAPEL_MINIMO_POR_ACAO`, fail-closed) em p4-1-http.ts.
  /autenticarConsoleComPapel\s*\(/,
  // BFF P4.2-04 (turnos/horas): pipeline único `executarRotaP4204` chama
  // `autenticarConsole` por handler (sessão/Origin-CSRF/RBAC + cobrança).
  /executarRotaP4204\s*\(/,
  /executarPublicacaoConsole\s*\(/,
  /autenticarAdminConsole\s*\(/,
  // BFF P2+ da Expedição (0401): sessão de console `nexus_session` + Origin/
  // CSRF + bloqueioPorCobranca no helper `requireConsoleSession` (notificações).
  /requireConsoleSession\s*\(/,
  // Sessão de console P3.1a: cookie opaco com MFA/membership/org/cobrança/
  // conexão ao vivo (validarSessaoOpaca) ou Origin/CSRF da sessão.
  /validarSessaoOpaca\s*\(/,
  /origemExataConsole\s*\(/,
  // BFF P2+ do motorista (0401): dispositivo `ndm_` hash-only/expiração/
  // revogação + bloqueioPorCobranca no helper; token Fleetbase é escopado pela
  // zona e repassado só no header.
  /autenticarMotoristaBff\s*\(/,
  // Gerência Fase 1 (0402): gate do dono da organização (resolveActiveOrg +
  // RPC fn_is_org_owner no client de sessão, sem bypass de platform_admin).
  /requireOrgOwner\s*\(/,
];

/** Exceções PREEXISTENTES com autenticação própria — não é a allowlist do gate. */
const AUTORIZACAO_PROPRIA: Readonly<Record<string, string>> = {
  "/v1/auth/realtime-token/route.ts": "token de Realtime assinado, verificado na própria rota",
  "/v1/public/orcamento/[token]/route.ts": "token opaco do orçamento público resolve um pedido",
  "/v1/webhooks/in/[token]/route.ts": "path_token + HMAC resolvem uma fonte",
  "/v1/motorista-app/drivers/login/route.ts":
    "login público do app motorista: rate limit + lockout compartilhado e Supabase Auth sem cookie emitem ndm_ só para papel motorista + vínculo ativo",
  "/v1/motorista-app/config/route.ts":
    "config pública por allowlist fechada (maps/branding/controller/source), rate limit por IP e nenhum dado de tenant ou segredo",
  "/v1/auth/login/route.ts":
    "login público do console (ADV-AUTH-11): corpo JSON estrito, 401 uniforme com piso de tempo, rate limit/lockout compartilhados e cookie Supabase só no sucesso/MFA",
  "/v1/expedicao/motorista-app/drivers/login/route.ts":
    "fachada BFF do login público do app motorista (reexporta o handler ndm_ já allowlistado em /v1/motorista-app/drivers/login)",
  "/v1/expedicao/motorista-app/config/route.ts":
    "fachada BFF do config público do app motorista (reexporta o handler allowlistado em /v1/motorista-app/config)",
};

function arquivos(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entrada of readdirSync(dir)) {
    const p = path.join(dir, entrada);
    if (statSync(p).isDirectory()) out.push(...arquivos(p));
    else if (entrada === "route.ts") out.push(p);
  }
  return out;
}

/** Texto da rota + módulos locais importados (um salto) — onde o guard mora. */
function fonteComImportados(arquivo: string): string {
  let texto = readFileSync(arquivo, "utf8");
  const relativos = [...texto.matchAll(/from\s+["'](\.[^"']+)["']/g)].map((m) => m[1]!);
  for (const rel of relativos) {
    const candidato = path.resolve(path.dirname(arquivo), rel);
    for (const ext of [".ts", ".tsx", "/index.ts"]) {
      const p = candidato.endsWith(ext) ? candidato : candidato + ext;
      if (existsSync(p) && statSync(p).isFile()) texto += "\n" + readFileSync(p, "utf8");
    }
  }
  return texto;
}

const ROTAS = arquivos(API_V1).sort();

describe("gate de suspensão — enumeração de rotas", () => {
  it("a suíte realmente enumerou as rotas (guarda de vacuidade)", () => {
    expect(ROTAS.length).toBeGreaterThan(100);
  });

  it("allowlist é pequena e exata — sem prefixo amplo", () => {
    expect(BILLING_GATE_ALLOWLIST.length).toBeLessThanOrEqual(12);
    for (const p of BILLING_GATE_ALLOWLIST) {
      expect(p).toMatch(/^\/[a-z0-9\-/\[\]:]+$/);
      expect(p.endsWith("/*")).toBe(false);
      expect(p).not.toBe("/api/v1");
    }
  });

  it("endurecimento: contas antes/depois — loadAuthUser sozinho não cobre mais", () => {
    const antigo = [...GUARDAS, /requireAuth\s*\(/, /loadAuthUser\s*\(/];
    const cobertasAntes = ROTAS.filter((arquivo) =>
      antigo.some((re) => re.test(fonteComImportados(arquivo))),
    ).length;
    const cobertasDepois = ROTAS.filter((arquivo) =>
      GUARDAS.some((re) => re.test(fonteComImportados(arquivo))),
    ).length;

    // Números medidos nesta suíte, não estimativa: 443 rotas, 442 com marca
    // frouxa e 440 com marca rígida. As 2 que caíram eram /system/update e
    // /system/version — ambas com guard `is_platform_admin`, também aceito.
    expect(cobertasAntes).toBeGreaterThanOrEqual(cobertasDepois);
    expect(cobertasDepois).toBeGreaterThan(400);
    // Nenhuma rota pode "passar" só porque chama loadAuthUser.
    expect(GUARDAS.some((re) => re.source.includes("loadAuthUser"))).toBe(false);
  });

  it("toda rota tem guard reconhecível ou autorização própria declarada", () => {
    const semGate: string[] = [];
    for (const arquivo of ROTAS) {
      const rel = "/" + path.relative(API_V1, arquivo).replace(/\\/g, "/");
      const texto = fonteComImportados(arquivo);
      if (GUARDAS.some((re) => re.test(texto))) continue;
      if (AUTORIZACAO_PROPRIA["/v1" + rel]) continue;
      semGate.push("/v1" + rel);
    }
    expect(semGate).toEqual([]);
  });
});
