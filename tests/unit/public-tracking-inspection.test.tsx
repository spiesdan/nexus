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
    expect(body).toContain(">Em rota<");
    expect(body).not.toContain(">em_rota<");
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
    expect(body).toContain('data-testid="publico-atualizar"');
    expect(body).not.toContain("http-equiv");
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
    expect(corpoErrado).toContain('data-testid="publico-pin-form"');
    expect(corpoErrado).toMatch(/<form[^>]+method="post"[^>]+action=""/);
    expect(corpoErrado).toContain('aria-labelledby="titulo-acesso"');
    expect(corpoErrado).toContain('id="titulo-acesso">Acompanhamento da carga</h2>');
    expect(corpoErrado).toContain('label for="pin">PIN</label>');
    expect(corpoErrado).toContain('id="pin" name="pin"');
    expect(corpoErrado).toContain('type="password"');
    expect(corpoErrado).toContain('inputmode="numeric"');
    expect(corpoErrado).toContain('autocomplete="one-time-code"');
    expect(corpoErrado).toContain('maxlength="6"');
    expect(corpoErrado).toContain('pattern="[0-9]{6}"');
    expect(corpoErrado).toContain('autocapitalize="off"');
    expect(corpoErrado).toContain('spellcheck="false"');
    expect(corpoErrado).toContain('aria-describedby="pin-dica"');
    expect(corpoErrado).toMatch(/id="pin-dica"[^>]*>6 dígitos numéricos\.<\/p>/);
    expect(corpoErrado).toContain("Informe o PIN de 6 dígitos que acompanha o link de rastreio.");
    expect(corpoErrado).toContain("Acessar rastreio");
    expect(corpoErrado).not.toContain("value=");
    expect(corpoErrado).not.toContain("PIN incorreto");
    expect(corpoErrado).not.toContain("PIN não informado");
    expect(corpoErrado).not.toContain("http-equiv");
    expect(corpoErrado).not.toContain("rodape-publico");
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

  it("D-9: cada status público vira o rótulo aprovado e desconhecido cai no MESMO 404 uniforme", async () => {
    const casos: Array<[string, string]> = [
      ["preparando", "Em preparação"],
      ["em_rota", "Em rota"],
      ["entregue", "Entregue"],
      ["cancelado", "Cancelado"],
    ];
    for (const [status, rotulo] of casos) {
      consultarTrackingPublico.mockResolvedValue({ ...TRACKING, status });
      const res = await chamarTracking(TRACKING.numero, TOKEN);
      const body = await res.text();
      expect(res.status).toBe(200);
      expect(body).toContain(`data-testid="publico-status">${rotulo}</span>`);
      expect(body).not.toContain(`>${status}<`);
    }

    consultarTrackingPublico.mockResolvedValue(null);
    const uniforme = await (await chamarTracking(TRACKING.numero, TOKEN_ERRADO)).text();

    consultarTrackingPublico.mockResolvedValue({
      ...TRACKING,
      status: "status_interno_cru",
      status_rotulo: "texto livre",
    });
    const res = await chamarTracking(TRACKING.numero, TOKEN);
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(body).toBe(uniforme);
    expect(body).not.toContain("status_interno_cru");
    expect(body).not.toContain("texto livre");
  });

  it("D-9: extras opcionais, instruções, eventos, marca white-label e rodapé legal", async () => {
    consultarTrackingPublico.mockResolvedValue({
      ...TRACKING,
      status_rotulo: "Em rota",
      em_rota: true,
      expira_em: "2027-01-01T15:00:00Z",
      janela: { inicio: "2027-01-01T09:00:00Z", fim: "2027-01-01T15:00:00Z" },
      instrucoes: [
        { codigo: "entrega_em_rota", texto: "texto que nao deve aparecer" },
        { codigo: "preparando", texto: "" },
        { codigo: "codigo_novo", texto: "Instrução pública legada." },
        { codigo: "codigo_sem_texto", texto: "" },
      ],
      eventos: [
        ...TRACKING.eventos,
        { descricao: "Tentativa de entrega registrada", criado_em: "2027-01-01T12:10:00Z" },
        { descricao: "Texto legado desconhecido", criado_em: null },
      ],
      provas: [],
      marca: {
        nome: "Marca da Organização",
        logo_url: "/marcas/logo.svg",
        cor_primaria: "#0F766E",
        rodape_legal: "Texto legal literal da organização.",
      },
      controlador: "Controlador exemplo",
      dpo: "dpo@example.invalid",
      politica: "https://exemplo.invalid/privacidade",
    });

    const res = await chamarTracking(TRACKING.numero, TOKEN);
    const body = await res.text();

    expect(res.status).toBe(200);
    conferirSemFlightPayload(body);
    expect(body).toContain('data-testid="pagina-tracking"');
    expect(body).toContain("Carga SYNTH-TRK-A-0001");
    expect(body).toContain("Marca da Organização · Acompanhamento público");
    expect(body).toContain("Marca da Organização</title>");
    expect(body).toContain(
      '<img class="publico-logo" src="/marcas/logo.svg" alt="Marca da Organização">',
    );
    expect(body).toContain("--pb-accent:#0F766E");
    expect(body).toContain("Este link é válido até");
    expect(body).toContain("Janela prevista:");
    expect(body).toContain("Seu pedido está em rota de entrega.");
    expect(body).toContain("Seu pedido está em preparação.");
    expect(body).toContain("Instrução pública legada.");
    expect(body).not.toContain("texto que nao deve aparecer");
    expect(body).not.toContain("codigo_sem_texto");
    expect(body).toContain("Tentativa de entrega registrada");
    expect(body).toContain("Texto legado desconhecido");
    expect(body).toContain("Texto legal literal da organização.");
    expect(body).toContain("<strong>Controlador:</strong> Controlador exemplo");
    expect(body).toContain("<strong>Encarregado de dados (DPO):</strong> dpo@example.invalid");
    expect(body).toContain('href="https://exemplo.invalid/privacidade"');
    expect(body).not.toContain("Comprovantes de entrega");
    expect(body).not.toMatch(/\bao vivo\b|online/i);
    expect(body.indexOf("Texto legal literal da organização.")).toBeLessThan(
      body.indexOf('class="publico-rodape-links"'),
    );
    expect(body).not.toContain(">em_rota<");
    expect(body).not.toContain("Fleetbase");
  });

  it("D-9: sem marca usa fallback da instalação e não inventa textos legais", async () => {
    consultarTrackingPublico.mockResolvedValue({
      ...TRACKING,
      status_rotulo: "texto arbitrario",
      marca: undefined,
      controlador: undefined,
      dpo: undefined,
      politica: undefined,
      provas: [],
    });
    const res = await chamarTracking(TRACKING.numero, TOKEN);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain("Marca Teste · Acompanhamento público");
    expect(body).toContain("Marca Teste</title>");
    expect(body).not.toContain('<img class="publico-logo"');
    expect(body).not.toContain('style="--pb-accent:');
    expect(body).not.toContain("rodape-legal-marca");
    expect(body).not.toContain("Encarregado de dados (DPO)");
    expect(body).not.toContain("<strong>Controlador:</strong>");
    expect(body).not.toContain("Comprovantes de entrega");
    expect(body).toContain(">Em rota<");
  });

  it("D-9: provas só aparecem com lista preenchida e tipo/URL válidos; desconhecido é omitido", async () => {
    consultarTrackingPublico.mockResolvedValue({
      ...TRACKING,
      provas: [
        {
          tipo: "foto_entrega",
          criado_em: "2027-01-01T12:00:00Z",
          url_assinada: "https://arquivos.exemplo.invalid/foto?assinatura=abc",
          expira_em: "2027-01-01T12:05:00Z",
        },
        {
          tipo: "assinatura",
          criado_em: "2027-01-01T12:00:00Z",
          url_assinada: "/comprovantes/assinatura",
          expira_em: "2027-01-01T12:05:00Z",
        },
        {
          tipo: "tipo_desconhecido",
          criado_em: "2027-01-01T12:00:00Z",
          url_assinada: "https://arquivos.exemplo.invalid/x",
          expira_em: "2027-01-01T12:05:00Z",
        },
        {
          tipo: "foto_entrega",
          criado_em: "2027-01-01T12:00:00Z",
          url_assinada: "javascript:alert(1)",
          expira_em: "2027-01-01T12:05:00Z",
        },
      ],
    });
    const res = await chamarTracking(TRACKING.numero, TOKEN);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain("Comprovantes de entrega");
    expect(body).toContain("Foto da entrega");
    expect(body).toContain("Assinatura da entrega");
    expect(body).toContain("Ver comprovante");
    expect(body).toContain("Disponível por poucos minutos.");
    expect(body).toContain('href="https://arquivos.exemplo.invalid/foto?assinatura=abc"');
    expect(body).toContain('href="/comprovantes/assinatura"');
    expect(body).toContain('target="_blank" rel="noopener noreferrer"');
    expect(body).not.toContain("tipo_desconhecido");
    expect(body).not.toContain("javascript:");
    expect(body).not.toContain("Tipo Desconhecido");
  });

  it("D-9: escapa HTML de nome/evento/instrução/textos legais e não aceita logo externo nem cor inválida", async () => {
    consultarTrackingPublico.mockResolvedValue({
      ...TRACKING,
      eventos: [{ descricao: "<img src=x onerror=alert(1)>", criado_em: "2027-01-01T12:00:00Z" }],
      instrucoes: [{ codigo: "novo", texto: "<b>texto</b>" }],
      marca: {
        nome: "<script>alert(1)</script>",
        logo_url: "//evil.example/logo.svg",
        cor_primaria: "red; background:url(x)",
        rodape_legal: "<i>legal</i>",
      },
      controlador: "<em>controlador</em>",
      dpo: "<strong>dpo</strong>",
      politica: "javascript:alert(1)",
    });
    const res = await chamarTracking(TRACKING.numero, TOKEN);
    const body = await res.text();

    expect(res.status).toBe(200);
    conferirSemFlightPayload(body);
    expect(body).not.toContain("<script>");
    expect(body).not.toContain("<img src=x");
    expect(body).not.toContain("<b>texto</b>");
    expect(body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(body).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(body).toContain("&lt;b&gt;texto&lt;/b&gt;");
    expect(body).toContain("&lt;i&gt;legal&lt;/i&gt;");
    expect(body).not.toContain("evil.example");
    expect(body).not.toContain('<img class="publico-logo"');
    expect(body).not.toContain('style="--pb-accent:');
    expect(body).not.toContain("javascript:");
    expect(body).toContain("&lt;i&gt;legal&lt;/i&gt;");
  });

  it("D-9: páginas estáticas de 429/422/503 e a constante 404 de tracking não têm script", async () => {
    const modulo = await import("@/lib/expedicao-bff/publico-html");
    const muitas = modulo.paginaMuitasTentativasPublica(12);
    expect(muitas).toContain("Acompanhamento público");
    expect(muitas).toContain(">Muitas tentativas</h1>");
    expect(muitas).toContain("Tente novamente em instantes.");
    expect(muitas).toContain("Tentar novamente em 12 s");
    expect(muitas).not.toContain("publico-pin-form");
    expect(muitas).not.toContain("publico-atualizar");
    expect(muitas).not.toContain("http-equiv");
    expect(muitas).not.toMatch(/<script/i);
    const erro = modulo.paginaErroFormularioPublica();
    expect(erro).toContain("Acompanhamento público");
    expect(erro).toContain("Revise os dados informados e tente novamente.");
    expect(erro).not.toContain("publico-pin-form");
    expect(erro).not.toContain("publico-atualizar");
    expect(erro).not.toMatch(/<script/i);
    const indisp = modulo.paginaIndisponivelPublica();
    expect(indisp).toContain("Acompanhamento público");
    expect(indisp).toContain(">Não foi possível consultar o rastreio agora</h1>");
    expect(indisp).toContain("Tente novamente em instantes.");
    expect(indisp).not.toContain("publico-pin-form");
    expect(indisp).not.toContain("publico-atualizar");
    expect(indisp).not.toContain("http-equiv");
    expect(indisp).not.toMatch(/<script/i);
    const tracking404 = modulo.paginaTrackingNaoEncontradaPublica();
    expect(tracking404).toBe(await (await chamarTracking(TRACKING.numero, TOKEN_ERRADO)).text());
    expect(tracking404).not.toMatch(/<script/i);
    expect(tracking404).not.toContain("token=");
    expect(modulo.paginaNaoEncontradaPublica()).not.toContain("publico-pin-form");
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
    const req = new NextRequest("https://crm.exemplo.com/public/inspection/token-forte-123");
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
