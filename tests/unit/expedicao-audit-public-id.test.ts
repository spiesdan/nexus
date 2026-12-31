import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regressão do PR corretivo de auditoria da Expedição: pedidos da zona têm
 * public_id Fleetbase (`order_…`), não uuid. `api_audit_log.resource_id` é
 * uuid nullable, então o public_id vai em `metadata.recurso` e `resourceId`
 * fica null (mesmo padrão de lib/mcp/audit.ts). O insert com `order_…` em
 * `resource_id` falhava e a linha de auditoria se perdia sem erro HTTP.
 */
const ORG_A = "0a000000-0000-4000-8000-000000000001";
const COMPANY_A = "a0000000-0000-4000-8000-000000000001";
const USER_A = "e0000000-0000-4000-8000-0000000000a1";
const ORDER_PUBLIC_ID = "order_w7zu5kt4c0";

const state = vi.hoisted(() => ({
  audits: [] as Array<Record<string, unknown>>,
  zona: null as null | ((r: { method: string; caminho: string }) => Promise<{ status: number; json?: unknown }>),
  maybeSingleQueue: [] as Array<{ data: unknown; error: unknown }>,
}));

vi.mock("@/lib/audit", () => ({
  audit: async (e: Record<string, unknown>) => {
    state.audits.push(e);
  },
}));

vi.mock("@/lib/expedicao-bff/console-auth", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    autenticarConsole: async () => ({
      ok: true,
      sessao: {
        id: "s-sintetica-console-a",
        organizationId: ORG_A,
        userId: USER_A,
        papel: "manager",
        companyUuid: COMPANY_A,
        scope: ["expedicao:read", "expedicao:write", "expedicao:manage"],
        expiraEm: "2099-01-01T00:00:00.000Z",
        jti: "jti-sintetico",
        efemera: true,
      },
    }),
  };
});

vi.mock("@/lib/expedicao-bff/pedidos", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    buscarPedidoBff: async (input: { orderId: string }) => ({
      id: input.orderId,
      public_id: input.orderId,
      internal_id: "SYNTH-PED-A-0001",
      company_uuid: COMPANY_A,
    }),
  };
});

vi.mock("@/lib/expedicao-bff/token-fleetbase", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    obterTokenFleetbase: async () => ({ token: "token-sintetico-zona" }),
  };
});

vi.mock("@/lib/expedicao-bff/cliente-zona", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    carregarConexaoOrg: async () => ({
      organizationId: ORG_A,
      companyUuid: COMPANY_A,
      origemUrl: "https://zona.example.invalid",
      credencial: null,
    }),
    criarClienteZona: async () => ({
      origem: "https://zona.example.invalid",
      requisitar: async (r: { method: string; caminho: string }) => {
        if (!state.zona) throw new Error("zona mock nao configurada");
        return state.zona(r);
      },
    }),
  };
});

vi.mock("@/lib/expedicao-bff/gate-publicacao", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    assinarAutorizacaoGate: () => ({ grant: "grant-sintetico" }),
  };
});

vi.mock("@/lib/supabase/admin", () => {
  const from = () => {
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = () => builder;
    builder.insert = () => builder;
    builder.update = () => builder;
    builder.maybeSingle = () =>
      Promise.resolve(state.maybeSingleQueue.shift() ?? { data: null, error: null });
    // await insert()/update() (sem select) resolve { error: null }
    builder.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve({ error: null }).then(res, rej);
    return builder;
  };
  return { createAdminClient: () => ({ from }) };
});

import { GET as orderGet } from "@/app/api/v1/expedicao/orders/[id]/route";
import { registrarPublicacaoConsole } from "@/lib/expedicao-bff/console-zona";
import { criarPedidoConsole } from "@/lib/expedicao-bff/console-zona";
import { publicarPedidoBff } from "@/lib/expedicao-bff/pedidos";

const sessao = {
  id: "s-sintetica-console-a",
  organizationId: ORG_A,
  userId: USER_A,
  papel: "manager" as const,
  companyUuid: COMPANY_A,
  scope: ["expedicao:read", "expedicao:write", "expedicao:manage"] as const,
  expiraEm: "2099-01-01T00:00:00.000Z",
  jti: "jti-sintetico",
  efemera: true,
};

