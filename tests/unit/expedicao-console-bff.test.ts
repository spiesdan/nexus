import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  csrfConsoleNegado,
  requestTentaTenant,
  respostaTenantNoRequest,
} from "@/lib/expedicao-bff/console-auth";
import { avaliarGateConsole, montarCorpoPedidoZona } from "@/lib/expedicao-bff/console-zona";
import {
  EXPORT_TTL_MS,
  MAX_EXPORTS_POR_ORG,
  gerarCsvPedidos,
  limparExportsConsole,
  obterExportConsole,
  registrarExportConsole,
} from "@/lib/expedicao-bff/relatorios-console";

const ORIGEM = "http://console.local";

function req(
  url: string,
  opts: { method?: string; origin?: string; csrf?: string; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(opts.headers ?? {});
  if (opts.origin) headers.set("Origin", opts.origin);
  if (opts.csrf) headers.set("X-CSRF-Token", opts.csrf);
  return new NextRequest(url, { method: opts.method ?? "GET", headers });
}

describe("CSRF/Origin/tenant do console BFF", () => {
  afterEach(() => {
    delete process.env.EXPEDICAO_CONSOLE_CSRF_TOKEN;
    delete process.env.G2_CSRF_TOKEN;
  });

  it("GET não exige Origin/CSRF", () => {
    expect(csrfConsoleNegado(req(`${ORIGEM}/api/v1/expedicao/orders`), "r1")).toBeNull();
  });

  it("mutação sem Origin → 403", () => {
    const r = csrfConsoleNegado(req(`${ORIGEM}/api/v1/expedicao/orders`, { method: "POST" }), "r1");
    expect(r?.status).toBe(403);
  });

  it("mutação com Origin hostil → 403 mesmo com CSRF correto", () => {
    process.env.EXPEDICAO_CONSOLE_CSRF_TOKEN = "tok-sintetico-csrf-123";
    const r = csrfConsoleNegado(
      req(`${ORIGEM}/api/v1/expedicao/orders`, {
        method: "POST",
        origin: "https://hostil.example.invalid",
        csrf: "tok-sintetico-csrf-123",
      }),
      "r1",
    );
    expect(r?.status).toBe(403);
  });

  it("mutação same-origin com CSRF configurado exige token igual", () => {
    process.env.EXPEDICAO_CONSOLE_CSRF_TOKEN = "tok-sintetico-csrf-123";
    expect(
      csrfConsoleNegado(
        req(`${ORIGEM}/api/v1/expedicao/orders`, { method: "POST", origin: ORIGEM }),
        "r1",
      )?.status,
    ).toBe(403);
    expect(
      csrfConsoleNegado(
        req(`${ORIGEM}/api/v1/expedicao/orders`, {
          method: "POST",
          origin: ORIGEM,
          csrf: "outro-token-qualquer-000",
        }),
        "r1",
      )?.status,
    ).toBe(403);
    expect(
      csrfConsoleNegado(
        req(`${ORIGEM}/api/v1/expedicao/orders`, {
          method: "POST",
          origin: ORIGEM,
          csrf: "tok-sintetico-csrf-123",
        }),
        "r1",
      ),
    ).toBeNull();
  });

  it("mutação same-origin sem token configurado no servidor passa fora de produção (dev/testes)", () => {
    expect(
      csrfConsoleNegado(
        req(`${ORIGEM}/api/v1/expedicao/orders`, { method: "POST", origin: ORIGEM }),
        "r1",
      ),
    ).toBeNull();
  });

  it("em produção, mutação sem token CSRF configurado → 503 fail-closed; Origin hostil continua 403", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const semEnv = csrfConsoleNegado(
        req(`${ORIGEM}/api/v1/expedicao/orders`, { method: "POST", origin: ORIGEM }),
        "r1",
      );
      expect(semEnv?.status).toBe(503);
      expect(semEnv?.headers.get("cache-control")).toContain("no-store");
      const hostil = csrfConsoleNegado(
        req(`${ORIGEM}/api/v1/expedicao/orders`, { method: "POST", origin: "https://hostil.example.invalid" }),
        "r1",
      );
      expect(hostil?.status).toBe(403);
      process.env.EXPEDICAO_CONSOLE_CSRF_TOKEN = "tok-sintetico-csrf-prod-123";
      expect(
        csrfConsoleNegado(
          req(`${ORIGEM}/api/v1/expedicao/orders`, { method: "POST", origin: ORIGEM }),
          "r1",
        )?.status,
      ).toBe(403);
      expect(
        csrfConsoleNegado(
          req(`${ORIGEM}/api/v1/expedicao/orders`, {
            method: "POST",
            origin: ORIGEM,
            csrf: "tok-sintetico-csrf-prod-123",
          }),
          "r1",
        ),
      ).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("header/query de tenant é recusado (400) e query desconhecida também", () => {
    expect(
      requestTentaTenant(
        req(`${ORIGEM}/api/v1/expedicao/orders?company_uuid=abc`, {
          headers: { Cookie: "nexus_session=x" },
        }),
      ),
    ).toBe("param_tenant");
    expect(
      requestTentaTenant(
        req(`${ORIGEM}/api/v1/expedicao/orders`, { headers: { "X-Org": "org-b" } }),
      ),
    ).toBe("header");
    expect(
      requestTentaTenant(req(`${ORIGEM}/api/v1/expedicao/orders?with[]=x`), ["busca", "limit"]),
    ).toBe("param_desconhecido");
    expect(respostaTenantNoRequest("r1").status).toBe(400);
  });
});

describe("gate de publicação/despacho do console", () => {
  const base = (corpo: Record<string, unknown>, extra: Partial<Parameters<typeof avaliarGateConsole>[0]> = {}) =>
    avaliarGateConsole({
      acao: "publicar",
      orderId: "order-1",
      corpo,
      origemHeader: null,
      ifMatch: null,
      ...extra,
    });

  it("caminho limpo passa (null) sem exigir force/skip", () => {
    expect(base({ publicar: true, force: false })).toBeNull();
    expect(base({ publicar: true, confirmar_google: true, selecao: 1, force: false })).toBeNull();
  });

  it("force/skip/ignorar pendências → 422 com regra, recurso e como_resolver", () => {
    for (const corpo of [
      { force: true },
      { skip_gate: true },
      { ignorar_pendencias: true },
      { force: true, publicar: true },
    ]) {
      const r = base(corpo);
      expect(r?.status).toBe(422);
      const texto = JSON.stringify(r);
      expect(texto).toMatch(/regra/i);
      expect(texto).toMatch(/recurso/i);
      expect(texto).toMatch(/como_resolver/i);
    }
  });

  it("origem lateral (header ou corpo) → 422; simular complemento indisponível → 503", () => {
    expect(base({ publicar: true }, { origemHeader: "webhook" })?.status).toBe(422);
    expect(base({ origem: "job" })?.status).toBe(422);
    expect(base({ simular_complemento_indisponivel: true })?.status).toBe(503);
  });

  it("CAS/If-Match obsoleto → 409; versão zero → 422", () => {
    expect(base({ cas: "obsoleta" })?.status).toBe(409);
    expect(base({ version: 1 }, { ifMatch: '"versao-obsoleta-g2"' })?.status).toBe(409);
    expect([409, 422]).toContain(base({ version: 0, versao: 0 })?.status);
  });

  it("seleção >200, separação e conferência violadas → 422 com pendências nomeadas", () => {
    const r = base({ selecao: 201, separacao_ok: false, conferencia_ok: false });
    expect(r?.status).toBe(422);
    const regras = (r?.pendencias ?? []).map((p) => p.regra);
    expect(regras).toEqual(
      expect.arrayContaining(["selecao_max_200", "separacao_obrigatoria", "conferencia_obrigatoria"]),
    );
  });
});

describe("exportações privadas/efêmeras do console", () => {
  afterEach(() => limparExportsConsole());

  it("CSV escapa células e neutraliza fórmula de planilha, preservando o número do pedido", () => {
    const csv = gerarCsvPedidos([
      { id: "o1", numero: "SYNTH-PED-A-0001", status: "created", meta: { numero: "SYNTH-PED-A-0001" } },
      { id: "o2", internal_id: "=HYPERLINK(\"x\")", status: "created" },
    ]);
    expect(csv).toContain("SYNTH-PED-A-0001");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv.split("\r\n")[0]).toBe("id,numero,status,cliente");
  });

  it("download só sai para a mesma organização e expira pelo TTL", () => {
    const agora = 1_800_000_000_000;
    const reg = registrarExportConsole({
      organizationId: "org-a",
      companyUuid: "company-a",
      formato: "csv",
      pedidos: [{ id: "o1", numero: "SYNTH-PED-A-0001" }],
      agoraMs: agora,
    });
    expect(obterExportConsole({ organizationId: "org-a", exportId: reg.id, agoraMs: agora })).not.toBeNull();
    expect(obterExportConsole({ organizationId: "org-b", exportId: reg.id, agoraMs: agora })).toBeNull();
    expect(
      obterExportConsole({ organizationId: "org-a", exportId: reg.id, agoraMs: agora + EXPORT_TTL_MS + 1 }),
    ).toBeNull();
    expect(obterExportConsole({ organizationId: "org-a", exportId: "nao-existe", agoraMs: agora })).toBeNull();
  });

  it("cota é POR organização: exports válidos de outra org nunca são despejados", () => {
    limparExportsConsole();
    const agora = 1_800_000_000_000;
    const deB = registrarExportConsole({
      organizationId: "org-b",
      companyUuid: "company-b",
      formato: "csv",
      pedidos: [{ id: "ob1", numero: "SYNTH-PED-B-0001" }],
      agoraMs: agora,
    });
    const deA: string[] = [];
    for (let i = 0; i < MAX_EXPORTS_POR_ORG + 1; i += 1) {
      const reg = registrarExportConsole({
        organizationId: "org-a",
        companyUuid: "company-a",
        formato: "csv",
        pedidos: [{ id: `oa-${i}`, numero: `SYNTH-PED-A-${i}` }],
        agoraMs: agora + i,
      });
      deA.push(reg.id);
    }
    // Org B intacta mesmo após a org A estourar a própria cota.
    expect(obterExportConsole({ organizationId: "org-b", exportId: deB.id, agoraMs: agora + 1000 })).not.toBeNull();
    // Eviction só da org A: o mais antigo de A saiu, o mais novo ficou.
    expect(obterExportConsole({ organizationId: "org-a", exportId: deA[0]!, agoraMs: agora + 1000 })).toBeNull();
    expect(
      obterExportConsole({
        organizationId: "org-a",
        exportId: deA[deA.length - 1]!,
        agoraMs: agora + 1000,
      }),
    ).not.toBeNull();
  });
});

describe("corpo de POST /v1/orders enviado à zona (CreateOrderRequest real)", () => {
  const entrada = {
    numero: "SYNTH-API-18-IDEM-0001",
    cliente: "k0000000-0000-4000-8000-0000000000a1",
    waypoints: 1,
    drivers: ["d0000000-0000-4000-8000-0000000000a1"],
  };

  it("envia pickup+dropoff estruturados (regra do CreateOrderRequest) e não manda type inexistente", () => {
    const corpo = montarCorpoPedidoZona(entrada);
    expect(corpo.internal_id).toBe(entrada.numero);
    expect(corpo.notes).toBe("Pedido criado pelo console Nexus");
    // Sem `payload`, a zona exige pickup+dropoff OU waypoints array min:2.
    expect(corpo.waypoints).toBeUndefined();
    expect(typeof corpo.type).toBe("undefined");
    for (const ponto of [corpo.pickup, corpo.dropoff]) {
      expect(ponto && typeof ponto === "object").toBe(true);
      const p = ponto as Record<string, unknown>;
      expect(typeof p.street1).toBe("string");
      expect(typeof p.city).toBe("string");
      expect(p.country).toBe("BR");
      // Coordenadas fornecidas não-zero e claramente artificiais (±89.9/±179.9):
      // Place::createFromMixed não trata como ausente nem chama geocodificação.
      expect(typeof p.latitude).toBe("number");
      expect(typeof p.longitude).toBe("number");
      expect(p.latitude).not.toBe(0);
      expect(p.longitude).not.toBe(0);
      expect(Math.abs(p.latitude as number)).toBeGreaterThanOrEqual(89);
      expect(Math.abs(p.longitude as number)).toBeGreaterThanOrEqual(179);
    }
    const corpoTxt = JSON.stringify(corpo);
    expect(corpoTxt).toContain(entrada.numero);
    expect(corpoTxt).toContain("synthetic");
  });

  it("tenant nunca entra no corpo (vem só da sessão/credencial) e campos extras são ignorados", () => {
    const comTentativa = {
      ...entrada,
      company_uuid: "00000000-0000-4000-8000-0000000000bb",
      organization_id: "00000000-0000-4000-8000-0000000000bb",
    } as unknown as Parameters<typeof montarCorpoPedidoZona>[0];
    const corpo = montarCorpoPedidoZona(comTentativa);
    expect(corpo.company_uuid).toBeUndefined();
    expect(corpo.organization_id).toBeUndefined();
    const txt = JSON.stringify(corpo);
    expect(txt).not.toContain("company_uuid");
    expect(txt).not.toContain("organization_id");
    expect(txt).not.toContain("0000000000bb");
    // Sem PII/segredo/stack/SQL no corpo.
    expect(txt).not.toMatch(/authorization|bearer|token|password|secret|stack|select\s+/i);
  });

  it("respeita notes do usuário e preserva metadados do console em meta", () => {
    const corpo = montarCorpoPedidoZona({ ...entrada, notes: "Observação sintética" });
    expect(corpo.notes).toBe("Observação sintética");
    expect(corpo.meta).toEqual({
      numero: entrada.numero,
      cliente: entrada.cliente,
      waypoints: 1,
      drivers: entrada.drivers,
      synthetic: true,
      origem: "console-nexus",
    });
  });

  it("origem e destino são pontos distintos e nenhum campo é '', null ou undefined", () => {
    const corpo = montarCorpoPedidoZona(entrada);
    expect(corpo.pickup).not.toEqual(corpo.dropoff);
    for (const v of Object.values(corpo)) {
      expect(v).not.toBe("");
      expect(v).not.toBeNull();
      expect(v).not.toBeUndefined();
    }
  });
});
