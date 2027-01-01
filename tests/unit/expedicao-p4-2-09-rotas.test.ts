/* eslint-disable @typescript-eslint/no-explicit-any -- sessão/serviço mockados (teste) */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P4.2-09 — rotas do BFF do console (`/api/v1/expedicao-bff/{settings*,flags*,
 * relatorios*}`): 9 operações em 8 route.ts (contrato `p4209-v1` consumido pelo
 * PR #21). Mede o que a rota garante: sessão de console via `autenticarConsole`
 * (GET `expedicao:read` viewer+; PUT `expedicao:manage` manager+), tenant só da
 * sessão (header/query/body de tenant negados antes de qualquer chamada),
 * `Idempotency-Key` nos PUT, corpo/query estritos com códigos da zona, envelope
 * `{ data, meta? }` + headers `no-store, private`/`nosniff`, 4xx de negócio
 * preservado e 503 fixo. Nenhuma rede/chamada real.
 */

const ORG = "0a000000-0000-4000-8000-000000000001";
const COMPANY = "a0000000-0000-4000-8000-000000000001";
const USER = "e0000000-0000-4000-8000-0000000000a1";
const IDEM = "p4209-idem-00000001";

const ESCOPOS = {
  viewer: ["expedicao:read"],
  agent: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
  manager: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
} as const;

const estado = vi.hoisted(() => ({
  naoAutenticado: false,
  papel: "manager" as keyof typeof ESCOPOS,
  authCalls: [] as Array<{ method: string; escopo?: string; permitirQuery: string[] }>,
  chamadas: [] as Array<{ fn: string; args: any[] }>,
  resposta: { data: {} } as { data: unknown; meta?: Record<string, unknown> },
  erroZona: null as { status: number; corpo: Record<string, unknown> } | null,
  indisponivel: false,
}));

const SESSAO = {
  id: "sessao-1",
  organizationId: ORG,
  userId: USER,
  papel: "manager" as const,
  companyUuid: COMPANY,
  scope: [...ESCOPOS.manager],
  expiraEm: "2026-12-31T23:00:00.000Z",
  jti: "jti-1",
  efemera: true,
};

vi.mock("@/lib/expedicao-bff/console-auth", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  const { fail } = await import("@/lib/api/wrappers");
  const requestTentaTenant = real.requestTentaTenant as (
    req: NextRequest,
    permitir?: readonly string[],
  ) => string | null;
  const NO_STORE = real.NO_STORE as Record<string, string>;
  return {
    ...real,
    autenticarConsole: async (
      req: NextRequest,
      opts: { requestId: string; escopo?: string; permitirQuery?: readonly string[] },
    ) => {
      estado.authCalls.push({
        method: req.method,
        escopo: opts.escopo,
        permitirQuery: [...(opts.permitirQuery ?? [])],
      });
      if (estado.naoAutenticado) {
        return {
          ok: false,
          response: fail("unauthenticated", "Sessão inválida.", 401, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      const tentativa = requestTentaTenant(req, opts.permitirQuery ?? []);
      if (tentativa) {
        return {
          ok: false,
          response: fail("invalid_request", "Requisição inválida.", 400, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      const escopos = ESCOPOS[estado.papel];
      if (opts.escopo && !escopos.includes(opts.escopo as never)) {
        return {
          ok: false,
          response: fail("forbidden_role", "Permissão insuficiente.", 403, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      return {
        ok: true,
        sessao: { ...SESSAO, papel: estado.papel, scope: [...escopos] },
        usuario: { id: USER },
        requestId: opts.requestId,
      };
    },
  };
});

vi.mock("@/lib/expedicao-bff/p4-2-09-settings", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  const responder =
    (fn: string) =>
    async (...args: any[]) => {
      estado.chamadas.push({ fn, args });
      if (estado.indisponivel) throw new (real.P4209IndisponivelError as new () => Error)();
      if (estado.erroZona) {
        throw new (real.P4209ErroZonaError as new (s: number, c: Record<string, unknown>) => Error)(
          estado.erroZona.status,
          estado.erroZona.corpo,
        );
      }
      return estado.resposta;
    };
  return {
    ...real,
    listarSettingsP4209: responder("listarSettings"),
    obterCategoriaSettingsP4209: responder("obterCategoria"),
    atualizarCategoriaSettingsP4209: responder("atualizarCategoria"),
    listarAuditoriaSettingsP4209: responder("listarAuditoria"),
    listarFlagsP4209: responder("listarFlags"),
    atualizarFlagP4209: responder("atualizarFlag"),
    gerarRelatorioP4209: responder("gerarRelatorio"),
  };
});

function req(
  path: string,
  init: { method?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if (init.headers && "content-type" in init.headers) {
    if (init.headers["content-type"] === "") headers.delete("content-type");
  }
  const body =
    init.rawBody !== undefined
      ? init.rawBody
      : init.body !== undefined
        ? JSON.stringify(init.body)
        : undefined;
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(body !== undefined ? { body } : {}),
  });
}

const IDEM_H = { "idempotency-key": IDEM };

async function importar(sub: string) {
  return import(`@/app/api/v1/expedicao-bff/${sub}/route`);
}

beforeEach(() => {
  vi.clearAllMocks();
  estado.naoAutenticado = false;
  estado.papel = "manager";
  estado.authCalls.length = 0;
  estado.chamadas.length = 0;
  estado.erroZona = null;
  estado.indisponivel = false;
  estado.resposta = {
    data: { versao: "p4209-v1", categorias: {} },
    meta: { gerado_em: "2026-12-31T12:00:00.000Z" },
  };
});

function assertHeadersP4209(res: Response): void {
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  expect(res.headers.get("pragma")).toBe("no-cache");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
}

describe("P4.2-09 rotas — GETs de settings e flags (viewer+)", () => {
  it("GET /settings: viewer lê, envelope {data,meta} preservado, headers no-store/private", async () => {
    estado.papel = "viewer";
    const { GET } = await importar("settings");
    const res = await GET(req("/api/v1/expedicao-bff/settings"));
    expect(res.status).toBe(200);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({
      data: { versao: "p4209-v1", categorias: {} },
      meta: { gerado_em: "2026-12-31T12:00:00.000Z" },
    });
    expect(estado.authCalls[0]).toMatchObject({ method: "GET", escopo: "expedicao:read" });
    expect(estado.chamadas).toHaveLength(1);
    expect(estado.chamadas[0]!.fn).toBe("listarSettings");
    expect(estado.chamadas[0]!.args[0]).toMatchObject({ organizationId: ORG, companyUuid: COMPANY });
  });

  it("GET /settings sem sessão → 401 e sem chamar a zona", async () => {
    estado.naoAutenticado = true;
    const { GET } = await importar("settings");
    const res = await GET(req("/api/v1/expedicao-bff/settings"));
    expect(res.status).toBe(401);
    expect(estado.chamadas).toHaveLength(0);
  });

  it("GET /settings recusa tenant em header/query e query desconhecida antes do serviço", async () => {
    const { GET } = await importar("settings");
    for (const r of [
      req("/api/v1/expedicao-bff/settings?company_uuid=" + COMPANY),
      req("/api/v1/expedicao-bff/settings?organization_id=" + ORG),
      req("/api/v1/expedicao-bff/settings?foo=1"),
      req("/api/v1/expedicao-bff/settings", { headers: { "x-company-uuid": COMPANY } }),
      req("/api/v1/expedicao-bff/settings", { headers: { "x-org": ORG } }),
    ]) {
      const res = await GET(r);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "invalid_request" } });
    }
    expect(estado.chamadas).toHaveLength(0);
  });

  it("GET /settings/auditoria: limite opcional 1..200; ausente → null; inválido/repetido → 422", async () => {
    estado.resposta = { data: [], meta: { total: 0 } };
    const { GET } = await importar("settings/auditoria");
    let res = await GET(req("/api/v1/expedicao-bff/settings/auditoria?limite=50"));
    expect(res.status).toBe(200);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({ data: [], meta: { total: 0 } });
    expect(estado.chamadas[0]!.args[1]).toBe(50);
    expect(estado.authCalls[0]!.permitirQuery).toEqual(["limite"]);

    estado.chamadas.length = 0;
    res = await GET(req("/api/v1/expedicao-bff/settings/auditoria"));
    expect(res.status).toBe(200);
    expect(estado.chamadas[0]!.args[1]).toBeNull();

    for (const qs of ["limite=0", "limite=201", "limite=abc", "limite=1&limite=2", "limite=10&x=1"]) {
      res = await GET(req(`/api/v1/expedicao-bff/settings/auditoria?${qs}`));
      expect([400, 422]).toContain(res.status);
    }
    estado.chamadas.length = 0;
    res = await GET(req("/api/v1/expedicao-bff/settings/auditoria?limite=0"));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: { code: "payload_invalido" } });
    // Chave em maiúsculas passa pelo guard (compara lowercase), mas aqui é
    // recusada — nunca vira default silencioso.
    for (const qs of ["LIMITE=50", "Limite=50", "limite=10&LIMITE=50"]) {
      res = await GET(req(`/api/v1/expedicao-bff/settings/auditoria?${qs}`));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "invalid_request" } });
    }
    expect(estado.chamadas).toHaveLength(0);
  });

  it("GET /settings/:categoria: categoria inválida → 404 categoria_desconhecida sem zona; válida repassa", async () => {
    estado.resposta = { data: { categoria: "mapa", rotulo: "Mapa", valores: {}, sobrescritos: [] } };
    const { GET } = await importar("settings/[categoria]");
    let res = await GET(req("/api/v1/expedicao-bff/settings/mapa"), {
      params: Promise.resolve({ categoria: "mapa" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { categoria: "mapa", rotulo: "Mapa", valores: {}, sobrescritos: [] },
    });
    expect(estado.chamadas[0]!.args).toMatchObject([expect.objectContaining({ companyUuid: COMPANY }), "mapa"]);

    estado.chamadas.length = 0;
    for (const categoria of ["Mapa", "mapa!", "mapa/extra", "mapa1", "a".repeat(41)]) {
      res = await GET(req(`/api/v1/expedicao-bff/settings/${encodeURIComponent(categoria)}`), {
        params: Promise.resolve({ categoria }),
      });
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: { code: "categoria_desconhecida" } });
    }
    expect(estado.chamadas).toHaveLength(0);

    estado.erroZona = {
      status: 404,
      corpo: { error: "Categoria de configuração desconhecida.", codigo: "categoria_desconhecida" },
    };
    res = await GET(req("/api/v1/expedicao-bff/settings/desconhecida"), {
      params: Promise.resolve({ categoria: "desconhecida" }),
    });
    expect(res.status).toBe(404);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({
      error: "Categoria de configuração desconhecida.",
      codigo: "categoria_desconhecida",
    });
  });

  it("GET /flags: viewer lê catálogo de flags com meta.versao", async () => {
    estado.resposta = {
      data: [
        {
          flag: "p4_2_09_relatorios_settings",
          rotulo: "Relatórios/settings",
          habilitada: false,
          padrao: false,
          atualizada_em: null,
        },
      ],
      meta: { versao: "p4209-v1" },
    };
    const { GET } = await importar("flags");
    const res = await GET(req("/api/v1/expedicao-bff/flags"));
    expect(res.status).toBe(200);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({
      data: [
        {
          flag: "p4_2_09_relatorios_settings",
          rotulo: "Relatórios/settings",
          habilitada: false,
          padrao: false,
          atualizada_em: null,
        },
      ],
      meta: { versao: "p4209-v1" },
    });
    expect(estado.authCalls[0]).toMatchObject({ escopo: "expedicao:read" });
  });
});