describe("auditoria de pedidos com public_id Fleetbase não-uuid", () => {
  beforeEach(() => {
    state.audits = [];
    state.zona = null;
    state.maybeSingleQueue = [];
  });

  it("console_ordem_criada: resourceId null e public_id em metadata.recurso; resposta 201 preservada", async () => {
    state.zona = async (r) => {
      expect(r.method).toBe("POST");
      expect(r.caminho).toBe("/v1/orders");
      return { status: 201, json: { id: ORDER_PUBLIC_ID } };
    };
    const criado = await criarPedidoConsole({
      sessao: sessao as never,
      numero: "SYNTH-PED-A-0001",
      idempotencyKey: "idem-sintetica-0001",
      requestId: "req-criada-1",
    });
    expect(criado).toEqual({ id: ORDER_PUBLIC_ID, numero: "SYNTH-PED-A-0001" });
    const auditoria = state.audits.find((a) => a.action === "expedicao.console_ordem_criada");
    expect(auditoria).toMatchObject({
      resourceType: "order",
      resourceId: null,
      metadata: expect.objectContaining({ recurso: `order:${ORDER_PUBLIC_ID}` }),
    });
  });

  it("console_ordem_lida: GET 200 preservado, resourceId null e public_id em metadata.recurso", async () => {
    const req = new NextRequest(`http://console.local/api/v1/expedicao/orders/${ORDER_PUBLIC_ID}`);
    const resp = await orderGet(req, { params: Promise.resolve({ id: ORDER_PUBLIC_ID }) });
    expect(resp.status).toBe(200);
    const body = (await resp.json()) as { data: { pedido: { id: string } } };
    expect(body.data.pedido.id).toBe(ORDER_PUBLIC_ID);
    const auditoria = state.audits.find((a) => a.action === "expedicao.console_ordem_lida");
    expect(auditoria).toMatchObject({
      resourceType: "order",
      resourceId: null,
      metadata: expect.objectContaining({ recurso: `order:${ORDER_PUBLIC_ID}` }),
    });
  });

  it("bff_publicacao_autorizada: resourceId null e public_id em metadata.recurso", async () => {
    state.maybeSingleQueue = [{ data: null, error: null }];
    const resultado = await registrarPublicacaoConsole({
      sessao: sessao as never,
      orderId: ORDER_PUBLIC_ID,
      acao: "publicar",
      versao: 1,
      idempotencyKey: "idem-sintetica-0002",
      requestId: "req-publicada-1",
      rota: `/api/v1/expedicao/orders/${ORDER_PUBLIC_ID}/publish`,
    });
    expect(resultado.status).toBe(200);
    const auditoria = state.audits.find((a) => a.action === "expedicao.bff_publicacao_autorizada");
    expect(auditoria).toMatchObject({
      resourceType: "order",
      resourceId: null,
      metadata: expect.objectContaining({ recurso: `order:${ORDER_PUBLIC_ID}` }),
    });
  });

  it("BFF P1 (pedidos.ts): publicação negada e autorizada com resourceId null e metadata completa", async () => {
    const rota = `/api/v1/expedicao-bff/orders/${ORDER_PUBLIC_ID}/publish`;
    const negada = await publicarPedidoBff({
      sessao: sessao as never,
      orderId: ORDER_PUBLIC_ID,
      versao: 1,
      idempotencyKey: "idem-sintetica-0003",
      requestId: "req-bff-negada-1",
      rota,
      opts: {
        verificadorComplemento: async () => ({
          complementoDisponivel: false,
          versaoAtual: null,
          pendencias: null,
        }),
      },
    });
    expect(negada.ok).toBe(false);
    const auditNegada = state.audits.find((a) => a.action === "expedicao.bff_publicacao_negada");
    expect(auditNegada).toMatchObject({
      resourceType: "order",
      resourceId: null,
      metadata: expect.objectContaining({
        rota,
        recurso: `order:${ORDER_PUBLIC_ID}`,
        company_uuid: COMPANY_A,
        resultado: "negado",
      }),
    });

    state.maybeSingleQueue = [
      { data: null, error: null },
      { data: { id: "9b000000-0000-4000-8000-0000000000a1" }, error: null },
    ];
    state.zona = async (r) => {
      expect(r.caminho).toBe(`/v1/orders/${encodeURIComponent(ORDER_PUBLIC_ID)}/publish`);
      return { status: 200, json: { id: ORDER_PUBLIC_ID, status: "publicado" } };
    };
    const autorizada = await publicarPedidoBff({
      sessao: sessao as never,
      orderId: ORDER_PUBLIC_ID,
      versao: 1,
      idempotencyKey: "idem-sintetica-0004",
      requestId: "req-bff-autorizada-1",
      rota,
      opts: {
        verificadorComplemento: async () => ({
          complementoDisponivel: true,
          versaoAtual: 1,
          pendencias: [],
        }),
      },
    });
    expect(autorizada).toMatchObject({ ok: true, status: 200 });
    const auditAutorizada = state.audits.find(
      (a) => a.action === "expedicao.bff_publicacao_autorizada",
    );
    expect(auditAutorizada).toMatchObject({
      resourceType: "order",
      resourceId: null,
      metadata: expect.objectContaining({
        rota,
        recurso: `order:${ORDER_PUBLIC_ID}`,
        company_uuid: COMPANY_A,
        resultado: "ok",
      }),
    });
  });
});

