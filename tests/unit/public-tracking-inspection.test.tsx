// @vitest-environment node
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.test",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    INTERNAL_SECRET: "s".repeat(32),
    ORCAMENTO_CODE_PEPPER: "p".repeat(44),
  },
}));

vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: async () => ({ nome: "Marca Teste" }),
}));

vi.mock("@/lib/legal/controlador", () => ({
  controladorDaInstalacao: () => ({
    name: null,
    cnpj: null,
    privacy_url: "/legal/privacy",
    privacy_policy_url: "/legal/privacy",
    terms_url: "/legal/terms",
    dpo_email: null,
    contact_channel: null,
  }),
}));

const consultarTrackingPublico = vi.fn();
const consultarInspecaoPublica = vi.fn();
const limitarPublicoGetMock = vi.fn();
const consumirLimitePublicoMock = vi.fn();

vi.mock("@/lib/expedicao-bff/publico", () => ({
  consultarTrackingPublico: (...args: unknown[]) => consultarTrackingPublico(...args),
  consultarInspecaoPublica: (...args: unknown[]) => consultarInspecaoPublica(...args),
  consumirLimitePublico: (...args: unknown[]) => consumirLimitePublicoMock(...args),
}));

vi.mock("@/lib/http/limite-publico-expedicao", () => ({
  limitarPublicoGet: (...args: unknown[]) => limitarPublicoGetMock(...args),
}));

import { GET as GET_INSPECTION } from "@/app/public/inspection/[token]/route";
import PublicoNaoEncontrado from "@/app/public/not-found";
import { GET as GET_TRACKING } from "@/app/public/tracking/[numero]/route";
import { isPublicPath } from "@/lib/auth/public-paths";
import { proxy } from "@/proxy";

const FONTE_URL = "https://exemplo.invalid/nexus-expedicao/tree/abc1234";
const TOKEN = ["tok", "sintetico", "publico", "1234567890"].join("-");
const TOKEN_ERRADO = ["tok", "errado", "sintetico"].join("-");
const TOKEN_ESPECIAL = ["tok", "especial", "+ /="].join("-");

const TRACKING = {
  numero: "SYNTH-TRK-A-0001",
  status: "em_rota",
  atualizado_em: "2026-12-27T12:00:00Z",
  eventos: [
    {
      descricao: "Carga saiu do centro de distribuição",
      criado_em: "2026-12-27T11:30:00Z",
    },
  ],
};

function pedirTracking(numero: string, token: string | null): Request {
  const base = `https://crm.exemplo.com/public/tracking/${encodeURIComponent(numero)}`;
  return new Request(token === null ? base : `${base}?token=${encodeURIComponent(token)}`, {
    headers: { accept: "text/html" },
  });
}

function pedirInspecao(token: string, org?: string | null): Request {
  const base = `https://crm.exemplo.com/public/inspection/${encodeURIComponent(token)}`;
  return new Request(org ? `${base}?org=${encodeURIComponent(org)}` : base, {
    headers: { accept: "text/html" },
  });
}

async function chamarTracking(numero: string, token: string | null): Promise<Response> {
  return GET_TRACKING(pedirTracking(numero, token), { params: Promise.resolve({ numero }) });
}

async function chamarInspecao(
  token: string,
  org?: string | null,
  tokenDoContexto: string = token,
): Promise<Response> {
  return GET_INSPECTION(pedirInspecao(token, org), {
    params: Promise.resolve({ token: tokenDoContexto }),
  });
}

function conferirCabecalhosPublicos(res: Response): void {
  expect(res.headers.get("content-type")).toContain("text/html");
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  // G2 ADV-PUB-01/02/03/05/07: nunca ecoar o caminho (número/token) no header.
  expect(res.headers.get("x-pathname")).toBeNull();
}

function conferirSemFlightPayload(body: string): void {
  // Route handler estático: nada de payload RSC/flight do App Router.
  expect(body).not.toContain("__next_f");
  expect(body).not.toContain("self.__next");
  expect(body).not.toMatch(/<script/i);
}