describe("P4.2-09 rotas — PUT de settings/:categoria (manager+, idem, corpo estrito)", () => {
  beforeEach(() => {
    estado.resposta = {
      data: { categoria: "mapa", rotulo: "Mapa", valores: { provedor: "google" }, sobrescritos: ["provedor"] },
      meta: { alteracoes: { provedor: { antes: "openstreetmap", depois: "google" } }, alterado: true },
    };
  });

  it("manager atualiza com Idempotency-Key e repassa só os valores; envelope e headers preservados", async () => {
    const { PUT } = await importar("settings/[categoria]");
    const res = await PUT(
      req("/api/v1/expedicao-bff/settings/mapa", {
        method: "PUT",
        headers: IDEM_H,
        body: { provedor: "google" },
      }),
      { params: Promise.resolve({ categoria: "mapa" }) },
    );
    expect(res.status).toBe(200);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({
      data: { categoria: "mapa", rotulo: "Mapa", valores: { provedor: "google" }, sobrescritos: ["provedor"] },
      meta: { alteracoes: { provedor: { antes: "openstreetmap", depois: "google" } }, alterado: true },
    });
    expect(estado.authCalls[0]).toMatchObject({ method: "PUT", escopo: "expedicao:manage" });
    expect(estado.chamadas[0]!.fn).toBe("atualizarCategoria");
    expect(estado.chamadas[0]!.args[2]).toEqual({ provedor: "google" });
  });

  it("viewer e agent não escrevem (403 forbidden_role) e nada chega à zona", async () => {
    const { PUT } = await importar("settings/[categoria]");
    for (const papel of ["viewer", "agent"] as const) {
      estado.papel = papel;
      const res = await PUT(
        req("/api/v1/expedicao-bff/settings/mapa", {
          method: "PUT",
          headers: IDEM_H,
          body: { provedor: "google" },
        }),
        { params: Promise.resolve({ categoria: "mapa" }) },
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: { code: "forbidden_role" } });
    }
    expect(estado.chamadas).toHaveLength(0);
  });

  it("Idempotency-Key obrigatório (ausente/curta/estranha → 422) e categoria inválida → 404", async () => {
    const { PUT } = await importar("settings/[categoria]");
    for (const idem of [undefined, "curta", "com espaço 123", "a".repeat(201)]) {
      const headers: Record<string, string> = idem === undefined ? {} : { "idempotency-key": idem };
      const res = await PUT(
        req("/api/v1/expedicao-bff/settings/mapa", {
          method: "PUT",
          headers,
          body: { provedor: "google" },
        }),
        { params: Promise.resolve({ categoria: "mapa" }) },
      );
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: { code: "payload_invalido" } });
    }
    const resCat = await PUT(
      req("/api/v1/expedicao-bff/settings/Mapa!", {
        method: "PUT",
        headers: IDEM_H,
        body: { provedor: "google" },
      }),
      { params: Promise.resolve({ categoria: "Mapa!" }) },
    );
    expect(resCat.status).toBe(404);
    expect(estado.chamadas).toHaveLength(0);
  });

  it("corpo estrito: 415 tipo inválido, 400 JSON quebrado, 413 >16KiB, 422 lista/null/vazio/tenant/protótipo", async () => {
    const { PUT } = await importar("settings/[categoria]");
    const chamar = (r: NextRequest) => PUT(r, { params: Promise.resolve({ categoria: "mapa" }) });

    let res = await chamar(req("/api/x", { method: "PUT", headers: { ...IDEM_H, "content-type": "text/plain" }, rawBody: "{}" }));
    expect(res.status).toBe(415);
    expect(await res.json()).toMatchObject({ error: { code: "content_type_invalido" } });

    res = await chamar(req("/api/x", { method: "PUT", headers: { ...IDEM_H, "content-type": "" }, rawBody: "{}" }));
    expect(res.status).toBe(415);

    res = await chamar(
      req("/api/x", { method: "PUT", headers: IDEM_H, rawBody: "{invalido", }),
    );
    // sem content-type o parser recusa 415 antes do JSON; com application/json:
    res = await chamar(
      req("/api/x", { method: "PUT", headers: { ...IDEM_H, "content-type": "application/json" }, rawBody: "{invalido" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "json_invalido" } });

    res = await chamar(
      req("/api/x", { method: "PUT", headers: { ...IDEM_H, "content-type": "application/json" }, rawBody: "" }),
    );
    expect(res.status).toBe(400);

    res = await chamar(
      req("/api/x", {
        method: "PUT",
        headers: IDEM_H,
        body: { provedor: "x".repeat(17 * 1024) },
      }),
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: { code: "payload_muito_grande" } });

    for (const rawBody of [
      "[]",
      "null",
      '"texto"',
      "{}",
      '{"company_uuid":"' + COMPANY + '"}',
      '{"organization_id":"' + ORG + '"}',
      '{"tenant":"x"}',
      '{"__proto__":{"x":1}}',
      '{"constructor":{"x":1}}',
      '{"Company_UUID":"x"}',
    ]) {
      res = await chamar(
        req("/api/x", { method: "PUT", headers: { ...IDEM_H, "content-type": "application/json" }, rawBody }),
      );
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: { code: "payload_invalido" } });
    }
    expect(estado.chamadas).toHaveLength(0);
  });

  it("422 de negócio da zona volta com status, envelope {error,codigo,erros} e no-store/private", async () => {
    estado.erroZona = {
      status: 422,
      corpo: {
        error: "Configuração inválida.",
        codigo: "configuracao_invalida",
        erros: { distancia_max_km: "Fora do intervalo permitido (1..2000)." },
      },
    };
    const { PUT } = await importar("settings/[categoria]");
    const res = await PUT(
      req("/api/x", { method: "PUT", headers: IDEM_H, body: { distancia_max_km: 9999 } }),
      { params: Promise.resolve({ categoria: "mapa" }) },
    );
    expect(res.status).toBe(422);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({
      error: "Configuração inválida.",
      codigo: "configuracao_invalida",
      erros: { distancia_max_km: "Fora do intervalo permitido (1..2000)." },
    });
  });
});

