// @vitest-environment node
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notFound = vi.fn((): never => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("next/navigation", () => ({
  notFound: () => notFound(),
}));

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

vi.mock("@/lib/expedicao-bff/publico", () => ({
  consultarTrackingPublico: (...args: unknown[]) => consultarTrackingPublico(...args),
  consultarInspecaoPublica: (...args: unknown[]) => consultarInspecaoPublica(...args),
}));

vi.mock("@/lib/http/limite-publico-expedicao", () => ({
  limitarPublicoGet: (...args: unknown[]) => limitarPublicoGetMock(...args),
}));

import InspecaoPublicaPage from "@/app/public/inspection/[token]/page";
import PublicoNaoEncontrado from "@/app/public/not-found";
import TrackingPublicoPage from "@/app/public/tracking/[numero]/page";
import { isPublicPath } from "@/lib/auth/public-paths";
import { proxy } from "@/proxy";

const FONTE_URL = "https://exemplo.invalid/nexus-expedicao/tree/abc1234";
const TOKEN = ["tok", "sintetico", "publico", "1234567890"].join("-");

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

beforeEach(() => {
  notFound.mockClear();
  consultarTrackingPublico.mockReset();
  consultarInspecaoPublica.mockReset();
  limitarPublicoGetMock.mockReset();
  limitarPublicoGetMock.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("páginas públicas de tracking e inspeção — contrato LIC/LGPD/ADV-PUB", () => {
  it("tracking válido renderiza o escopo mínimo e o rodapé legal com C-06, sem vazar token/GPS/marca", async () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", FONTE_URL);
    vi.stubEnv("EXPEDICAO_VERSAO", "5.6.0");
    vi.stubEnv("EXPEDICAO_COMMIT", "abc1234");
    vi.stubEnv("EXPEDICAO_DATA_BUILD", "2026-12-27T03:00:00Z");
    consultarTrackingPublico.mockResolvedValue(TRACKING);

    const html = renderToStaticMarkup(
      await TrackingPublicoPage({
        params: Promise.resolve({ numero: TRACKING.numero }),
        searchParams: Promise.resolve({ token: TOKEN }),
      }),
    );

    expect(consultarTrackingPublico).toHaveBeenCalledWith({
      numero: TRACKING.numero,
      token: TOKEN,
    });
    expect(html).toContain("Carga SYNTH-TRK-A-0001");
    expect(html).toContain("em_rota");
    expect(html).toContain("Carga saiu do centro de distribuição");
    expect(html).toMatch(
      /<a[^>]+href="https:\/\/exemplo\.invalid\/nexus-expedicao\/tree\/abc1234"[^>]*>Código-fonte \(AGPL\)<\/a>/,
    );
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toMatch(/<a[^>]+href="\/ajuda\/sobre"[^>]*>Sobre e licenças<\/a>/);
    expect(html).toMatch(/<a[^>]+href="\/legal\/privacy"[^>]*>Política de Privacidade<\/a>/);
    expect(html).toMatch(/<a[^>]+href="\/legal\/terms"[^>]*>Termos de Uso<\/a>/);
    expect(html).toMatch(/Controlador \/ operador:<\/strong> Não configurado/);
    expect(html).not.toContain(TOKEN);
    expect(html).not.toMatch(/gps_lat|gps_lng|Fleetbase|fleetbase\.io|Fleet-Ops/);
    expect(html).not.toMatch(/<button|<input|<select|<textarea/i);
  });

  it("tracking sem C-06 mostra o estado honesto, sem URL inventada", async () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", "");
    vi.stubEnv("EXPEDICAO_VERSAO", "");
    consultarTrackingPublico.mockResolvedValue(TRACKING);

    const html = renderToStaticMarkup(
      await TrackingPublicoPage({
        params: Promise.resolve({ numero: TRACKING.numero }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(html).toContain("Código-fonte (AGPL): Não configurado");
    expect(html).not.toMatch(/<a[^>]+href="https?:/);
    expect(html).toContain("Sobre e licenças");
  });

  it("tracking com token/numero inválido chama notFound (404 uniforme)", async () => {
    consultarTrackingPublico.mockResolvedValue(null);

    await expect(
      TrackingPublicoPage({
        params: Promise.resolve({ numero: "SYNTH-TRK-B-0001" }),
        searchParams: Promise.resolve({ token: "errado" }),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalledTimes(1);
    expect(consultarTrackingPublico).toHaveBeenCalledWith({
      numero: "SYNTH-TRK-B-0001",
      token: "errado",
    });
  });

  it("tracking sem eventos mostra o vazio honesto", async () => {
    consultarTrackingPublico.mockResolvedValue({
      ...TRACKING,
      atualizado_em: null,
      eventos: [],
    });

    const html = renderToStaticMarkup(
      await TrackingPublicoPage({
        params: Promise.resolve({ numero: TRACKING.numero }),
        searchParams: Promise.resolve({ token: TOKEN }),
      }),
    );

    expect(html).toContain("Nenhum evento registrado ainda.");
    expect(html).toContain("Não informado");
  });

  it("inspeção válida renderiza o formulário sem URL de storage privado e sem vazar token", async () => {
    consultarInspecaoPublica.mockResolvedValue({
      formulario: { titulo: "Checklist de entrega", descricao: "Confira os itens recebidos." },
      pode_responder: false,
    });

    const html = renderToStaticMarkup(
      await InspecaoPublicaPage({
        params: Promise.resolve({ token: TOKEN }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(consultarInspecaoPublica).toHaveBeenCalledWith({ token: TOKEN, org: null });
    expect(html).toContain("Checklist de entrega");
    expect(html).toContain("Confira os itens recebidos.");
    expect(html).toContain("não está mais aceitando respostas");
    expect(html).toContain("Sobre e licenças");
    expect(html).toMatch(/Política de Privacidade/);
    expect(html).toMatch(/Termos de Uso/);
    expect(html).not.toContain(TOKEN);
    expect(html).not.toMatch(
      /\/storage\/v1\/object\/public\/|expedicao-provas\/|signedUrl|Fleetbase|fleetbase\.io|Fleet-Ops/,
    );
    expect(html).not.toMatch(/<button|<input|<select|<textarea/i);
  });

  it("inspeção com token fraco/desconhecido chama notFound (401/403/404 uniforme)", async () => {
    consultarInspecaoPublica.mockResolvedValue(null);

    await expect(
      InspecaoPublicaPage({
        params: Promise.resolve({ token: "1" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalledTimes(1);
    expect(consultarInspecaoPublica).toHaveBeenCalledWith({ token: "1", org: null });
  });

  it("inspeção repassa ?org= ao helper (token de B em contexto A → 404 uniforme)", async () => {
    consultarInspecaoPublica.mockResolvedValue(null);

    await expect(
      InspecaoPublicaPage({
        params: Promise.resolve({ token: TOKEN }),
        searchParams: Promise.resolve({ org: "org-sintetica-a" }),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(consultarInspecaoPublica).toHaveBeenCalledWith({
      token: TOKEN,
      org: "org-sintetica-a",
    });
    expect(notFound).toHaveBeenCalledTimes(1);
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