beforeEach(() => {
  consultarTrackingPublico.mockReset();
  consultarInspecaoPublica.mockReset();
  limitarPublicoGetMock.mockReset();
  limitarPublicoGetMock.mockResolvedValue(null);
  consumirLimitePublicoMock.mockReset();
  consumirLimitePublicoMock.mockResolvedValue({ permitido: true, retryAfterSec: 0 });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /public/tracking/:numero — corpo HTML sem token e 404 uniforme", () => {
  it("200 renderiza o escopo mínimo e o rodapé legal com C-06, sem token no HTML/RSC", async () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", FONTE_URL);
    vi.stubEnv("EXPEDICAO_VERSAO", "5.6.0");
    vi.stubEnv("EXPEDICAO_COMMIT", "abc1234");
    vi.stubEnv("EXPEDICAO_DATA_BUILD", "2026-12-27T03:00:00Z");
    consultarTrackingPublico.mockResolvedValue(TRACKING);

    const res = await chamarTracking(TRACKING.numero, TOKEN);
    const body = await res.text();

    expect(res.status).toBe(200);
    conferirCabecalhosPublicos(res);
    conferirSemFlightPayload(body);
    expect(consultarTrackingPublico).toHaveBeenCalledWith({
      numero: TRACKING.numero,
      token: TOKEN,
      comprovantePin: null,
      headers: expect.any(Headers),
    });
    expect(body).toContain("Carga SYNTH-TRK-A-0001");
    expect(body).toContain("em_rota");
    expect(body).toContain("Carga saiu do centro de distribuição");
    expect(body).toMatch(
      /<a[^>]+href="https:\/\/exemplo\.invalid\/nexus-expedicao\/tree\/abc1234"[^>]*>Código-fonte \(AGPL\)<\/a>/,
    );
    expect(body).toContain('target="_blank"');
    expect(body).toContain('rel="noopener noreferrer"');
    expect(body).toMatch(/<a[^>]+href="\/ajuda\/sobre"[^>]*>Sobre e licenças<\/a>/);
    expect(body).toMatch(/<a[^>]+href="\/legal\/privacy"[^>]*>Política de Privacidade<\/a>/);
    expect(body).toMatch(/<a[^>]+href="\/legal\/terms"[^>]*>Termos de Uso<\/a>/);
    expect(body).toMatch(/Controlador \/ operador:<\/strong> Não configurado/);
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain(encodeURIComponent(TOKEN));
    expect(body).not.toContain("token=");
    expect(body).not.toMatch(/gps_lat|gps_lng|Fleetbase|fleetbase\.io|Fleet-Ops/);
    expect(body).not.toMatch(/<button|<input|<select|<textarea/i);
  });

  it("token com caracteres especiais não aparece cru nem codificado no corpo", async () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", "");
    vi.stubEnv("EXPEDICAO_VERSAO", "");
    consultarTrackingPublico.mockResolvedValue(TRACKING);

    const res = await chamarTracking(TRACKING.numero, TOKEN_ESPECIAL);
    const body = await res.text();

    expect(res.status).toBe(200);
    conferirSemFlightPayload(body);
    expect(consultarTrackingPublico).toHaveBeenCalledWith({
      numero: TRACKING.numero,
      token: TOKEN_ESPECIAL,
      comprovantePin: null,
      headers: expect.any(Headers),
    });
    expect(body).not.toContain(TOKEN_ESPECIAL);
    expect(body).not.toContain(encodeURIComponent(TOKEN_ESPECIAL));
    expect(body).toContain("Código-fonte (AGPL): Não configurado");
    expect(body).not.toMatch(/<a[^>]+href="https?:/);
    expect(body).toContain("Sobre e licenças");
  });

  it("tracking sem eventos mostra o vazio honesto", async () => {
    consultarTrackingPublico.mockResolvedValue({
      ...TRACKING,
      atualizado_em: null,
      eventos: [],
    });

    const res = await chamarTracking(TRACKING.numero, TOKEN);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain("Nenhum evento registrado ainda.");
    expect(body).toContain("Não informado");
    expect(body).not.toContain(TOKEN);
  });

  it("token errado, número inexistente e token ausente dão o MESMO 404 sem token/número no corpo", async () => {
    consultarTrackingPublico.mockResolvedValue(null);

    const errado = await chamarTracking(TRACKING.numero, TOKEN_ERRADO);
    const inexistente = await chamarTracking("SYNTH-TRK-Z-9999", TOKEN_ERRADO);
    const ausente = await chamarTracking(TRACKING.numero, null);

    const corpoErrado = await errado.text();
    const corpoInexistente = await inexistente.text();
    const corpoAusente = await ausente.text();

    for (const res of [errado, inexistente, ausente]) {
      expect(res.status).toBe(404);
      conferirCabecalhosPublicos(res);
    }
    expect(corpoErrado).toBe(corpoInexistente);
    expect(corpoErrado).toBe(corpoAusente);
    conferirSemFlightPayload(corpoErrado);
    expect(corpoErrado).toContain("Não encontrado");
    expect(corpoErrado).not.toContain(TOKEN_ERRADO);
    expect(corpoErrado).not.toContain(encodeURIComponent(TOKEN_ERRADO));
    expect(corpoErrado).not.toContain("SYNTH-TRK");
    expect(corpoErrado).not.toContain("token=");
    expect(consultarTrackingPublico).toHaveBeenLastCalledWith({
      numero: TRACKING.numero,
      token: null,
      comprovantePin: null,
      headers: expect.any(Headers),
    });
  });

  it("falha do helper cai no mesmo 404 uniforme, sem vazar token", async () => {
    consultarTrackingPublico.mockResolvedValue(null);
    const uniforme = await (await chamarTracking(TRACKING.numero, TOKEN_ERRADO)).text();

    consultarTrackingPublico.mockRejectedValue(new Error("banco indisponível"));
    const res = await chamarTracking(TRACKING.numero, TOKEN);
    const body = await res.text();

    expect(res.status).toBe(404);
    expect(body).toBe(uniforme);
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain(TOKEN_ERRADO);
    conferirSemFlightPayload(body);
  });
});

