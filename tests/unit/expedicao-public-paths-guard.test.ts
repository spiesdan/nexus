/**
 * ROTAS DO BFF DA EXPEDIÇÃO (P2+) ATRAVESSAM O PROXY E CHEGAM AO GUARD PRÓPRIO.
 *
 * O `proxy.ts` responde 401 `unauthenticated` para qualquer `/api/v1/*` fora de
 * `isPublicPath` ANTES de a rota existir. As rotas de console (#1403) e P2+
 * (#1400) da Expedição não usam cookie Supabase: o console manda cookie opaco
 * `nexus_session` (com Origin/CSRF nas mutações), o motorista manda Bearer
 * `ndm_`/token Fleetbase no header, o admin manda token de console ou sessão
 * `exs_` de platform admin — e cada handler valida a própria credencial
 * (fail-closed) DENTRO da rota. O b6 da rodada G2 mediu todas elas tomando 401
 * do proxy.
 *
 * Este arquivo prende duas coisas:
 * 1. `isPublicPath` libera exatamente os 21 caminhos de `app/api/v1/expedicao/**`
 *    por namespace ancorado (`$`, sem catch-all em `/api/v1/expedicao/`), e
 *    recusa sub-path novo, prefixo vizinho e travessia `/../`;
 * 2. cada rota liberada tem no próprio handler uma das guardas aceitas
 *    (catraca estática, como `handlers-service-role-tem-guard.test.ts`): rota
 *    nova sob `expedicao/` sem linha nesta tabela/allowlist reprova.
 *
 * LIMITE DECLARADO: a catraca de guard é estática — o comportamento de cada
 * guard (401/403/404 uniformes, CSRF, cross-tenant) é provado pelos testes de
 * rota (`expedicao-console-rotas.test.ts`, `expedicao-console-bff.test.ts`,
 * `expedicao-bff-p2-superficies.test.ts`, `expedicao-webhook-route.test.ts`).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { isPublicPath, PUBLIC_PATHS } from "@/lib/auth/public-paths";

const RAIZ = path.resolve(__dirname, "../..");
const EXPEDICAO = path.join(RAIZ, "app/api/v1/expedicao");

type Guarda = readonly [nome: string, padrao: RegExp];

const GUARDA = {
  console: ["sessão de console (autenticarConsole)", /autenticarConsole\s*\(/] as Guarda,
  consoleOuServico: [
    "sessão de console ou serviço (autenticarConsoleOuServico)",
    /autenticarConsoleOuServico\s*\(/,
  ] as Guarda,
  publicacao: [
    "publicação do console (executarPublicacaoConsole)",
    /executarPublicacaoConsole\s*\(/,
  ] as Guarda,
  sessao0401: ["sessão de console 0401 (requireConsoleSession)", /requireConsoleSession\s*\(/] as Guarda,
  sessaoP3: ["sessão de console P3.1a (validarSessaoOpaca)", /validarSessaoOpaca\s*\(/] as Guarda,
  bootstrapP3: ["bootstrap P3.1a (loadAuthUser + MFA/org)", /loadAuthUser\s*\(/] as Guarda,
  origemP3: ["Origin/CSRF P3.1a (origemExataConsole)", /origemExataConsole\s*\(/] as Guarda,
  motorista: ["Bearer do motorista (autenticarMotoristaBff)", /autenticarMotoristaBff\s*\(/] as Guarda,
  motoristaApp: ["Bearer do motorista N1 (requireMotoristaApp)", /requireMotoristaApp\s*\(/] as Guarda,
  fachadaMotorista: [
    "fachada fina do BFF do motorista (reexporta handler N1 com guard ndm_/requireMotoristaApp)",
    /from\s+["'][^"']*\/motorista-app\/[^"']*\/route["']/,
  ] as Guarda,
  adminConsole: ["admin de console (autenticarAdminConsole)", /autenticarAdminConsole\s*\(/] as Guarda,
  adminFechado: ["admin fechado por padrão (negadoAdmin)", /negadoAdmin\s*\(/] as Guarda,
  webhook: [
    "ingress de webhook (verificarAssinaturaFleetbase)",
    /verificarAssinaturaFleetbase\s*\(/,
  ] as Guarda,
  p4204: [
    "sessão de console em cada handler via executarRotaP4204 → autenticarConsole",
    /executarRotaP4204\s*\(/,
  ] as Guarda,
  cadastrosFrota: [
    "fábrica de cadastros da Frota (autenticarConsole em frota-cadastros-rotas)",
    // Caminho relativo de propósito: o gate de cobrança (billing-gate-rotas)
    // segue um salto de import relativo para achar o guard no módulo local; o
    // alias `@/lib/...` esconderia a fábrica com `autenticarConsole(` dele.
    /from\s+["'](?:\.\.\/)+lib\/expedicao-bff\/frota-cadastros-rotas["']/,
  ] as Guarda,
};

interface RotaLiberada {
  arquivo: string;
  url: string;
  guarda: Guarda;
}

const ROTAS: readonly RotaLiberada[] = [
  {
    arquivo: "app/api/v1/expedicao/admin/audit/route.ts",
    url: "/api/v1/expedicao/admin/audit",
    guarda: GUARDA.adminConsole,
  },
  {
    arquivo: "app/api/v1/expedicao/admin/impersonate/route.ts",
    url: "/api/v1/expedicao/admin/impersonate",
    guarda: GUARDA.adminFechado,
  },
  {
    arquivo: "app/api/v1/expedicao/admin/login/route.ts",
    url: "/api/v1/expedicao/admin/login",
    guarda: GUARDA.adminFechado,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/[...naoHabilitado]/route.ts",
    url: "/api/v1/expedicao/motorista-app/rota-nao-habilitada",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/avisos/ciencia/route.ts",
    url: "/api/v1/expedicao/motorista-app/avisos/ciencia",
    guarda: GUARDA.motoristaApp,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/config/route.ts",
    url: "/api/v1/expedicao/motorista-app/config",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/context/route.ts",
    url: "/api/v1/expedicao/motorista-app/context",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/drivers/[driverId]/manifests/route.ts",
    url: "/api/v1/expedicao/motorista-app/drivers/driver-sintetico-01/manifests",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/drivers/[driverId]/track/route.ts",
    url: "/api/v1/expedicao/motorista-app/drivers/driver-sintetico-01/track",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/drivers/login/route.ts",
    url: "/api/v1/expedicao/motorista-app/drivers/login",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/drivers/logout/route.ts",
    url: "/api/v1/expedicao/motorista-app/drivers/logout",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/drivers/me/route.ts",
    url: "/api/v1/expedicao/motorista-app/drivers/me",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/manifest-stops/[stopId]/route.ts",
    url: "/api/v1/expedicao/motorista-app/manifest-stops/parada-sintetica-01",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/manifests/[id]/[[...recurso]]/route.ts",
    url: "/api/v1/expedicao/motorista-app/manifests/manifesto-sintetico-01/route",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/navigator/settings/route.ts",
    url: "/api/v1/expedicao/motorista-app/navigator/settings",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/orders/route.ts",
    url: "/api/v1/expedicao/motorista-app/orders",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/orders/[orderId]/[[...recurso]]/route.ts",
    url: "/api/v1/expedicao/motorista-app/orders/pedido-sintetico-01",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/motorista-app/organizations/current/route.ts",
    url: "/api/v1/expedicao/motorista-app/organizations/current",
    guarda: GUARDA.fachadaMotorista,
  },
  {
    arquivo: "app/api/v1/expedicao/console/bootstrap/route.ts",
    url: "/api/v1/expedicao/console/bootstrap",
    guarda: GUARDA.bootstrapP3,
  },
  {
    arquivo: "app/api/v1/expedicao/console/context/route.ts",
    url: "/api/v1/expedicao/console/context",
    guarda: GUARDA.sessaoP3,
  },
  {
    arquivo: "app/api/v1/expedicao/console/logout/route.ts",
    url: "/api/v1/expedicao/console/logout",
    guarda: GUARDA.origemP3,
  },
  {
    arquivo: "app/api/v1/expedicao/driver/logout/route.ts",
    url: "/api/v1/expedicao/driver/logout",
    guarda: GUARDA.motorista,
  },
  {
    arquivo: "app/api/v1/expedicao/driver/orders/route.ts",
    url: "/api/v1/expedicao/driver/orders",
    guarda: GUARDA.motorista,
  },
  {
    arquivo: "app/api/v1/expedicao/driver/switch-organization/route.ts",
    url: "/api/v1/expedicao/driver/switch-organization",
    guarda: GUARDA.motorista,
  },
  {
    arquivo: "app/api/v1/expedicao/exports/[id]/download/route.ts",
    url: "/api/v1/expedicao/exports/export-sintetico-01/download",
    guarda: GUARDA.consoleOuServico,
  },
  {
    arquivo: "app/api/v1/expedicao/files/route.ts",
    url: "/api/v1/expedicao/files",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/files/[id]/route.ts",
    url: "/api/v1/expedicao/files/arquivo-sintetico-01",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/members/[id]/route.ts",
    url: "/api/v1/expedicao/members/membro-sintetico-01",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/notifications/route.ts",
    url: "/api/v1/expedicao/notifications",
    guarda: GUARDA.sessao0401,
  },
  {
    arquivo: "app/api/v1/expedicao/notifications/[id]/route.ts",
    url: "/api/v1/expedicao/notifications/notificacao-sintetica-01",
    guarda: GUARDA.sessao0401,
  },
  {
    arquivo: "app/api/v1/expedicao/orders/route.ts",
    url: "/api/v1/expedicao/orders",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/orders/[id]/route.ts",
    url: "/api/v1/expedicao/orders/pedido-sintetico-01",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/orders/[id]/dispatch/route.ts",
    url: "/api/v1/expedicao/orders/pedido-sintetico-01/dispatch",
    guarda: GUARDA.publicacao,
  },
  {
    arquivo: "app/api/v1/expedicao/orders/[id]/publish/route.ts",
    url: "/api/v1/expedicao/orders/pedido-sintetico-01/publish",
    guarda: GUARDA.publicacao,
  },
  {
    arquivo: "app/api/v1/expedicao/orders/[id]/tracker/route.ts",
    url: "/api/v1/expedicao/orders/pedido-sintetico-01/tracker",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/rastreio/auditoria/route.ts",
    url: "/api/v1/expedicao/rastreio/auditoria",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/rastreio/links/route.ts",
    url: "/api/v1/expedicao/rastreio/links",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/rastreio/links/[id]/route.ts",
    url: "/api/v1/expedicao/rastreio/links/link-sintetico-01",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/rastreio/live/route.ts",
    url: "/api/v1/expedicao/rastreio/live",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/rastreio/live/[pedido]/posicoes/route.ts",
    url: "/api/v1/expedicao/rastreio/live/pedido-sintetico-01/posicoes",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/rastreio/pedidos/[pedido]/links/route.ts",
    url: "/api/v1/expedicao/rastreio/pedidos/pedido-sintetico-01/links",
    guarda: GUARDA.console,
  },
  ...([
    ["turnos", "/api/v1/expedicao/turnos"],
    ["turnos/auditoria", "/api/v1/expedicao/turnos/auditoria"],
    ["turnos/horas", "/api/v1/expedicao/turnos/horas"],
    ["turnos/intervalos", "/api/v1/expedicao/turnos/intervalos"],
    ["turnos/intervalos/[id]", "/api/v1/expedicao/turnos/intervalos/00000000-0000-4000-8000-0000000000a1"],
    ["turnos/jornadas", "/api/v1/expedicao/turnos/jornadas"],
    ["turnos/jornadas/[id]", "/api/v1/expedicao/turnos/jornadas/00000000-0000-4000-8000-0000000000a1"],
    ["turnos/disponibilidade", "/api/v1/expedicao/turnos/disponibilidade"],
    ["turnos/disponibilidade/[motorista]", "/api/v1/expedicao/turnos/disponibilidade/00000000-0000-4000-8000-0000000000a1"],
    ["turnos/disponibilidade/[motorista]/aprovar", "/api/v1/expedicao/turnos/disponibilidade/00000000-0000-4000-8000-0000000000a1/aprovar"],
    ["turnos/disponibilidade/[motorista]/recusar", "/api/v1/expedicao/turnos/disponibilidade/00000000-0000-4000-8000-0000000000a1/recusar"],
    ["turnos/ausencias", "/api/v1/expedicao/turnos/ausencias"],
    ["turnos/ausencias/[id]", "/api/v1/expedicao/turnos/ausencias/00000000-0000-4000-8000-0000000000a1"],
    ["turnos/ausencias/[id]/aprovar", "/api/v1/expedicao/turnos/ausencias/00000000-0000-4000-8000-0000000000a1/aprovar"],
    ["turnos/ausencias/[id]/recusar", "/api/v1/expedicao/turnos/ausencias/00000000-0000-4000-8000-0000000000a1/recusar"],
    ["turnos/[id]", "/api/v1/expedicao/turnos/00000000-0000-4000-8000-0000000000a1"],
    ["turnos/[id]/publicar", "/api/v1/expedicao/turnos/00000000-0000-4000-8000-0000000000a1/publicar"],
    ["turnos/[id]/cancelar", "/api/v1/expedicao/turnos/00000000-0000-4000-8000-0000000000a1/cancelar"],
  ] as const).map(([rota, url]) => ({
    arquivo: `app/api/v1/expedicao/${rota}/route.ts`,
    url,
    guarda: GUARDA.p4204,
  })),
  {
    arquivo: "app/api/v1/expedicao/reports/export/route.ts",
    url: "/api/v1/expedicao/reports/export",
    guarda: GUARDA.consoleOuServico,
  },
  {
    arquivo: "app/api/v1/expedicao/reports/[id]/route.ts",
    url: "/api/v1/expedicao/reports/relatorio-sintetico-01",
    guarda: GUARDA.consoleOuServico,
  },
  {
    arquivo: "app/api/v1/expedicao/socket/auth/route.ts",
    url: "/api/v1/expedicao/socket/auth",
    guarda: GUARDA.console,
  },
  {
    arquivo: "app/api/v1/expedicao/webhooks/fleetbase/[rota]/route.ts",
    url: "/api/v1/expedicao/webhooks/fleetbase/rota-sintetica-01",
    guarda: GUARDA.webhook,
  },
  ...(["drivers", "vehicles", "fleets", "places", "contacts"] as const).flatMap((recurso) => [
    {
      arquivo: `app/api/v1/expedicao/${recurso}/route.ts`,
      url: `/api/v1/expedicao/${recurso}`,
      guarda: GUARDA.cadastrosFrota,
    },
    {
      arquivo: `app/api/v1/expedicao/${recurso}/[id]/route.ts`,
      url: `/api/v1/expedicao/${recurso}/${recurso}-sintetico-01`,
      guarda: GUARDA.cadastrosFrota,
    },
  ]),
];

function routeTs(dir: string): string[] {
  const saida: string[] = [];
  for (const entrada of readdirSync(dir)) {
    const caminho = path.join(dir, entrada);
    if (statSync(caminho).isDirectory()) saida.push(...routeTs(caminho));
    else if (entrada === "route.ts") saida.push(caminho);
  }
  return saida;
}

describe("allowlist das rotas de console e P2+ da Expedição", () => {
  it("a tabela cobre TODOS os route.ts de app/api/v1/expedicao/** (rota nova não nasce órfã)", () => {
    const emDisco = routeTs(EXPEDICAO)
      .map((caminho) => path.relative(RAIZ, caminho).split(path.sep).join("/"))
      .sort();
    expect(emDisco).toEqual(ROTAS.map((r) => r.arquivo).sort());
  });

  it.each(ROTAS)("libera $url e o handler tem guard próprio: $guarda.0", ({ arquivo, url, guarda }) => {
    expect(isPublicPath(url), url).toBe(true);
    const fonte = readFileSync(path.join(RAIZ, arquivo), "utf8");
    expect(fonte, `${arquivo} sem guarda: ${guarda[0]}`).toMatch(guarda[1]);
  });

  it("a fábrica de cadastros da Frota autentica cada handler com autenticarConsole (5 handlers)", () => {
    const fonte = readFileSync(path.join(RAIZ, "lib/expedicao-bff/frota-cadastros-rotas.ts"), "utf8");
    expect(fonte.match(/autenticarConsole\s*\(/g)?.length ?? 0).toBe(5);
  });

  it("não existe catch-all em /api/v1/expedicao/: rota inexistente fica de fora", () => {
    const inexistentes = [
      "/api/v1/expedicao",
      "/api/v1/expedicao/",
      "/api/v1/expedicao/qualquer",
      "/api/v1/expedicao/qualquer/coisa",
      "/api/v1/expedicao/admin",
      "/api/v1/expedicao/admin/qualquer",
      "/api/v1/expedicao/driver",
      "/api/v1/expedicao/driver/qualquer",
      "/api/v1/expedicao/members",
      "/api/v1/expedicao/reports",
      "/api/v1/expedicao/socket",
      "/api/v1/expedicao/exports/export-sintetico-01",
      "/api/v1/expedicao2/orders",
      "/api/v1/expedicao/ordersx",
      "/api/v1/expedicaobff/orders",
    ];
    expect(PUBLIC_PATHS.some((re) => re.test("/api/v1/expedicao/rota-nova-qualquer"))).toBe(false);
    for (const caminho of inexistentes) expect(isPublicPath(caminho), caminho).toBe(false);
  });

  it("âncoras `$` por namespace impedem sub-path novo de pegar carona", () => {
    const subpaths = [
      "/api/v1/expedicao/admin/audit/extra",
      "/api/v1/expedicao/driver/orders/extra",
      "/api/v1/expedicao/notifications/a/b",
      "/api/v1/expedicao/orders/a/b/c",
      "/api/v1/expedicao/orders/a/desconhecido",
      "/api/v1/expedicao/files/a/b",
      "/api/v1/expedicao/members/a/b",
      "/api/v1/expedicao/reports/a/b",
      "/api/v1/expedicao/exports/a/download/extra",
      "/api/v1/expedicao/socket/auth/extra",
      "/api/v1/expedicao/console/bootstrap/extra",
      "/api/v1/expedicao/console/context/extra",
      "/api/v1/expedicao/webhooks/fleetbase/a/extra",
      "/api/v1/expedicao/rastreio/live/extra",
      "/api/v1/expedicao/rastreio/live/pedido-sintetico-01/posicoes/extra",
      "/api/v1/expedicao/rastreio/pedidos/pedido-sintetico-01/links/extra",
      "/api/v1/expedicao/rastreio/links/a/b",
      "/api/v1/expedicao/rastreio/auditoria/extra",
      "/api/v1/expedicao/turnos/extra/extra",
      "/api/v1/expedicao/turnos/intervalos/a/b",
      "/api/v1/expedicao/turnos/intervalos/a/publicar",
      "/api/v1/expedicao/turnos/disponibilidade/a/aprovar/extra",
      "/api/v1/expedicao/turnos/disponibilidade/a/recusar/extra",
      "/api/v1/expedicao/turnos/ausencias/a/aprovar/extra",
      "/api/v1/expedicao/turnos/a/publicar/extra",
      "/api/v1/expedicao/turnos/a/cancelar/extra",
      "/api/v1/expedicao/turnosx",
      "/api/v1/expedicao/turnos-extra/auditoria",
    ];
    for (const caminho of subpaths) expect(isPublicPath(caminho), caminho).toBe(false);
  });

  it("travessia `/../` não vira rota pública", () => {
    const travessias = [
      "/api/v1/expedicao/../admin",
      "/api/v1/expedicao/../admin/audit",
      "/api/v1/expedicao/orders/../admin/audit",
      "/api/v1/expedicao/orders/a/../admin/audit",
      "/api/v1/expedicao/notifications/../admin/login",
      "/api/v1/expedicao/orders/../../login",
      "/api/v1/expedicao/files/../members/a",
      "/api/v1/expedicao/exports/../orders",
      // C-01/BLOQ-1 (G5 Segurança): travessia/dot-segment/percent-encoded no namespace P4.2-04
      "/api/v1/expedicao/turnos/..",
      "/api/v1/expedicao/turnos/../publicar",
      "/api/v1/expedicao/turnos/../cancelar",
      "/api/v1/expedicao/turnos/intervalos/../auditoria",
      "/api/v1/expedicao/turnos/%2e%2e/publicar",
      "/api/v1/expedicao/turnos/%2E%2E/publicar",
      "/api/v1/expedicao/turnos/%2Fauditoria",
      "/api/v1/expedicao/turnos/intervalos/%2e%2e",
      "/api/v1/expedicao/turnos/jornadas/%2f%2e%2e",
      "/api/v1/expedicao/turnos/disponibilidade/../aprovar",
      "/api/v1/expedicao/turnos/ausencias/%2E%2E/aprovar",
      "/api/v1/expedicao/turnos/intervalos/%5c..",
      "/api/v1/expedicao/turnos//auditoria",
    ];
    for (const caminho of travessias) expect(isPublicPath(caminho), caminho).toBe(false);
  });

  it("P4.2-04: id malformado comum (não-UUID) segue chegando ao handler autenticado (404 uniforme), mas dot-segment/percent não", () => {
    const validos = [
      "/api/v1/expedicao/turnos/intervalos/a",
      "/api/v1/expedicao/turnos/jornadas/a",
      "/api/v1/expedicao/turnos/disponibilidade/a/aprovar",
      "/api/v1/expedicao/turnos/ausencias/a/recusar",
      "/api/v1/expedicao/turnos/a",
      "/api/v1/expedicao/turnos/a/publicar",
      "/api/v1/expedicao/turnos/a/cancelar",
    ];
    for (const caminho of validos) expect(isPublicPath(caminho), caminho).toBe(true);
    expect(isPublicPath("/api/v1/expedicao/turnos/.")).toBe(false);
    expect(isPublicPath("/api/v1/expedicao/turnos/intervalos/.")).toBe(false);
  });

  it("preserva o webhook ancorado e o namespace expedicao-bff como estavam", () => {
    expect(isPublicPath("/api/v1/expedicao/webhooks/fleetbase/rota-sintetica-01")).toBe(true);
    expect(isPublicPath("/api/v1/expedicao/webhooks/fleetbase")).toBe(false);
    expect(isPublicPath("/api/v1/expedicao/webhooks/fleetbase/")).toBe(false);
    expect(isPublicPath("/api/v1/expedicao/webhooks/outro/rota")).toBe(false);
    expect(isPublicPath("/api/v1/expedicao-bff/orders/o-1")).toBe(true);
    expect(isPublicPath("/api/v1/expedicao-bff")).toBe(false);
  });

  it("P4.2-04: cada handler passa por executarRotaP4204 e o wrapper autentica a sessão (C-01)", () => {
    const base = path.join(RAIZ, "app/api/v1/expedicao/turnos");
    const arquivos = routeTs(base);
    expect(arquivos.length).toBe(18);
    let handlers = 0;
    for (const arquivo of arquivos) {
      const fonte = readFileSync(arquivo, "utf8");
      const chamadas = fonte.match(/executarRotaP4204\s*\(/g)?.length ?? 0;
      const exports = fonte.match(/export async function (GET|POST|PATCH|PUT|DELETE)\s*\(/g)?.length ?? 0;
      expect(chamadas, arquivo).toBe(exports);
      expect(fonte, arquivo).toMatch(new RegExp('from "@/lib/expedicao-bff/p4-2-04-http"'));
      handlers += chamadas;
    }
    expect(handlers).toBe(24);
    const wrapper = readFileSync(path.join(RAIZ, "lib/expedicao-bff/p4-2-04-http.ts"), "utf8");
    expect(wrapper).toMatch(/autenticarConsole\s*\(/);
    expect(wrapper).toMatch(/escopo/);
  });
});
