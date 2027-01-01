/* eslint-disable @typescript-eslint/no-explicit-any -- transporte/conexão mockados (teste) */
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P4.2-08 — serviço do console (`p4-2-08-rastreio.ts`) e fronteira pública
 * com a zona (`p4-2-08-publico.ts`): allowlist fechada de caminhos, credencial
 * da org só no servidor, envelope revalidado, 4xx de negócio preservado e
 * 503 fail-closed; HMAC `X-Expedicao-P4208` (canonical §2, corpo exato
 * assinado, nonce/timestamp), `ip_hmac` (nunca IP cru), allowlist §4.2 e
 * estado da flag para a trava do fallback legado. Nenhuma rede real.
 */

const estado = vi.hoisted(() => ({
  conexao: {
    organizationId: "org-1",
    companyUuid: "company-1",
    origemUrl: "https://zona.example.invalid" as string | null,
    credencial: "org-api-key-sintetica" as string | null,
  },
  erroConexao: false as boolean,
  leituraFlag:
    null as
      | null
      | { tipo: "sem_conexao" }
      | { tipo: "indisponivel" }
      | { tipo: "lanca" },
  chamadas: [] as Array<{
    method: string;
    caminho: string;
    headers: Record<string, string>;
    body?: Buffer;
  }>,
  resposta: {
    status: 200,
    json: { data: {} } as unknown,
    headers: {} as Record<string, string>,
    bytes: undefined as Buffer | undefined,
  },
}));

vi.mock("@/lib/expedicao-bff/cliente-zona", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    carregarConexaoOrg: async () => {
      if (estado.erroConexao) throw new Error("sem conexao");
      return estado.conexao;
    },
    carregarConexaoOrgParaFlag: async () => {
      if (estado.leituraFlag?.tipo === "lanca") throw new Error("erro inesperado");
      if (estado.leituraFlag) return estado.leituraFlag;
      return { tipo: "conexao", conexao: estado.conexao };
    },
  };
});

import { P4208ErroZonaError, P4208IndisponivelError, P4208MuitasRequisicoesError } from "@/lib/expedicao-bff/p4-2-08-erros";
import {
  canonicalInternoP4208,
  consultarZonaPublicoP4208,
  estadoFlagRastreioP4208,
  gerarHeaderInternoP4208,
  ipHmacP4208,
  normalizarIpP4208,
  P4208_CAMINHO_CONSULTAR,
  P4208_HEADER_INTERNO,
  tokenPublicoP4208Valido,
  validarPayloadPublicoP4208,
  verificarPinZonaPublicoP4208,
} from "@/lib/expedicao-bff/p4-2-08-publico";
import {
  chamarZonaP4208,
  criarLinkRastreioP4208,
  listarAuditoriaRastreioP4208,
  listarLinksRastreioP4208,
  listarLiveP4208,
  listarPosicoesP4208,
  revogarLinkRastreioP4208,
} from "@/lib/expedicao-bff/p4-2-08-rastreio";

const SESSAO = { organizationId: "org-1", companyUuid: "company-1" };
const SEGREDO_BFF = "b".repeat(48);
const SEGREDO_IP = "i".repeat(48);
const IP_PUBLICO_TESTE = "93.184.216.34";
const resolverDns = async () => [IP_PUBLICO_TESTE];

function transporteFake() {
  return vi.fn(async (args: any) => {
    estado.chamadas.push({
      method: args.method,
      caminho: args.caminho,
      headers: args.headers,
      body: args.body,
    });
    const json = estado.resposta.json;
    return {
      status: estado.resposta.status,
      json,
      bytes:
        estado.resposta.bytes ??
        Buffer.from(json === null || json === undefined ? "" : JSON.stringify(json), "utf8"),
      headers: estado.resposta.headers,
    };
  });
}