describe("GET /public/inspection/:token — corpo HTML sem token e 404 uniforme", () => {
  it("200 renderiza o formulário sem URL de storage privado e sem token no HTML/RSC", async () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", FONTE_URL);
    vi.stubEnv("EXPEDICAO_VERSAO", "5.6.0");
    vi.stubEnv("EXPEDICAO_COMMIT", "abc1234");
    vi.stubEnv("EXPEDICAO_DATA_BUILD", "2026-12-27T03:00:00Z");
    consultarInspecaoPublica.mockResolvedValue({
      formulario: { titulo: "Checklist de entrega", descricao: "Confira os itens recebidos." },
      pode_responder: false,
    });

    const res = await chamarInspecao(TOKEN);
    const body = await res.text();

    expect(res.status).toBe(200);
    conferirCabecalhosPublicos(res);
    conferirSemFlightPayload(body);
    expect(consultarInspecaoPublica).toHaveBeenCalledWith({ token: TOKEN, org: null });
    expect(body).toContain("Checklist de entrega");
    expect(body).toContain("Confira os itens recebidos.");
    expect(body).toContain("não está mais aceitando respostas");
    expect(body).toContain("Sobre e licenças");
    expect(body).toMatch(/Política de Privacidade/);
    expect(body).toMatch(/Termos de Uso/);
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain(encodeURIComponent(TOKEN));
    expect(body).not.toContain("inspection/");
    expect(body).not.toMatch(
      /\/storage\/v1\/object\/public\/|expedicao-provas\/|signedUrl|Fleetbase|fleetbase\.io|Fleet-Ops/,
    );
    expect(body).not.toMatch(/<button|<input|<select|<textarea/i);
  });

  it("token com caracteres especiais não aparece cru nem codificado no corpo da inspeção", async () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", "");
    vi.stubEnv("EXPEDICAO_VERSAO", "");
    consultarInspecaoPublica.mockResolvedValue({
      formulario: { titulo: "Checklist", descricao: "Descrição" },
      pode_responder: true,
    });

    const res = await chamarInspecao(TOKEN_ESPECIAL);
    const body = await res.text();

    expect(res.status).toBe(200);
    conferirSemFlightPayload(body);
    expect(consultarInspecaoPublica).toHaveBeenCalledWith({
      token: TOKEN_ESPECIAL,
      org: null,
    });
    expect(body).not.toContain(TOKEN_ESPECIAL);
    expect(body).not.toContain(encodeURIComponent(TOKEN_ESPECIAL));
    expect(body).toContain("aberto para resposta");
    expect(body).toContain("Código-fonte (AGPL): Não configurado");
  });

  it("repassa ?org= ao helper e devolve 404 uniforme sem token/org no corpo", async () => {
    consultarInspecaoPublica.mockResolvedValue(null);

    const orgA = "org-sintetica-a";
    const tokenB = ["tok", "inspection", "b", "9876543210"].join("-");
    const outroToken = ["tok", "inspection", "inexistente"].join("-");
    const fraco = "1";

    const contextoErrado = await chamarInspecao(TOKEN, orgA, TOKEN);
    const inexistente = await chamarInspecao(outroToken, orgA);
    const fracoRes = await chamarInspecao(fraco);

    const corpoContexto = await contextoErrado.text();
    const corpoInexistente = await inexistente.text();
    const corpoFraco = await fracoRes.text();

    for (const res of [contextoErrado, inexistente, fracoRes]) {
      expect(res.status).toBe(404);
      conferirCabecalhosPublicos(res);
    }
    expect(corpoContexto).toBe(corpoInexistente);
    expect(corpoContexto).toBe(corpoFraco);
    conferirSemFlightPayload(corpoContexto);
    expect(corpoContexto).toContain("Não encontrado");
    expect(corpoContexto).not.toContain(TOKEN);
    expect(corpoContexto).not.toContain(encodeURIComponent(TOKEN));
    expect(corpoContexto).not.toContain(outroToken);
    expect(corpoContexto).not.toContain(tokenB);
    expect(corpoContexto).not.toContain("inspection/");
    expect(corpoContexto).not.toContain("org-sintetica-a");
    expect(corpoContexto).not.toContain("org=");
    expect(consultarInspecaoPublica).toHaveBeenCalledWith({ token: TOKEN, org: orgA });
  });

  it("falha do helper cai no mesmo 404 uniforme, sem vazar token", async () => {
    consultarInspecaoPublica.mockResolvedValue(null);
    const uniforme = await (await chamarInspecao(TOKEN_ERRADO)).text();

    consultarInspecaoPublica.mockRejectedValue(new Error("banco indisponível"));
    const res = await chamarInspecao(TOKEN);
    const body = await res.text();

    expect(res.status).toBe(404);
    expect(body).toBe(uniforme);
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain(TOKEN_ERRADO);
    conferirSemFlightPayload(body);
  });

  it("404 público é neutro e idêntico entre credenciais", () => {
    const html = renderToStaticMarkup(<PublicoNaoEncontrado />);
    expect(html).toContain("Não encontrado");
    expect(html).not.toMatch(/SYNTH-TRK-|token|org-sintetica|Fleetbase/i);
  });
});