describe("P4.2-09 rotas — PUT de flags/:flag (manager+, corpo exato)", () => {
  const FLAG = "p4_2_09_relatorios_settings";
  beforeEach(() => {
    estado.resposta = {
      data: { flag: FLAG, rotulo: "Relatórios/settings", habilitada: true, padrao: false, atualizada_em: null, alterada: true },
    };
  });

  it("manager liga/desliga flag com corpo exato e recebe o item com `alterada`", async () => {
    const { PUT } = await importar("flags/[flag]");
    const res = await PUT(
      req(`/api/v1/expedicao-bff/flags/${FLAG}`, {
        method: "PUT",
        headers: IDEM_H,
        body: { habilitada: true },
      }),
      { params: Promise.resolve({ flag: FLAG }) },
    );
    expect(res.status).toBe(200);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({
      data: { flag: FLAG, rotulo: "Relatórios/settings", habilitada: true, padrao: false, atualizada_em: null, alterada: true },
    });
    expect(estado.chamadas[0]!.args[2]).toBe(true);
  });

  it("viewer/agent → 403; sem idem → 422; corpo extra/tipo errado → 422; flag inválida → 404", async () => {
    const { PUT } = await importar("flags/[flag]");
    const chamar = (opts: {
      flag?: string;
      headers?: Record<string, string>;
      body?: unknown;
      rawBody?: string;
      papel?: keyof typeof ESCOPOS;
    }) => {
      if (opts.papel) estado.papel = opts.papel;
      return PUT(
        req(`/api/v1/expedicao-bff/flags/${opts.flag ?? FLAG}`, {
          method: "PUT",
          headers: opts.headers ?? IDEM_H,
          ...(opts.rawBody !== undefined
            ? { rawBody: opts.rawBody, headers: { ...(opts.headers ?? IDEM_H), "content-type": "application/json" } }
            : {}),
          ...(opts.body !== undefined ? { body: opts.body } : {}),
        }),
        { params: Promise.resolve({ flag: opts.flag ?? FLAG }) },
      );
    };

    let res = await chamar({ papel: "viewer", body: { habilitada: true } });
    expect(res.status).toBe(403);
    estado.papel = "agent";
    res = await chamar({ body: { habilitada: true } });
    expect(res.status).toBe(403);
    estado.papel = "manager";

    res = await chamar({ headers: {}, body: { habilitada: true } });
    expect(res.status).toBe(422);

    for (const body of [
      { habilitada: "true" },
      { habilitada: 1 },
      { habilitada: true, extra: 1 },
      { habilitada: true, company_uuid: COMPANY },
      { ativa: true },
      {},
    ]) {
      res = await chamar({ body });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: { code: "payload_invalido" } });
    }

    res = await chamar({ flag: "Flag-Invalida", body: { habilitada: true } });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "flag_desconhecida" } });
    expect(estado.chamadas).toHaveLength(0);
  });

  it("flag desconhecida (404 da zona) e indisponível (503 fixo) são preservados", async () => {
    const { PUT } = await importar("flags/[flag]");
    estado.erroZona = { status: 404, corpo: { error: "Flag desconhecida no catálogo.", codigo: "flag_desconhecida" } };
    let res = await PUT(
      req(`/api/v1/expedicao-bff/flags/${FLAG}`, { method: "PUT", headers: IDEM_H, body: { habilitada: false } }),
      { params: Promise.resolve({ flag: FLAG }) },
    );
    expect(res.status).toBe(404);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({ error: "Flag desconhecida no catálogo.", codigo: "flag_desconhecida" });

    estado.erroZona = null;
    estado.indisponivel = true;
    res = await PUT(
      req(`/api/v1/expedicao-bff/flags/${FLAG}`, { method: "PUT", headers: IDEM_H, body: { habilitada: false } }),
      { params: Promise.resolve({ flag: FLAG }) },
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "unavailable" } });
  });
});