beforeEach(() => {
  estado.leituraFlag = null;
  estado.conexao = {
    organizationId: "org-1",
    companyUuid: "company-1",
    origemUrl: "https://zona.example.invalid",
    credencial: "org-api-key-sintetica",
  };
  estado.erroConexao = false;
  estado.chamadas = [];
  estado.resposta = { status: 200, json: { data: {} }, headers: {}, bytes: undefined };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("P4.2-08 serviço do console — caminho fechado, credencial da org e envelope", () => {
  it("chama a zona com a credencial da org (Bearer) e os 6 caminhos do contrato, sem tenant", async () => {
    const transporte = transporteFake();
    const opts = { transporte, resolverDns };
    estado.resposta = { status: 200, json: { data: [{ ok: 1 }], meta: { limite: 50 } }, headers: {}, bytes: undefined };

    await listarLiveP4208(SESSAO, { status: "dispatched,started", limite: "50" }, opts);
    await listarPosicoesP4208(SESSAO, "PED-0001", { desde: "2026-12-31T12:00:00+00:00" }, opts);
    estado.resposta = { status: 201, json: { data: { id: "l1" }, meta: { versao: "p4208-v1" } }, headers: {}, bytes: undefined };
    await criarLinkRastreioP4208(SESSAO, "PED-0001", { validade_minutos: 60 }, opts);
    estado.resposta = { status: 200, json: { data: [] }, headers: {}, bytes: undefined };
    await listarLinksRastreioP4208(SESSAO, { status: "ativo" }, opts);
    estado.resposta = { status: 204, json: null, headers: {}, bytes: Buffer.alloc(0) };
    const revogado = await revogarLinkRastreioP4208(SESSAO, "0a000000-0000-4000-8000-0000000000aa", opts);
    estado.resposta = { status: 200, json: { data: [] }, headers: {}, bytes: undefined };
    await listarAuditoriaRastreioP4208(SESSAO, { limite: "10" }, opts);

    expect(revogado.status).toBe(204);
    expect(estado.chamadas.map((c) => `${c.method} ${c.caminho}`)).toEqual([
      "GET /v1/expedicao/rastreio/live?status=dispatched%2Cstarted&limite=50",
      "GET /v1/expedicao/rastreio/live/PED-0001/posicoes?desde=2026-12-31T12%3A00%3A00%2B00%3A00",
      "POST /v1/expedicao/rastreio/pedidos/PED-0001/links",
      "GET /v1/expedicao/rastreio/links?status=ativo",
      "DELETE /v1/expedicao/rastreio/links/0a000000-0000-4000-8000-0000000000aa",
      "GET /v1/expedicao/rastreio/auditoria?limite=10",
    ]);
    for (const c of estado.chamadas) {
      expect(c.headers.authorization).toBe("Bearer org-api-key-sintetica");
      const texto = c.body?.toString("utf8") ?? "";
      expect(texto).not.toContain("company-1");
      expect(texto).not.toContain("company_uuid");
      expect(c.caminho).not.toContain("company");
    }
    expect(JSON.parse(estado.chamadas[2]!.body!.toString("utf8"))).toEqual({ validade_minutos: 60 });
  });

  it("allowlist fechada: caminho fora do contrato ou query não permitida nunca chegam ao transporte", async () => {
    const transporte = transporteFake();
    const opts = { transporte, resolverDns };
    await expect(
      chamarZonaP4208(SESSAO, { method: "GET", caminho: "/v1/expedicao/settings" }, opts),
    ).rejects.toBeInstanceOf(P4208IndisponivelError);
    await expect(
      chamarZonaP4208(SESSAO, { method: "POST", caminho: "/int/v1/expedicao/rastreio/publico/consultar" }, opts),
    ).rejects.toBeInstanceOf(P4208IndisponivelError);
    await expect(listarLiveP4208(SESSAO, { company_uuid: "x" }, opts)).rejects.toBeInstanceOf(
      P4208IndisponivelError,
    );
    await expect(listarPosicoesP4208(SESSAO, "../settings", {}, opts)).rejects.toBeInstanceOf(
      P4208IndisponivelError,
    );
    await expect(revogarLinkRastreioP4208(SESSAO, "nao-e-uuid", opts)).rejects.toBeInstanceOf(
      P4208IndisponivelError,
    );
    expect(transporte).not.toHaveBeenCalled();
  });

  it("sem credencial/cifra inválida na conexão da org → 503 sem chamar o transporte", async () => {
    const transporte = transporteFake();
    estado.conexao.credencial = null;
    await expect(listarLiveP4208(SESSAO, {}, { transporte, resolverDns })).rejects.toBeInstanceOf(
      P4208IndisponivelError,
    );
    estado.erroConexao = true;
    await expect(listarLiveP4208(SESSAO, {}, { transporte, resolverDns })).rejects.toBeInstanceOf(
      P4208IndisponivelError,
    );
    expect(transporte).not.toHaveBeenCalled();
  });

  it("4xx de negócio da zona é preservado com erros escalares normalizados e 429 com Retry-After", async () => {
    const transporte = transporteFake();
    const opts = { transporte, resolverDns };
    estado.resposta = {
      status: 404,
      json: { error: "Módulo de rastreio desativado.", codigo: "modulo_desativado" },
      headers: {},
      bytes: undefined,
    };
    await expect(listarLiveP4208(SESSAO, {}, opts)).rejects.toMatchObject({
      name: "P4208ErroZonaError",
      status: 404,
      corpo: { error: "Módulo de rastreio desativado.", codigo: "modulo_desativado" },
    });

    estado.resposta = {
      status: 422,
      json: {
        error: "Payload inválido.",
        codigo: "payload_invalido",
        erros: { validade_minutos: 0, exigir_pin: true, detalhe: "texto" },
      },
      headers: {},
      bytes: undefined,
    };
    try {
      await criarLinkRastreioP4208(SESSAO, "PED-0001", {}, opts);
      throw new Error("deveria ter lançado");
    } catch (erro) {
      expect(erro).toBeInstanceOf(P4208ErroZonaError);
      expect((erro as P4208ErroZonaError).status).toBe(422);
      expect((erro as P4208ErroZonaError).corpo).toEqual({
        error: "Payload inválido.",
        codigo: "payload_invalido",
        erros: { validade_minutos: "0", exigir_pin: "true", detalhe: "texto" },
      });
    }

    estado.resposta = {
      status: 429,
      json: { error: "Muitas requisições.", codigo: "muitas_requisicoes" },
      headers: { "retry-after": "37" },
      bytes: undefined,
    };
    try {
      await listarLiveP4208(SESSAO, {}, opts);
      throw new Error("deveria ter lançado");
    } catch (erro) {
      expect(erro).toBeInstanceOf(P4208MuitasRequisicoesError);
      expect((erro as P4208MuitasRequisicoesError).retryAfterSec).toBe(37);
    }
  });

  it("401/403/500/3xx/envelope estranho/erro fora da lista viram 503 fail-closed sem detalhe", async () => {
    const transporte = transporteFake();
    const opts = { transporte, resolverDns };
    const casos: Array<{ status: number; json: unknown; headers?: Record<string, string> }> = [
      { status: 401, json: { error: "Não autorizado.", codigo: "nao_autorizado" } },
      { status: 403, json: { error: "Proibido.", codigo: "sem_permissao" } },
      { status: 302, json: { ok: true }, headers: { location: "https://evil.invalid" } },
      { status: 500, json: { error: "Erro.", codigo: "erro" } },
      { status: 503, json: { error: "Indisponível.", codigo: "indisponivel" } },
      { status: 404, json: { data: { vazou: true } } },
      { status: 422, json: { error: ["lista"], codigo: "payload_invalido" } },
      { status: 422, json: { error: "x", codigo: "payload_invalido", erros: { a: { b: 1 } } } },
      { status: 200, json: { data: {}, extra: true } },
      { status: 200, json: { data: {} }, headers: {} },
    ];
    for (let i = 0; i < casos.length; i += 1) {
      const c = casos[i]!;
      if (i === 9) {
        // 200 sem `data`
        estado.resposta = { status: 200, json: { meta: {} }, headers: {}, bytes: undefined };
      } else {
        estado.resposta = {
          status: c.status,
          json: c.json,
          headers: c.headers ?? {},
          bytes: undefined,
        };
      }
      if (i === 0 || i === 1 || i === 5) {
        // 401/403/404 com envelope fora da lista de negócio (404 ok mas corpo sem envelope) → 503
        if (i === 5) {
          await expect(listarLiveP4208(SESSAO, {}, opts)).rejects.toMatchObject({
            name: "P4208IndisponivelError",
          });
          continue;
        }
        // 401/403 são propositalmente fora de STATUS_ERRO_ZONA → 503
        await expect(listarLiveP4208(SESSAO, {}, opts)).rejects.toMatchObject({
          name: "P4208IndisponivelError",
        });
        continue;
      }
      await expect(listarLiveP4208(SESSAO, {}, opts)).rejects.toMatchObject({
        name: "P4208IndisponivelError",
      });
    }
  });

  it("falha de transporte ou origem inválida → 503", async () => {
    const opts = { transporte: vi.fn(async () => { throw new Error("timeout"); }), resolverDns };
    await expect(listarLiveP4208(SESSAO, {}, opts)).rejects.toBeInstanceOf(P4208IndisponivelError);
    estado.conexao.origemUrl = "http://insegura.invalid";
    await expect(listarLiveP4208(SESSAO, {}, { transporte: transporteFake(), resolverDns })).rejects.toBeInstanceOf(
      P4208IndisponivelError,
    );
  });
});

describe("P4.2-08 fronteira pública — HMAC X-Expedicao-P4208 e ip_hmac", () => {
  it("canonical §2 e header t=/n=/v1= com assinatura HMAC-SHA256 verificável", () => {
    const corpo = JSON.stringify({ numero: "PED-0001", token: "t".repeat(43) });
    const canonical = canonicalInternoP4208("POST", P4208_CAMINHO_CONSULTAR, corpo, 1767200000, "nonce-1234567890abcd");
    expect(canonical).toBe(
      `POST\n${P4208_CAMINHO_CONSULTAR}\n${createHash("sha256").update(corpo, "utf8").digest("hex")}\n1767200000\nnonce-1234567890abcd`,
    );
    const header = gerarHeaderInternoP4208(SEGREDO_BFF, "POST", P4208_CAMINHO_CONSULTAR, corpo, 1767200000, "nonce-1234567890abcd");
    const v1 = createHmac("sha256", SEGREDO_BFF).update(canonical, "utf8").digest("hex");
    expect(header).toBe(`t=1767200000,n=nonce-1234567890abcd,v1=${v1}`);
    expect(header).toMatch(/^t=\d{1,12},n=[A-Za-z0-9_-]{16,128},v1=[0-9a-f]{64}$/);
  });

  it("normaliza IP e calcula ip_hmac com segredo dedicado; nunca envia o IP cru", () => {
    expect(normalizarIpP4208("203.0.113.9")).toBe("203.0.113.9");
    expect(normalizarIpP4208(" 203.0.113.9 ")).toBe("203.0.113.9");
    expect(normalizarIpP4208("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(normalizarIpP4208("2001:DB8::1")).toBe("2001:db8::1");
    expect(normalizarIpP4208("lixo")).toBeNull();
    expect(normalizarIpP4208("203.0.113.9:443")).toBeNull();
    expect(normalizarIpP4208(null)).toBeNull();

    vi.stubEnv("EXPEDICAO_P4208_IP_HMAC_SECRET", SEGREDO_IP);
    vi.stubEnv("EXPEDICAO_P4208_IP_KEY_ID", "k2027");
    const headers = new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" });
    const ip = ipHmacP4208(headers);
    expect(ip).toEqual({
      tipo: "ok",
      ip_hmac: createHmac("sha256", SEGREDO_IP).update("203.0.113.9", "utf8").digest("hex"),
      ip_key_id: "k2027",
    });
    // IP presente sem segredo dedicado → sem_segredo (503 fail-closed, C-04);
    // sem IP válido → sem_ip (campo omitido; nunca IP cru)
    vi.stubEnv("EXPEDICAO_P4208_IP_HMAC_SECRET", "");
    expect(ipHmacP4208(headers)).toEqual({ tipo: "sem_segredo" });
    expect(ipHmacP4208(new Headers())).toEqual({ tipo: "sem_ip" });
    expect(ipHmacP4208(new Headers({ "x-forwarded-for": "lixo" }))).toEqual({ tipo: "sem_ip" });
  });

  it("secret ausente → nao_configurada (sem chamada); com secret envia corpo assinado exato e ip_hmac", async () => {
    vi.stubEnv("EXPEDICAO_P4208_BFF_SECRET", "");
    const transporte = transporteFake();
    const semSegredo = await consultarZonaPublicoP4208(
      { numero: "PED-0001", token: "t".repeat(43) },
      { transporte, resolverDns },
    );
    expect(semSegredo).toEqual({ tipo: "nao_configurada" });
    expect(transporte).not.toHaveBeenCalled();

    vi.stubEnv("EXPEDICAO_P4208_BFF_SECRET", SEGREDO_BFF);
    vi.stubEnv("EXPEDICAO_P4208_IP_HMAC_SECRET", SEGREDO_IP);
    vi.stubEnv("EXPEDICAO_ZONA_ORIGEM_PADRAO", "https://zona.example.invalid");
    estado.resposta = { status: 404, json: { error: "Rastreamento não encontrado.", codigo: "nao_encontrado" }, headers: {}, bytes: undefined };
    const headers = new Headers({ "x-forwarded-for": "203.0.113.9" });
    const r = await consultarZonaPublicoP4208(
      { numero: "PED-0001", token: "t".repeat(43), headers },
      { transporte, resolverDns, agoraSegundos: 1767200000, nonce: "nonce-abcdefghijkl" },
    );
    expect(r).toEqual({ tipo: "nao_encontrado" });
    expect(transporte).toHaveBeenCalledTimes(1);
    const chamada = estado.chamadas[0]!;
    expect(chamada.caminho).toBe(P4208_CAMINHO_CONSULTAR);
    expect(chamada.method).toBe("POST");
    const corpo = chamada.body!.toString("utf8");
    expect(corpo).not.toContain("203.0.113.9");
    const json = JSON.parse(corpo);
    expect(json).toEqual({
      numero: "PED-0001",
      token: "t".repeat(43),
      ip_hmac: createHmac("sha256", SEGREDO_IP).update("203.0.113.9", "utf8").digest("hex"),
    });
    const header = chamada.headers[P4208_HEADER_INTERNO]!;
    const v1 = createHmac("sha256", SEGREDO_BFF)
      .update(canonicalInternoP4208("POST", P4208_CAMINHO_CONSULTAR, corpo, 1767200000, "nonce-abcdefghijkl"), "utf8")
      .digest("hex");
    expect(header).toBe(`t=1767200000,n=nonce-abcdefghijkl,v1=${v1}`);
    // o corpo assinado é exatamente o enviado no fio
    expect(createHash("sha256").update(chamada.body!).digest("hex")).toBe(
      createHash("sha256").update(corpo, "utf8").digest("hex"),
    );
  });

  it("IP presente sem EXPEDICAO_P4208_IP_HMAC_SECRET → indisponivel sem chamar o transporte (C-04)", async () => {
    vi.stubEnv("EXPEDICAO_P4208_BFF_SECRET", SEGREDO_BFF);
    vi.stubEnv("EXPEDICAO_P4208_IP_HMAC_SECRET", "");
    vi.stubEnv("EXPEDICAO_ZONA_ORIGEM_PADRAO", "https://zona.example.invalid");
    const transporte = transporteFake();
    const headers = new Headers({ "x-forwarded-for": "203.0.113.9" });
    expect(
      await consultarZonaPublicoP4208({ numero: "PED-0001", token: "t".repeat(43), headers }, { transporte, resolverDns }),
    ).toEqual({ tipo: "indisponivel" });
    expect(
      await verificarPinZonaPublicoP4208(
        { numero: "PED-0001", token: "t".repeat(43), pin: "123456", headers },
        { transporte, resolverDns },
      ),
    ).toEqual({ tipo: "indisponivel" });
    expect(transporte).not.toHaveBeenCalled();
  });

  it("200 com payload fora da allowlist → indisponivel; 429 propaga Retry-After; 503/401/3xx → indisponivel", async () => {
    vi.stubEnv("EXPEDICAO_P4208_BFF_SECRET", SEGREDO_BFF);
    vi.stubEnv("EXPEDICAO_P4208_IP_HMAC_SECRET", "");
    vi.stubEnv("EXPEDICAO_ZONA_ORIGEM_PADRAO", "https://zona.example.invalid");
    const transporte = transporteFake();
    const opts = { transporte, resolverDns };

    estado.resposta = {
      status: 200,
      json: { data: { numero: "PED-0001", status: "em_rota", atualizado_em: null, eventos: [], gps: { lat: 1 } } },
      headers: {},
      bytes: undefined,
    };
    expect(await consultarZonaPublicoP4208({ numero: "PED-0001", token: "t".repeat(43) }, opts)).toEqual({
      tipo: "indisponivel",
    });

    estado.resposta = {
      status: 429,
      json: { error: "Muitas requisições.", codigo: "muitas_requisicoes" },
      headers: { "retry-after": "42" },
      bytes: undefined,
    };
    expect(await consultarZonaPublicoP4208({ numero: "PED-0001", token: "t".repeat(43) }, opts)).toEqual({
      tipo: "muitas_requisicoes",
      retryAfterSec: 42,
    });
    estado.resposta.headers = {};
    expect(await consultarZonaPublicoP4208({ numero: "PED-0001", token: "t".repeat(43) }, opts)).toEqual({
      tipo: "muitas_requisicoes",
      retryAfterSec: 1,
    });

    for (const [status, json] of [
      [503, { error: "Rastreamento indisponível.", codigo: "indisponivel" }],
      [401, { error: "Não autorizado.", codigo: "nao_autorizado" }],
      [403, { error: "x", codigo: "nao_encontrado" }],
      [302, { data: {} }],
      [400, { error: "Bad Request.", codigo: "json_invalido" }],
      [422, { error: "Payload inválido.", codigo: "payload_invalido" }],
    ] as Array<[number, unknown]>) {
      estado.resposta = { status, json, headers: {}, bytes: undefined };
      expect(await consultarZonaPublicoP4208({ numero: "PED-0001", token: "t".repeat(43) }, opts)).toEqual({
        tipo: "indisponivel",
      });
    }
  });

  it("verificar-pin assina o corpo estrito, devolve comprovante/expira_em e propaga 404/429/503", async () => {
    vi.stubEnv("EXPEDICAO_P4208_BFF_SECRET", SEGREDO_BFF);
    vi.stubEnv("EXPEDICAO_P4208_IP_HMAC_SECRET", "");
    vi.stubEnv("EXPEDICAO_ZONA_ORIGEM_PADRAO", "https://zona.example.invalid");
    const transporte = transporteFake();
    const opts = { transporte, resolverDns };

    estado.resposta = {
      status: 200,
      json: { data: { comprovante_pin: "c".repeat(43), expira_em: "2027-01-01T03:00:00+00:00" } },
      headers: {},
      bytes: undefined,
    };
    const ok = await verificarPinZonaPublicoP4208(
      { numero: "PED-0001", token: "t".repeat(43), pin: "123456" },
      opts,
    );
    expect(ok).toEqual({ tipo: "ok", comprovantePin: "c".repeat(43), expiraEm: "2027-01-01T03:00:00+00:00" });
    expect(JSON.parse(estado.chamadas[0]!.body!.toString("utf8"))).toEqual({
      numero: "PED-0001",
      token: "t".repeat(43),
      pin: "123456",
    });
    expect(estado.chamadas[0]!.caminho).toBe("/int/v1/expedicao/rastreio/publico/verificar-pin");

    estado.resposta = { status: 404, json: { error: "Rastreamento não encontrado.", codigo: "nao_encontrado" }, headers: {}, bytes: undefined };
    expect(await verificarPinZonaPublicoP4208({ numero: "PED-0001", token: "t".repeat(43), pin: "000000" }, opts)).toEqual({
      tipo: "nao_encontrado",
    });

    estado.resposta = { status: 429, json: { error: "Muitas requisições.", codigo: "muitas_requisicoes" }, headers: { "retry-after": "900" }, bytes: undefined };
    expect(await verificarPinZonaPublicoP4208({ numero: "PED-0001", token: "t".repeat(43), pin: "123456" }, opts)).toEqual({
      tipo: "muitas_requisicoes",
      retryAfterSec: 900,
    });

    estado.resposta = { status: 200, json: { data: { comprovante_pin: "", expira_em: "x" } }, headers: {}, bytes: undefined };
    expect(await verificarPinZonaPublicoP4208({ numero: "PED-0001", token: "t".repeat(43), pin: "123456" }, opts)).toEqual({
      tipo: "indisponivel",
    });
  });
});

describe("P4.2-08 allowlist pública §4.2 (validarPayloadPublicoP4208)", () => {
  const valido = {
    numero: "PED-0001",
    status: "em_rota",
    status_rotulo: "Em rota",
    atualizado_em: "2026-12-31T12:00:00+00:00",
    em_rota: true,
    expira_em: "2027-01-01T12:00:00+00:00",
    janela: { inicio: "2026-12-31T09:00:00+00:00", fim: "2026-12-31T15:00:00+00:00" },
    instrucoes: [{ codigo: "entrega_em_rota", texto: "Seu pedido está em rota de entrega." }],
    eventos: [{ descricao: "Pedido criado", criado_em: "2026-12-31T09:00:00+00:00" }],
    provas: [] as unknown[],
    marca: { nome: "Transportadora A", logo_url: null, cor_primaria: "#112233", rodape_legal: "Expedição Nexus" },
  };

  it("aceita o payload real da zona e preserva só a allowlist", () => {
    const ok = validarPayloadPublicoP4208(valido, "PED-0001");
    expect(ok).not.toBeNull();
    expect(ok).toMatchObject({ numero: "PED-0001", status: "em_rota", em_rota: true });
    expect(ok!.eventos).toEqual(valido.eventos);
  });

  it("recusa chave fora da allowlist (PII/GPS/ids/notas), status desconhecido, número divergente e tipos errados", () => {
    const casos: unknown[] = [
      { ...valido, gps: { lat: -23.5 } },
      { ...valido, company_uuid: "c" },
      { ...valido, order_uuid: "o" },
      { ...valido, nome_destinatario: "Fulano" },
      { ...valido, status: "despachado" },
      { ...valido, numero: "PED-0002" },
      { ...valido, eventos: [{ descricao: "ok", criado_em: null, latitude: 1 }] },
      { ...valido, eventos: "x" },
      { ...valido, marca: { ...valido.marca, extra: 1 } },
      { ...valido, marca: { ...valido.marca, nome: "" } },
      { ...valido, instrucoes: [{ codigo: "x", texto: "y", html: "<b>" }] },
      { ...valido, provas: [{ tipo: "foto_entrega", criado_em: "x", url_assinada: "https://x", expira_em: "y", nome: "z" }] },
      null,
      [],
    ];
    for (const c of casos) {
      expect(validarPayloadPublicoP4208(c, "PED-0001"), JSON.stringify(c)?.slice(0, 60)).toBeNull();
    }
  });
});

describe("P4.2-08 trava de flag (estadoFlagRastreioP4208) para o fallback legado", () => {
  it("sem conexão ativa → desligado (legado permitido); flag false → desligado; flag true → ligado", async () => {
    estado.leituraFlag = { tipo: "sem_conexao" };
    expect(await estadoFlagRastreioP4208("org-1")).toBe("desligado");
    estado.leituraFlag = null;

    const transporte = transporteFake();
    estado.resposta = {
      status: 200,
      json: {
        data: [
          { flag: "p4_2_08_rastreio", rotulo: "P4.2-08", habilitada: false, padrao: false },
          { flag: "p4_2_09_relatorios_settings", habilitada: false, padrao: false },
        ],
        meta: { versao: "p4209-v1" },
      },
      headers: {},
      bytes: undefined,
    };
    expect(await estadoFlagRastreioP4208("org-1", { transporte, resolverDns })).toBe("desligado");
    expect(estado.chamadas[0]!.headers.authorization).toBe("Bearer org-api-key-sintetica");
    expect(estado.chamadas[0]!.caminho).toContain("/v1/expedicao/flags");

    estado.resposta = {
      status: 200,
      json: { data: [{ flag: "p4_2_08_rastreio", habilitada: true }] },
      headers: {},
      bytes: undefined,
    };
    expect(await estadoFlagRastreioP4208("org-1", { transporte, resolverDns })).toBe("ligado");
  });

  it("credencial ausente, erro, 503 ou envelope inesperado → indisponivel (fail-closed, sem legado)", async () => {
    const transporte = transporteFake();
    estado.conexao.credencial = null;
    expect(await estadoFlagRastreioP4208("org-1", { transporte, resolverDns })).toBe("indisponivel");
    estado.conexao.credencial = "org-api-key-sintetica";

    for (const [status, json] of [
      [503, { error: "Indisponível.", codigo: "indisponivel" }],
      [401, { error: "Não autorizado.", codigo: "nao_autorizado" }],
      [200, { data: [{ flag: "outra", habilitada: false }] }],
      [200, { data: "x" }],
      [200, null],
    ] as Array<[number, unknown]>) {
      estado.resposta = { status, json, headers: {}, bytes: undefined };
      expect(await estadoFlagRastreioP4208("org-1", { transporte, resolverDns })).toBe("indisponivel");
    }
  });

  it("B-02: erro de leitura DB/decifra (indisponivel) ou exceção inesperada → indisponivel (nunca desligado/legado)", async () => {
    estado.leituraFlag = { tipo: "indisponivel" };
    expect(await estadoFlagRastreioP4208("org-1")).toBe("indisponivel");
    estado.leituraFlag = { tipo: "lanca" };
    expect(await estadoFlagRastreioP4208("org-1")).toBe("indisponivel");
    estado.leituraFlag = null;
  });

  it("B-02/token: token do link P4.2-08 exige charset da zona; legado fora do charset não é token de zona", async () => {
    expect(tokenPublicoP4208Valido("tok_".padEnd(43, "a"))).toBe(true);
    for (const legado of ["tok+com/mais=", "a".repeat(201), "com espaço"]) {
      expect(tokenPublicoP4208Valido(legado), legado).toBe(false);
    }
  });
});