// ---------------------------------------------------------------------------
// Varredura estática: nenhum audit() da Expedição passa id não-uuid em
// resourceId. Os ids de pedido da zona usam null + metadata.recurso; os
// demais resourceId só podem vir de colunas uuid conhecidas do Nexus.
// ---------------------------------------------------------------------------
function arquivosTs(dir: string, filtro: (rel: string) => boolean): string[] {
  const raiz = process.cwd();
  const saida: string[] = [];
  const andar = (abs: string) => {
    for (const nome of readdirSync(abs)) {
      const full = path.join(abs, nome);
      if (statSync(full).isDirectory()) {
        if (nome === "node_modules" || nome === ".next") continue;
        andar(full);
      } else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts")) {
        const rel = path.relative(raiz, full);
        if (filtro(rel)) saida.push(rel);
      }
    }
  };
  andar(path.join(raiz, dir));
  return saida;
}

function blocosAudit(conteudo: string): Array<{ linha: number; bloco: string }> {
  const blocos: Array<{ linha: number; bloco: string }> = [];
  const re = /audit\(\{/g;
  for (const m of conteudo.matchAll(re)) {
    let i = (m.index ?? 0) + m[0].length;
    let prof = 1;
    while (i < conteudo.length && prof > 0) {
      if (conteudo[i] === "{") prof += 1;
      else if (conteudo[i] === "}") prof -= 1;
      i += 1;
    }
    blocos.push({
      linha: conteudo.slice(0, m.index).split("\n").length,
      bloco: conteudo.slice((m.index ?? 0) + m[0].length, i - 1),
    });
  }
  return blocos;
}

describe("varredura de resourceId nos audit() da Expedição", () => {
  const arquivos = [
    ...arquivosTs("lib/expedicao-bff", () => true),
    ...arquivosTs("app/api", (rel) => rel.startsWith("app/api/v1/expedicao/") || rel.startsWith("app/api/v1/expedicao-bff/") || rel.startsWith("app/api/internal/expedicao/")),
  ];

  // Fontes uuid comprovadas no schema do Nexus (PKs uuid): sessão, arquivo BFF,
  // membership, export, endpoint/inbox de webhook. Qualquer outro id é erro.
  const fontesUuidPermitidas = new Set([
    "sessao.id",
    "(sessaoData as { id: string }).id",
    "id", // arquivos.ts: id do insert em expedicao_bff_arquivos (uuid)
    "row.id", // arquivos.ts: coluna uuid de expedicao_bff_arquivos
    "arquivoId", // arquivos.ts: PK uuid de expedicao_bff_arquivos
    "alvo.id", // membros.ts: PK uuid de user_organizations
    "registro.id", // export: randomUUID() em relatorios-console.ts
    "endpoint.id", // webhook: PK uuid de expedicao_webhook_endpoints
    "linha.id", // webhook: PK uuid de expedicao_webhook_inbox
    "(gravado as { id: string }).id", // webhook: id uuid do insert no inbox
    "item.id", // P4.1 F1: PK uuid de shipment_orders (separação/reconferência)
    "cargaId", // P4.1 F1: shipments.id uuid validado por UUID_RE no serviço
    "input.cargaId", // P4.1 F2: shipments.id uuid validado por UUID_RE no serviço
    "cargaNexusId", // P4.1 F2: UUID Nexus resolvido por resolverCargaNexusId (UUID_RE)
  ]);

  it("todos os audit() têm resourceId null ou fonte uuid comprovada (nunca order_…)", () => {
    const permitidosNoArquivo: Record<string, Set<string>> = {
      "lib/expedicao-bff/arquivos.ts": new Set(["id", "row.id", "arquivoId"]),
      "lib/expedicao-bff/membros.ts": new Set(["alvo.id"]),
      "lib/expedicao-bff/p4-1-cargas.ts": new Set(["item.id", "cargaId", "cargaNexusId"]),
      // P4.1 F2: `input.cargaId` validado por UUID_RE antes de qualquer query
      // (shipments.id uuid) nos auditos de publicação/fechamento/PDF; e
      // `cargaNexusId` = UUID Nexus resolvido por resolverCargaNexusId.
      "lib/expedicao-bff/p4-1-f2-carga.ts": new Set(["input.cargaId", "cargaNexusId"]),
      // P4.2-01: `row` é a linha de expedicao_cadastros (PK id uuid, default
      // gen_random_uuid()) lida/gravada pelo BFF de frota — nunca um id da zona.
      "lib/expedicao-bff/frota-cadastros.ts": new Set(["row.id"]),
      "app/api/v1/expedicao/exports/[id]/download/route.ts": new Set(["registro.id"]),
      "app/api/v1/expedicao/reports/export/route.ts": new Set(["registro.id"]),
      "app/api/v1/expedicao/webhooks/fleetbase/[rota]/route.ts": new Set(["endpoint.id", "linha.id", "(gravado as { id: string }).id"]),
      "app/api/v1/expedicao-bff/session/logout/route.ts": new Set(["sessao.id"]),
      "app/api/internal/expedicao/sso/exchange/route.ts": new Set(["(sessaoData as { id: string }).id"]),
    };
    const problemas: string[] = [];
    for (const rel of arquivos) {
      const conteudo = readFileSync(path.join(process.cwd(), rel), "utf8");
      for (const { linha, bloco } of blocosAudit(conteudo)) {
        const m = bloco.match(/resourceId:\s*([^,\n]+)/);
        const bruto = m?.[1];
        if (!bruto) continue;
        const valor = bruto.trim();
        if (valor === "null") continue;
        if (!fontesUuidPermitidas.has(valor) || !permitidosNoArquivo[rel]?.has(valor)) {
          problemas.push(`${rel}:${linha} resourceId=${valor}`);
        }
      }
    }
    expect(problemas).toEqual([]);
  });

  it("call sites de pedido usam null + metadata.recurso com o public_id", () => {
    const esperados: Record<string, number> = {
      "lib/expedicao-bff/console-zona.ts": 4,
      "lib/expedicao-bff/console-publicacao.ts": 1,
      "lib/expedicao-bff/pedidos.ts": 2,
      "app/api/v1/expedicao/orders/[id]/route.ts": 1,
    };
    for (const [rel, quantidade] of Object.entries(esperados)) {
      const conteudo = readFileSync(path.join(process.cwd(), rel), "utf8");
      const blocos = blocosAudit(conteudo).filter(({ bloco }) => /resourceType:\s*"order"/.test(bloco));
      expect(blocos.length, rel).toBe(quantidade);
      for (const { linha, bloco } of blocos) {
        expect(bloco, `${rel}:${linha}`).toMatch(/resourceId:\s*null/);
        expect(bloco, `${rel}:${linha}`).toMatch(/recurso:\s*`order:\$\{/);
      }
    }
  });
});