describe("P4.2-09 rotas — relatórios sob demanda (viewer+)", () => {
  const ROTAS = [
    ["resumo", "resumo"],
    ["tentativas-entrega", "tentativas-entrega"],
    ["widgets-home", "widgets-home"],
  ] as const;

  it("a query de período validada é repassada e o envelope {data} volta com no-store/private", async () => {
    for (const [rota, tipo] of ROTAS) {
      estado.resposta = { data: { periodo: { de: "2026-12-01", ate: "2026-12-31" } } };
      const { GET } = await importar(`relatorios/${rota}`);
      const res = await GET(req(`/api/v1/expedicao-bff/relatorios/${rota}?de=2026-12-01&ate=2026-12-31`));
      expect(res.status).toBe(200);
      assertHeadersP4209(res);
      expect(await res.json()).toEqual({ data: { periodo: { de: "2026-12-01", ate: "2026-12-31" } } });
      expect(estado.chamadas[0]!.fn).toBe("gerarRelatorio");
      expect(estado.chamadas[0]!.args[1]).toBe(tipo);
      expect(estado.chamadas[0]!.args[2]).toEqual({ de: "2026-12-01", ate: "2026-12-31" });
      estado.chamadas.length = 0;
    }
  });

  it("sem parâmetros → período vazio (zona aplica default 7 dias); data malformada/repetida → 422 periodo_invalido", async () => {
    const { GET } = await importar("relatorios/resumo");
    let res = await GET(req("/api/v1/expedicao-bff/relatorios/resumo"));
    expect(res.status).toBe(200);
    expect(estado.chamadas[0]!.args[2]).toEqual({});

    estado.chamadas.length = 0;
    for (const qs of ["de=31/12/2026", "ate=2026-1-1", "de=2026-12-01&de=2026-12-02", "de=2026-12-01&ate=2026-12-31&ate=2026-12-30"]) {
      res = await GET(req(`/api/v1/expedicao-bff/relatorios/resumo?${qs}`));
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: { code: "periodo_invalido" } });
    }
    res = await GET(req("/api/v1/expedicao-bff/relatorios/resumo?company_uuid=" + COMPANY));
    expect(res.status).toBe(400);
    res = await GET(req("/api/v1/expedicao-bff/relatorios/resumo?foo=1"));
    expect(res.status).toBe(400);
    for (const qs of ["DE=2026-12-01&ate=2026-12-31", "de=2026-12-01&ATE=2026-12-31"]) {
      res = await GET(req(`/api/v1/expedicao-bff/relatorios/resumo?${qs}`));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "invalid_request" } });
    }
    expect(estado.chamadas).toHaveLength(0);
  });

  it("flag de relatórios off → 404 modulo_desativado preservado; período inválido/longo → 422 da zona", async () => {
    const { GET } = await importar("relatorios/tentativas-entrega");
    estado.erroZona = {
      status: 404,
      corpo: { error: "Módulo de relatórios desativado para a organização.", codigo: "modulo_desativado" },
    };
    let res = await GET(req("/api/v1/expedicao-bff/relatorios/tentativas-entrega"));
    expect(res.status).toBe(404);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({
      error: "Módulo de relatórios desativado para a organização.",
      codigo: "modulo_desativado",
    });

    // A zona devolve `erros: { periodo: 365 }` (inteiro); o serviço
    // (`validarErroZona`, coberto em expedicao-p4-2-09-servico.test.ts)
    // normaliza o escalar para texto antes de a rota repassar o 422.
    estado.erroZona = {
      status: 422,
      corpo: {
        error: "O período máximo é de 92 dias.",
        codigo: "periodo_muito_longo",
        erros: { periodo: "365" },
      },
    };
    res = await GET(req("/api/v1/expedicao-bff/relatorios/tentativas-entrega?de=2026-01-01&ate=2026-12-31"));
    expect(res.status).toBe(422);
    assertHeadersP4209(res);
    expect(await res.json()).toEqual({
      error: "O período máximo é de 92 dias.",
      codigo: "periodo_muito_longo",
      erros: { periodo: "365" },
    });
  });
});
