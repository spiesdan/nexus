import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  CAP_CREDENCIAIS_ATIVAS,
  ESCOPO_MOTORISTA,
  PADRAO_TOKEN_MOTORISTA,
  TTL_MAX_MS,
  TTL_PADRAO_MS,
  expiracaoPadraoMotorista,
  formatoDeTokenValido,
  gerarCredencialMotorista,
  hashDaCredencial,
} from "@/lib/motorista-app/credencial";
import { normalizarAtividade, ocorridoEmValido } from "@/lib/motorista-app/entregas";
import { statusDoManifesto } from "@/lib/motorista-app/expedicao";
import { isPublicPath } from "@/lib/auth/public-paths";

const envMock = vi.hoisted(() => ({
  MOTORISTA_APP_GOOGLE_MAPS_BROWSER_KEY: "AIza-chave-browser",
  MOTORISTA_APP_TILES_URL: "https://tiles.openfreemap.org/styles/light",
  MOTORISTA_APP_ORIGIN: "",
  NEXT_PUBLIC_APP_URL: "https://app.exemplo.com",
  MOTORISTA_APP_SOURCE_URL: "https://github.com/spiesdan/nexus-motorista",
  MOTORISTA_APP_VERSION: "v0.1.0",
  MOTORISTA_APP_COMMIT: "abc1234",
  LGPD_CONTROLLER_NAME: "Operadora Exemplo Ltda",
  LGPD_CONTROLLER_CNPJ: "12.345.678/0001-90",
  LGPD_DPO_EMAIL: "dpo@exemplo.com",
  LGPD_DPO_NAME: "Maria DPO",
  LGPD_CONTROLLER_CONTACT_CHANNEL: "",
  LGPD_SMALL_AGENT_DECLARED: "false",
  LGPD_PRIVACY_URL: "",
  LGPD_TERMS_URL: "",
  LGPD_SUPPORT_URL: "",
}));

vi.mock("@/lib/env", () => ({ env: envMock }));
vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: async () => ({ nome: "Nexus", logoUrl: null, accent: "#111111" }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, count: 1, limit: 120, window_sec: 60 })),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("credencial ndm_", () => {
  it("gera ndm_<8hex>_<43 base64url>, 256 bits, hash SHA-256 hex e prefixo", () => {
    const c = gerarCredencialMotorista();
    expect(c.token).toMatch(PADRAO_TOKEN_MOTORISTA);
    expect(formatoDeTokenValido(c.token)).toBe(true);
    expect(c.tokenPrefix).toMatch(/^ndm_[0-9a-f]{8}$/);
    expect(c.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashDaCredencial(c.token)).toBe(c.tokenHash);
  });

  it("recusa prefixos e formatos de outras famílias", () => {
    expect(formatoDeTokenValido("nod_ab12cd34_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBe(false);
    expect(formatoDeTokenValido("dsk_ab12cd34_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBe(false);
    expect(formatoDeTokenValido("ndm_AB12CD34_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBe(false);
    expect(formatoDeTokenValido("ndm_ab12cd34_curto")).toBe(false);
    expect(formatoDeTokenValido(null)).toBe(false);
  });

  it("TTL web padrão 12h, teto 24h, sem refresh e cap 5", () => {
    expect(TTL_PADRAO_MS).toBe(12 * 60 * 60 * 1000);
    expect(TTL_MAX_MS).toBe(24 * 60 * 60 * 1000);
    expect(CAP_CREDENCIAIS_ATIVAS).toBe(5);
    const agora = Date.now();
    const exp = expiracaoPadraoMotorista(agora).getTime();
    expect(exp - agora).toBe(TTL_PADRAO_MS);
    expect(ESCOPO_MOTORISTA).toBe("motorista:app");
  });
});

describe("public-paths e regras puras", () => {
  it("só a API do namespace é pública; /motorista/ é estático fora do Next", () => {
    expect(isPublicPath("/api/v1/motorista-app/config")).toBe(true);
    expect(isPublicPath("/api/v1/motorista-app/drivers/login")).toBe(true);
    expect(isPublicPath("/api/v1/motorista-app/drivers/me")).toBe(true);
    expect(isPublicPath("/motorista/")).toBe(false);
    expect(isPublicPath("/motorista/index.html")).toBe(false);
  });

  it("normaliza atividades do app para os 3 status do Nexus", () => {
    expect(normalizarAtividade("em_atendimento")).toBe("em_atendimento");
    expect(normalizarAtividade("arrived")).toBe("em_atendimento");
    expect(normalizarAtividade("entregue")).toBe("entregue");
    expect(normalizarAtividade("completed")).toBe("entregue");
    expect(normalizarAtividade("devolvido")).toBe("devolvido");
    expect(normalizarAtividade("skipped")).toBeNull();
  });

  it("ocorrido_em aceita até +5min e até 7 dias atrás", () => {
    expect(ocorridoEmValido(new Date().toISOString()).ok).toBe(true);
    expect(ocorridoEmValido(new Date(Date.now() + 10 * 60 * 1000).toISOString()).ok).toBe(false);
    expect(ocorridoEmValido(new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString()).ok).toBe(false);
    expect(ocorridoEmValido("não-é-data").ok).toBe(false);
  });

  it("mapeia status de carga para o status do manifest", () => {
    expect(statusDoManifesto("montando")).toBe("active");
    expect(statusDoManifesto("em_rota")).toBe("in_progress");
    expect(statusDoManifesto("concluida")).toBe("completed");
    expect(statusDoManifesto("cancelada")).toBe("cancelled");
  });
});

describe("GET /api/v1/motorista-app/config", () => {
  it("entrega allowlist fechada com controller obrigatório e sem segredos", async () => {
    const { GET } = await import("@/app/api/v1/motorista-app/config/route");
    const res = await GET(new NextRequest("http://localhost/api/v1/motorista-app/config"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    const body = (await res.json()) as {
      data: Record<string, unknown>;
      error?: unknown;
    };
    expect(body.error).toBeUndefined();
    const data = body.data as {
      maps: { provider: string; browser_key?: string; fallback_tiles: { light: string | null } };
      branding: { name: string; privacy_policy_url: string; terms_url: string };
      controller: {
        name: string;
        cnpj?: string;
        privacy_url: string;
        terms_url: string;
        dpo_email: string;
        dpo_name?: string;
      };
      api_base: string;
      source: { url: string; version: string; commit: string };
    };
    expect(data.maps.provider).toBe("google");
    expect(data.maps.browser_key).toBe("AIza-chave-browser");
    expect(data.maps.fallback_tiles.light).toBe(envMock.MOTORISTA_APP_TILES_URL);
    expect(data.controller.name).toBe(envMock.LGPD_CONTROLLER_NAME);
    expect(data.controller.dpo_email).toBe(envMock.LGPD_DPO_EMAIL);
    expect(data.controller.privacy_url).toBe("https://app.exemplo.com/legal/privacy");
    expect((data.controller as { privacy_policy_url?: string }).privacy_policy_url).toBe(
      "https://app.exemplo.com/legal/privacy",
    );
    expect(data.controller.terms_url).toBe("https://app.exemplo.com/legal/terms");
    expect(data.api_base).toBe("");
    expect(data.source.url).toContain("nexus-motorista");
    const texto = JSON.stringify(body);
    expect(texto).not.toContain("SERVICE_ROLE");
    expect(texto).not.toContain("ANON_KEY");
    expect(texto).not.toContain("INTERNAL_SECRET");
  });
});