describe("allowlist e cabeçalhos públicos", () => {
  it("allowlist é exata para tracking e inspeção", () => {
    expect(isPublicPath("/public/tracking/SYNTH-TRK-A-0001")).toBe(true);
    expect(isPublicPath("/public/tracking/SYNTH-TRK-A-0001/verify")).toBe(true);
    expect(isPublicPath("/public/inspection/token-forte-123")).toBe(true);
    expect(isPublicPath("/public/inspection/token-forte-123/resposta")).toBe(true);

    expect(isPublicPath("/public/tracking")).toBe(false);
    expect(isPublicPath("/public/tracking/")).toBe(false);
    expect(isPublicPath("/public/tracking/a/extra")).toBe(false);
    expect(isPublicPath("/public/inspection/a/extra")).toBe(false);
    expect(isPublicPath("/public/inspection/a/resposta/extra")).toBe(false);
    expect(isPublicPath("/public/trackingantigo/a")).toBe(false);
    expect(isPublicPath("/publico/tracking/a")).toBe(false);
  });

  it("proxy envia Cache-Control no-store e Referrer-Policy nas rotas públicas", async () => {
    const req = new NextRequest(
      `https://crm.exemplo.com/public/tracking/SYNTH-TRK-A-0001?token=${TOKEN}`,
    );
    const res = await proxy(req);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("proxy envia os mesmos cabeçalhos para inspeção", async () => {
    const req = new NextRequest(
      "https://crm.exemplo.com/public/inspection/token-forte-123",
    );
    const res = await proxy(req);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("proxy aplica rate limit no GET de tracking: 429 com Retry-After e headers no-store/no-referrer", async () => {
    limitarPublicoGetMock.mockResolvedValue(37);
    const req = new NextRequest(
      `https://crm.exemplo.com/public/tracking/SYNTH-TRK-A-0001?token=${TOKEN}`,
      { headers: { "x-forwarded-for": "198.51.100.10" } },
    );
    const res = await proxy(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("37");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(limitarPublicoGetMock).toHaveBeenCalledWith(expect.any(Headers), {
      rota: "tracking_get",
      credencial: "SYNTH-TRK-A-0001",
    });
  });

  it("proxy aplica o mesmo rate limit no GET de inspeção, com o token do path", async () => {
    limitarPublicoGetMock.mockResolvedValue(12);
    const req = new NextRequest("https://crm.exemplo.com/public/inspection/token-forte-123");
    const res = await proxy(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("12");
    expect(limitarPublicoGetMock).toHaveBeenCalledWith(expect.any(Headers), {
      rota: "inspection_get",
      credencial: "token-forte-123",
    });
  });

  it("proxy não aplica o limite de GET nos POSTs públicos (verify/resposta têm o próprio)", async () => {
    const req = new NextRequest("https://crm.exemplo.com/public/tracking/SYNTH-TRK-A-0001/verify", {
      method: "POST",
    });
    const res = await proxy(req);
    expect(res.status).not.toBe(429);
    expect(limitarPublicoGetMock).not.toHaveBeenCalled();
  });
});
